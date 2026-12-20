// 6-DOF aerodynamic flight physics, fuel management, crosswinds, and runway landing evaluation.

import {
  add3, basisFromEuler, clamp, damp, dot3, extractFlightAngles, len3, lerp,
  M_TO_FT, MPS_TO_FPM, MPS_TO_KT, norm3, orthonormalizeBasis, rotateAroundAxis,
  scale3, sub3,
} from './math.js';
import { RUNWAY, SEA_LEVEL, sampleTerrainHeight } from './terrain.js';
import {
  applySubsystemDamage, computeFlightLoadFactors, createSubsystemHealth,
} from './cargoDamage.js';

export const AIRCRAFT_SPECS = {
  maxThrust: 44.0,          // m/s^2 equivalent max propulsive acceleration
  cruiseSpeed: 64.0,        // ~124 kt
  maxSpeed: 112.0,          // ~218 kt
  stallSpeedClean: 23.0,    // ~45 kt
  stallSpeedFlaps: 18.0,    // ~35 kt
  gravity: 9.81,
  wheelHeight: 1.35,
  pitchRateMax: 1.55,       // rad/s
  rollRateMax: 2.35,        // rad/s
  yawRateMax: 0.85,         // rad/s
};

export function createAircraftState(spawn) {
  const basis = basisFromEuler(spawn.heading ?? 0, spawn.pitch ?? 0, spawn.roll ?? 0);
  const speed = spawn.speed ?? 58;
  const vel = scale3(basis.forward, speed);

  return {
    pos: [...spawn.pos],
    vel,
    right: basis.right,
    up: basis.up,
    forward: basis.forward,
    pitchRate: 0,
    rollRate: 0,
    yawRate: 0,
    throttle: spawn.throttle ?? 0.68,
    rpm: (spawn.throttle ?? 0.68) * 2650,
    propAngle: 0,
    airspeed: speed,
    groundSpeed: speed,
    airspeedKt: speed * MPS_TO_KT,
    altitudeM: spawn.pos[1],
    altitudeFt: spawn.pos[1] * M_TO_FT,
    aglM: Math.max(0, spawn.pos[1] - Math.max(SEA_LEVEL, sampleTerrainHeight(spawn.pos[0], spawn.pos[2]))),
    verticalSpeedMps: vel[1],
    verticalSpeedFpm: vel[1] * MPS_TO_FPM,
    heading: spawn.heading ?? 0,
    pitch: spawn.pitch ?? 0,
    roll: spawn.roll ?? 0,
    aoaDeg: 2.0,
    gForce: 1.0,
    flapsTarget: spawn.flaps ?? 0,
    flaps: spawn.flaps ?? 0,
    gearTarget: spawn.gear ?? 0,
    gear: spawn.gear ?? 0,
    brakes: 0,
    fuel: spawn.fuel ?? 100,
    fuelFlowRate: 0.42,
    cargoKg: spawn.cargoKg ?? 120,
    systems: createSubsystemHealth(spawn.systems),
    hull: spawn.hull ?? 100,
    stallSpeedKt: 45,
    stalling: false,
    lowFuel: false,
    pullUp: false,
    onGround: Boolean(spawn.onGround),
    onRunway: false,
    hasTakenOff: !spawn.onGround,
    touchdownSinkMps: 0,
    landingGrade: null,
    status: 'flying', // 'flying' | 'landed' | 'crashed'
    crashReason: '',
    damageFlash: 0,
    controlSurfaces: { aileron: 0, elevator: 0, rudder: 0 },
    trailLeft: [],
    trailRight: [],
    trailTimer: 0,
  };
}

export function isOverRunway(x, z, margin = 4) {
  const halfW = RUNWAY.width * 0.5 + margin;
  return Math.abs(x - RUNWAY.centerX) <= halfW && z >= RUNWAY.northZ - 16 && z <= RUNWAY.southZ + 16;
}

export function computePapiLights(pos) {
  // Returns 4 booleans (true = white / high, false = red / low) for RWY 36 approach from South
  const distToAim = Math.max(25, pos[2] - (RUNWAY.southZ - 95));
  const altAboveRwy = Math.max(0, pos[1] - RUNWAY.elevation);
  const glideAngleDeg = Math.atan2(altAboveRwy, distToAim) * (180 / Math.PI);
  // Standard 3-degree glideslope thresholds (4 lamps left to right)
  return [
    glideAngleDeg > 3.9,
    glideAngleDeg > 3.3,
    glideAngleDeg > 2.7,
    glideAngleDeg > 2.1,
  ];
}

export function stepAircraftPhysics(ac, controls, mission, dt, emitEvent) {
  if (ac.status === 'crashed' || ac.status === 'landed') {
    ac.damageFlash = Math.max(0, ac.damageFlash - dt * 2.2);
    ac.rpm = damp(ac.rpm, 0, 2.5, dt);
    ac.propAngle += ac.rpm * 0.015 * dt;
    return;
  }

  ac.damageFlash = Math.max(0, ac.damageFlash - dt * 2.6);

  // Throttle & mechanical actuators
  if (controls.throttleDelta !== 0) {
    ac.throttle = clamp(ac.throttle + controls.throttleDelta * dt * 0.58, 0, 1);
  }
  if (controls.toggleFlaps) {
    ac.flapsTarget = ac.flapsTarget > 0.5 ? 0 : 1;
    emitEvent?.('actuator', 'flaps');
  }
  if (controls.toggleGear) {
    ac.gearTarget = ac.gearTarget > 0.5 ? 0 : 1;
    emitEvent?.('actuator', 'gear');
  }
  ac.flaps = damp(ac.flaps, ac.flapsTarget, 4.5, dt);
  ac.gear = damp(ac.gear, ac.gearTarget, 3.8, dt);
  ac.brakes = controls.brakes ? 1 : 0;

  // Cargo payload & 3-part subsystem damage load factors
  const cargoKg = ac.cargoKg ?? mission?.cargoKg ?? 0;
  ac.cargoKg = cargoKg;
  if (!ac.systems) ac.systems = createSubsystemHealth();
  const load = computeFlightLoadFactors(cargoKg, ac.systems);

  // Fuel consumption: overdrive (>85% throttle) burns noticeably faster; DIVERT leans mixture
  const fuelBurnScale = (mission?.fuelBurnScale ?? 1.0) * (mission?.fuelDecision?.burnMult ?? 1.0);
  const cargoBurnFactor = 0.94 + load.loadNorm * 0.24;
  const throttleFactor = 0.14 + ac.throttle * 0.92 + Math.max(0, ac.throttle - 0.85) * 3.4;
  const effectiveThrottle = ac.fuel > 0 ? ac.throttle : 0;
  ac.fuelFlowRate = throttleFactor * fuelBurnScale * cargoBurnFactor * 0.62;
  if (ac.fuel > 0) {
    ac.fuel = Math.max(0, ac.fuel - ac.fuelFlowRate * dt);
  }
  ac.lowFuel = ac.fuel < 26;

  // Engine RPM & spinning propeller (engine damage caps max RPM slightly)
  const targetRpm = ac.fuel > 0 ? (680 + effectiveThrottle * 2250) * (0.72 + 0.28 * (ac.systems.engine / 100)) : Math.max(0, ac.airspeed * 8);
  ac.rpm = damp(ac.rpm, targetRpm, 5.0, dt);
  ac.propAngle = (ac.propAngle + (ac.rpm / 60) * Math.PI * 2 * dt) % (Math.PI * 2);

  // Ambient wind, dynamic crosswind gusts & ridge turbulence from weather controller
  const wind = mission?.liveWind ?? mission?.wind ?? [0, 0, 0];
  const turb = mission?.liveTurbulence ?? 0;
  const relVel = sub3(ac.vel, wind);
  const airspeed = len3(relVel);
  ac.airspeed = airspeed;
  ac.airspeedKt = airspeed * MPS_TO_KT;
  ac.groundSpeed = len3(ac.vel);

  // Control authority scales smoothly with airflow, cargo mass & wing integrity
  const stallSpeed = lerp(AIRCRAFT_SPECS.stallSpeedClean, AIRCRAFT_SPECS.stallSpeedFlaps, ac.flaps) * load.stallMultiplier;
  ac.stallSpeedKt = stallSpeed * MPS_TO_KT;
  const authority = ac.onGround ? 0.45 : clamp((airspeed - 9) / 36, 0.22, 1.15);

  const pitchInput = clamp(controls.pitch, -1, 1);
  const rollInput = clamp(controls.roll, -1, 1);
  const yawInput = clamp(controls.yaw, -1, 1);

  ac.controlSurfaces.elevator = damp(ac.controlSurfaces.elevator, pitchInput, 12, dt);
  ac.controlSurfaces.aileron = damp(ac.controlSurfaces.aileron, rollInput, 14, dt);
  ac.controlSurfaces.rudder = damp(ac.controlSurfaces.rudder, yawInput, 12, dt);

  // Stall detection when airborne and slow or pulling excessive pitch
  const forwardSpeed = dot3(relVel, ac.forward);
  const upSpeed = dot3(relVel, ac.up);
  const aoaRad = Math.atan2(-upSpeed, Math.max(8, forwardSpeed));
  ac.aoaDeg = clamp(aoaRad * (180 / Math.PI), -25, 35);
  ac.stalling = !ac.onGround && (airspeed < stallSpeed || ac.aoaDeg > 19.5);

  // Compute angular rates with crisp damping, payload inertia & wing-damage penalties
  const anglesBefore = extractFlightAngles(ac.right, ac.up, ac.forward);
  let targetPitchRate = pitchInput * AIRCRAFT_SPECS.pitchRateMax * authority * load.pitchMultiplier;
  let targetRollRate = rollInput * AIRCRAFT_SPECS.rollRateMax * authority * load.rollMultiplier;
  // Coordinated bank-to-turn yaw so turns feel naturally connected without fighting the pilot
  const bankRad = anglesBefore.roll * (Math.PI / 180);
  const coordYaw = ac.onGround ? 0 : Math.sin(bankRad) * clamp(airspeed / 68, 0.3, 1.0) * 0.46;
  let targetYawRate = yawInput * AIRCRAFT_SPECS.yawRateMax * (ac.onGround ? 1.05 : authority) + coordYaw;

  if (ac.stalling) {
    // Gentle aerodynamic nose drop & light wing buffet on stall
    targetPitchRate -= 0.42;
    targetRollRate += Math.sin(mission.elapsed * 14) * 0.28;
  } else if (!ac.onGround && turb > 0.08) {
    // Tactile crosswind gust buffet in heavy mountain weather
    targetRollRate += Math.sin(mission.elapsed * 7.3 + ac.pos[0] * 0.02) * turb * 0.24;
    targetPitchRate += Math.cos(mission.elapsed * 5.9 + ac.pos[2] * 0.02) * turb * 0.11;
  }

  if (ac.onGround) {
    targetRollRate = -bankRad * 4.5;
    if (airspeed < 28 && targetPitchRate > 0) targetPitchRate *= 0.25;
  }

  ac.pitchRate = damp(ac.pitchRate, targetPitchRate, 9.5, dt);
  ac.rollRate = damp(ac.rollRate, targetRollRate, 10.5, dt);
  ac.yawRate = damp(ac.yawRate, targetYawRate, 8.0, dt);

  // Apply 3D rotations around aircraft local axes
  let { right, up, forward } = ac;
  if (Math.abs(ac.pitchRate) > 1e-5) {
    forward = rotateAroundAxis(forward, right, ac.pitchRate * dt);
    up = rotateAroundAxis(up, right, ac.pitchRate * dt);
  }
  if (Math.abs(ac.rollRate) > 1e-5) {
    right = rotateAroundAxis(right, forward, -ac.rollRate * dt);
    up = rotateAroundAxis(up, forward, -ac.rollRate * dt);
  }
  if (Math.abs(ac.yawRate) > 1e-5) {
    const yawAxis = ac.onGround ? [0, 1, 0] : up;
    forward = rotateAroundAxis(forward, yawAxis, -ac.yawRate * dt);
    right = rotateAroundAxis(right, yawAxis, -ac.yawRate * dt);
  }
  const basis = orthonormalizeBasis(right, up, forward);
  ac.right = basis.right;
  ac.up = basis.up;
  ac.forward = basis.forward;

  // Aerodynamic forces scaled by cargo payload mass and subsystem health
  const thrustMag = effectiveThrottle * AIRCRAFT_SPECS.maxThrust * load.thrustMultiplier * (1.0 - clamp((airspeed - 70) / 140, 0, 0.35));
  const thrustForce = scale3(ac.forward, thrustMag);

  // Lift increases with speed, flaps, and AoA up to stall, then softens smoothly
  const speedRatio = clamp(airspeed / AIRCRAFT_SPECS.cruiseSpeed, 0, 1.9);
  const stallFactor = ac.stalling ? clamp(airspeed / stallSpeed, 0.35, 0.82) : 1.0;
  const liftBase = AIRCRAFT_SPECS.gravity * (speedRatio * speedRatio * 1.04) * (1.0 + ac.flaps * 0.36) * load.liftMultiplier;
  const aoaLift = clamp(ac.aoaDeg * 0.065, -0.55, 0.95) * AIRCRAFT_SPECS.gravity * speedRatio * load.liftMultiplier;
  const liftMag = (liftBase + aoaLift) * stallFactor;
  const liftForce = scale3(ac.up, liftMag);

  // Parasitic + induced + flap/gear/airbrake + damaged-airframe drag
  const turnInducedDrag = (Math.abs(ac.pitchRate) * 0.55 + Math.abs(Math.sin(bankRad)) * 0.35) * 0.0022;
  const configDrag = ac.flaps * 0.0042 + ac.gear * 0.0024 + (ac.brakes && !ac.onGround ? 0.0068 : 0) + load.dragPenalty;
  const dragCoeff = 0.0042 + turnInducedDrag + configDrag;
  const relDir = airspeed > 0.2 ? scale3(relVel, 1 / airspeed) : ac.forward;
  const dragForce = scale3(relDir, -(dragCoeff * airspeed * airspeed + 0.03 * airspeed));

  // Lateral weathervane alignment (keeps flight path tracking nose smoothly without mushy slip)
  const lateralVel = dot3(relVel, ac.right);
  const sideForce = scale3(ac.right, -lateralVel * (ac.onGround ? 5.0 : 2.4));

  // Mild flight-path alignment along up axis (prevents excessive floaty slip while preserving AoA feel)
  const vertSlip = dot3(relVel, ac.up);
  const dampUpForce = scale3(ac.up, -vertSlip * (ac.stalling ? 0.45 : 1.35));

  const gravityForce = [0, -AIRCRAFT_SPECS.gravity, 0];

  const accel = [
    thrustForce[0] + liftForce[0] + dragForce[0] + sideForce[0] + dampUpForce[0] + gravityForce[0],
    thrustForce[1] + liftForce[1] + dragForce[1] + sideForce[1] + dampUpForce[1] + gravityForce[1],
    thrustForce[2] + liftForce[2] + dragForce[2] + sideForce[2] + dampUpForce[2] + gravityForce[2],
  ];

  // Track G-force along aircraft vertical axis
  const feltG = (dot3(sub3(accel, gravityForce), ac.up)) / AIRCRAFT_SPECS.gravity;
  ac.gForce = damp(ac.gForce, clamp(feltG, -2.5, 6.5), 8.0, dt);

  ac.vel = add3(ac.vel, scale3(accel, dt));
  const vMag = len3(ac.vel);
  if (vMag > AIRCRAFT_SPECS.maxSpeed) {
    ac.vel = scale3(ac.vel, AIRCRAFT_SPECS.maxSpeed / vMag);
  }

  ac.pos = add3(ac.pos, scale3(ac.vel, dt));

  // Keep aircraft inside scenic airspace bounds with gentle wrap-back nudge
  const boundary = 2950;
  if (Math.abs(ac.pos[0]) > boundary) {
    ac.pos[0] = clamp(ac.pos[0], -boundary, boundary);
    ac.vel[0] *= -0.4;
  }
  if (Math.abs(ac.pos[2]) > boundary) {
    ac.pos[2] = clamp(ac.pos[2], -boundary, boundary);
    ac.vel[2] *= -0.4;
  }
  ac.pos[1] = Math.min(ac.pos[1], 1450);

  // Terrain, water & runway contact
  const groundH = sampleTerrainHeight(ac.pos[0], ac.pos[2]);
  const surfaceH = Math.max(SEA_LEVEL, groundH);
  const overWater = groundH < SEA_LEVEL + 0.1;
  const overRwy = isOverRunway(ac.pos[0], ac.pos[2], 3);
  const effectiveSurface = overRwy ? RUNWAY.elevation : surfaceH;
  const clearance = ac.pos[1] - (effectiveSurface + AIRCRAFT_SPECS.wheelHeight);

  ac.onRunway = overRwy;
  ac.altitudeM = ac.pos[1];
  ac.altitudeFt = ac.pos[1] * M_TO_FT;
  ac.aglM = Math.max(0, ac.pos[1] - effectiveSurface);
  ac.verticalSpeedMps = ac.vel[1];
  ac.verticalSpeedFpm = ac.vel[1] * MPS_TO_FPM;

  const angles = extractFlightAngles(ac.right, ac.up, ac.forward);
  ac.heading = angles.heading;
  ac.pitch = angles.pitch;
  ac.roll = angles.roll;

  // Terrain proximity pull-up alert
  ac.pullUp = !ac.onGround && !overRwy && ac.aglM < 34 && ac.verticalSpeedMps < -4.5;

  if (clearance <= 0) {
    const sinkRate = Math.max(0, -ac.vel[1]);
    ac.pos[1] = effectiveSurface + AIRCRAFT_SPECS.wheelHeight;

    if (overWater) {
      ac.hull = 0;
      ac.status = 'crashed';
      ac.crashReason = ac.fuel <= 0.2 ? 'FUEL STARVATION · BAY DITCHING' : 'WATER DITCHING · COASTAL BAY';
      emitEvent?.('crash', { reason: ac.crashReason, pos: [...ac.pos], water: true });
      return;
    }

    if (!ac.onGround) {
      // Initial touchdown moment!
      const bankOk = Math.abs(ac.roll) < 18;
      const pitchOk = ac.pitch > -8 && ac.pitch < 20;
      const gearDown = ac.gear > 0.72;

      if (!overRwy && (sinkRate > 4.4 || !bankOk)) {
        // Hard terrain impact outside airfield
        const dmg = sinkRate * 16 + ac.airspeed * 0.58 + (bankOk ? 0 : 35);
        ac.hull = applySubsystemDamage(ac.systems, bankOk ? 'impact' : 'wingstrike', dmg);
        ac.damageFlash = 1.0;
        if (ac.hull <= 0 || sinkRate > 9.2 || !bankOk) {
          ac.hull = 0;
          ac.status = 'crashed';
          ac.crashReason = ac.stalling
            ? 'STALL SPIN · TERRAIN IMPACT'
            : !bankOk
              ? 'WINGSTRIKE · ALPINE RIDGE'
              : 'TERRAIN IMPACT · CLOUDRIDGE MASSIF';
          emitEvent?.('crash', { reason: ac.crashReason, pos: [...ac.pos] });
          return;
        }
        ac.vel[1] = Math.abs(ac.vel[1]) * 0.35 + 4.0;
        emitEvent?.('scrape', { pos: [...ac.pos], sinkRate });
      } else if (!overRwy) {
        // Controlled off-field emergency landing on meadow/shore!
        ac.touchdownSinkMps = sinkRate;
        ac.onGround = true;
        ac.vel[1] = 0;
        ac.landingGrade = 'FORCED';
        ac.hull = applySubsystemDamage(ac.systems, gearDown ? 'gear' : 'belly', gearDown ? 18 : 30);
        ac.damageFlash = 0.55;
        emitEvent?.('scrape', { pos: [...ac.pos], sinkRate, forced: true });
      } else if (overRwy) {
        if (!gearDown) {
          // Belly scrape on runway!
          const dmg = 34 + sinkRate * 10;
          ac.hull = applySubsystemDamage(ac.systems, 'belly', dmg);
          ac.damageFlash = 1.0;
          if (ac.hull <= 0 || sinkRate > 8.5) {
            ac.hull = 0;
            ac.status = 'crashed';
            ac.crashReason = 'HARD BELLY LANDING · GEAR UP';
            emitEvent?.('crash', { reason: ac.crashReason, pos: [...ac.pos] });
            return;
          }
          ac.touchdownSinkMps = sinkRate;
          ac.onGround = true;
          ac.vel[1] = 0;
          emitEvent?.('scrape', { pos: [...ac.pos], sinkRate });
        } else if (!bankOk || !pitchOk || sinkRate > 7.8) {
          const dmg = 28 + sinkRate * 9;
          ac.hull = applySubsystemDamage(ac.systems, !bankOk ? 'wingstrike' : 'gear', dmg);
          ac.damageFlash = 1.0;
          if (ac.hull <= 0 || sinkRate > 11.0 || Math.abs(ac.roll) > 36) {
            ac.hull = 0;
            ac.status = 'crashed';
            ac.crashReason = !bankOk ? 'WINGSTRIKE ON TOUCHDOWN' : 'HARD TOUCHDOWN · EXCESSIVE SINK RATE';
            emitEvent?.('crash', { reason: ac.crashReason, pos: [...ac.pos] });
            return;
          }
          ac.touchdownSinkMps = sinkRate;
          ac.onGround = true;
          ac.vel[1] = 0;
          emitEvent?.('touchdown', { pos: [...ac.pos], sinkRate, grade: 'ROUGH' });
        } else {
          // Clean runway touchdown!
          ac.touchdownSinkMps = sinkRate;
          ac.onGround = true;
          ac.vel[1] = 0;
          const grade = sinkRate < 1.9 ? 'BUTTER' : sinkRate < 3.5 ? 'SMOOTH' : 'FIRM';
          ac.landingGrade = grade;
          if (sinkRate > 4.4) {
            ac.hull = applySubsystemDamage(ac.systems, 'gear', (sinkRate - 3.8) * 9);
            ac.damageFlash = 0.5;
          }
          emitEvent?.('touchdown', { pos: [...ac.pos], sinkRate, grade });
        }
      } else {
        // Gentle off-runway grass contact
        ac.onGround = true;
        ac.vel[1] = 0;
        ac.hull = Math.max(0, ac.hull - 8 * dt);
      }
    } else {
      // Rolling along runway or terrain
      ac.vel[1] = Math.max(0, ac.vel[1]);
      // Level pitch & roll gently onto landing gear
      const rollLevel = -angles.roll * (Math.PI / 180) * clamp(dt * 7, 0, 1);
      ac.right = rotateAroundAxis(ac.right, ac.forward, -rollLevel);
      ac.up = rotateAroundAxis(ac.up, ac.forward, -rollLevel);
      if (ac.vel[1] <= 0.1 && angles.pitch < 0) {
        const pitchLevel = -angles.pitch * (Math.PI / 180) * clamp(dt * 8, 0, 1);
        ac.forward = rotateAroundAxis(ac.forward, ac.right, pitchLevel);
        ac.up = rotateAroundAxis(ac.up, ac.right, pitchLevel);
      }
      const b2 = orthonormalizeBasis(ac.right, ac.up, ac.forward);
      ac.right = b2.right; ac.up = b2.up; ac.forward = b2.forward;

      // Ground rolling friction & wheel brakes
      const friction = overRwy
        ? (ac.brakes ? 14.5 : (ac.throttle < 0.08 ? 4.4 : 1.1))
        : 9.5;
      const gSpeed = Math.hypot(ac.vel[0], ac.vel[2]);
      if (gSpeed > 0.1) {
        const drop = Math.min(gSpeed, friction * dt);
        const factor = (gSpeed - drop) / gSpeed;
        ac.vel[0] *= factor;
        ac.vel[2] *= factor;
      }

      // Check full stop on runway (sortie complete) or off-field emergency forced landing!
      if (ac.hasTakenOff && gSpeed < 7.5 && ac.throttle < 0.18) {
        ac.status = 'landed';
        ac.vel = [0, 0, 0];
        if (!overRwy) {
          ac.landingGrade = 'FORCED FIELD';
        } else if (!ac.landingGrade || ac.landingGrade === 'FORCED') {
          ac.landingGrade = 'SMOOTH';
        }
        emitEvent?.('landed', {
          grade: ac.landingGrade,
          sinkRate: ac.touchdownSinkMps,
          offField: !overRwy,
        });
        return;
      }
    }
  } else {
    if (ac.onGround && ac.aglM > 3.5) {
      ac.onGround = false;
      ac.hasTakenOff = true;
    }
    if (ac.aglM > 12) {
      ac.hasTakenOff = true;
    }
  }

  // Update wingtip condensation trails
  ac.trailTimer += dt;
  if (ac.trailTimer >= 0.028) {
    ac.trailTimer = 0;
    const tipOffsetL = add3(add3(scale3(ac.right, -5.65), scale3(ac.up, 0.46)), scale3(ac.forward, 0.12));
    const tipOffsetR = add3(add3(scale3(ac.right, 5.65), scale3(ac.up, 0.46)), scale3(ac.forward, 0.12));
    ac.trailLeft.push(add3(ac.pos, tipOffsetL));
    ac.trailRight.push(add3(ac.pos, tipOffsetR));
    const maxPts = 42;
    if (ac.trailLeft.length > maxPts) ac.trailLeft.shift();
    if (ac.trailRight.length > maxPts) ac.trailRight.shift();
  }
}
