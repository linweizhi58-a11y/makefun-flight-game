// Deterministic live-engine camera/flight scenarios for reproducible showcase captures (`?shot=...`).
// Every scene renders the real 3D WebGL terrain, Crestline K-7 aircraft, rings, runway, and HUD live.

import { add3, scale3 } from './math.js';
import { createAircraftState } from './flightModel.js';
import { createMissionState, pushBanner } from './missions.js';
import { RUNWAY } from './terrain.js';

function seedTrail(ac, count = 28) {
  ac.trailLeft = [];
  ac.trailRight = [];
  for (let i = count; i >= 1; i--) {
    const back = scale3(ac.forward, -i * 2.1);
    const drop = [0, Math.sin(i * 0.08) * 0.25, 0];
    const base = add3(add3(ac.pos, back), drop);
    ac.trailLeft.push(add3(add3(base, scale3(ac.right, -5.68)), scale3(ac.up, 0.48)));
    ac.trailRight.push(add3(add3(base, scale3(ac.right, 5.68)), scale3(ac.up, 0.48)));
  }
}

export function applyShowcaseShot(shotName, renderer, onStateReady) {
  if (!shotName) return false;

  if (shotName === 'cover') {
    // 1. Hero Cover Shot (Chase View — Golden-Hour Panoramic Vista!):
    // Sweeping bank over the golden coastal bay & river mouth looking WNW toward the glowing sunset sun,
    // painted sunset clouds, snow-capped alpine peaks flanking the river valley, and glowing target rings!
    const mission = createMissionState(0);
    mission.activeIndex = 2;
    mission.ringsCleared = 2;
    mission.streak = 2;
    mission.score = 1850;
    mission.elapsed = 34;
    mission.rings[0].passed = true;
    mission.rings[1].passed = true;

    // Frame a luminous curve of rings sweeping across the sunlit bay mouth & mountain saddle
    mission.rings[2].pos = [295, 168, 695];
    mission.rings[2].dir = [-0.62, 0.02, -0.78];
    mission.rings[3].pos = [90, 178, 355];
    mission.rings[3].dir = [-0.46, 0.04, -0.89];
    mission.rings[4].pos = [-90, 210, -85];
    mission.rings[4].dir = [-0.34, 0.08, -0.94];

    const ac = createAircraftState({
      pos: [420, 172, 855],
      heading: 318,
      pitch: 1.5,
      roll: -16,
      speed: 74,
      throttle: 0.84,
      gear: 0,
      flaps: 0,
      fuel: 76,
      hull: 100,
    });
    ac.controlSurfaces = { aileron: -0.42, elevator: 0.14, rudder: -0.14 };
    ac.gForce = 1.4;
    seedTrail(ac, 32);

    renderer.camera.mode = 'chase';
    renderer.snapCamera(ac);
    onStateReady({ ac, mission, uiMode: 'playing', freezeSim: true });
    return true;
  }

  if (shotName === 'cockpit') {
    // 2. First-Person Cockpit View:
    // Canyon Fuel Relay gliding across the sunlit river valley toward a glowing Emerald Fuel Gate
    // with golden sunset clouds, shimmering river & snow-capped alpine peaks filling the canopy!
    const mission = createMissionState(1);
    mission.activeIndex = 1;
    mission.ringsCleared = 1;
    mission.streak = 1;
    mission.score = 720;
    mission.elapsed = 29;
    mission.rings[0].passed = true;

    mission.rings[1].pos = [225, 178, 340];
    mission.rings[1].dir = [-0.55, 0.02, -0.83];
    mission.rings[2].pos = [40, 186, -40];
    mission.rings[2].dir = [-0.40, 0.04, -0.92];

    const ac = createAircraftState({
      pos: [338, 184, 515],
      heading: 324,
      pitch: 0.8,
      roll: -11,
      speed: 68,
      throttle: 0.58,
      gear: 0,
      flaps: 0,
      fuel: 38,
      hull: 92,
    });
    ac.controlSurfaces = { aileron: -0.34, elevator: -0.16, rudder: -0.1 };

    renderer.camera.mode = 'cockpit';
    renderer.snapCamera(ac);
    onStateReady({ ac, mission, uiMode: 'playing', freezeSim: true });
    return true;
  }

  if (shotName === 'approach') {
    // 3. Final Runway Approach (Exact 3.0-degree Glideslope = 2 RED · 2 WHITE PAPI Lights!):
    // Descending over golden sunset bay onto Coastal Strip RWY 36 with painted "36", tower, hangars & alpine peaks!
    const mission = createMissionState(0);
    mission.activeIndex = mission.rings.length;
    mission.ringsCleared = mission.rings.length;
    mission.streak = 8;
    mission.score = 6480;
    mission.elapsed = 128;
    mission.phase = 'approach';
    mission.rings.forEach((r) => { r.passed = true; });
    pushBanner(mission, 'FINAL APPROACH · RWY 36', 'PAPI ON GLIDESLOPE · GEAR & FLAPS DEPLOYED', '#46e8ff', 4.0);

    const ac = createAircraftState({
      pos: [-2, RUNWAY.elevation + 22.3, RUNWAY.southZ + 330],
      heading: 0.4,
      pitch: -2.8,
      roll: 1.8,
      speed: 35,
      throttle: 0.36,
      gear: 1,
      flaps: 1,
      fuel: 48,
      hull: 96,
    });
    ac.verticalSpeedMps = -1.9;
    ac.verticalSpeedFpm = -375;
    ac.controlSurfaces = { aileron: 0.08, elevator: 0.22, rudder: 0.04 };
    seedTrail(ac, 20);

    renderer.camera.mode = 'chase';
    renderer.snapCamera(ac);
    onStateReady({ ac, mission, uiMode: 'playing', freezeSim: true });
    return true;
  }

  if (shotName === 'sortie') {
    // 4. Clean Runway Rollout & Docked Sortie Debrief on Coastal Strip RWY 36!
    const mission = createMissionState(0);
    mission.activeIndex = mission.rings.length;
    mission.ringsCleared = mission.rings.length;
    mission.streak = 8;
    mission.score = 11420;
    mission.elapsed = 142;
    mission.phase = 'complete';
    mission.rings.forEach((r) => { r.passed = true; });
    mission.scoreBreakdown = {
      ringsCleared: 8,
      totalRings: 8,
      landingGrade: 'BUTTER',
      sinkRate: 1.4,
      timeBonus: 1224,
      fuelBonus: 1056,
      hullBonus: 1728,
      gradeBonus: 1500,
      ringsBonus: 1200,
      total: 11420,
      fuelLeft: 44,
      hullLeft: 96,
      elapsed: 142,
    };

    const ac = createAircraftState({
      pos: [-6, RUNWAY.elevation + 1.35, RUNWAY.southZ - 140],
      heading: 0,
      pitch: 1.8,
      roll: 0,
      speed: 8,
      throttle: 0.05,
      gear: 1,
      flaps: 1,
      fuel: 44,
      hull: 96,
      onGround: true,
    });
    ac.status = 'landed';
    ac.touchdownSinkMps = 1.4;
    ac.landingGrade = 'BUTTER';

    // Soft wispy FBM tire-touchdown smoke trails behind main gear
    renderer.spawnParticles([-7.6, RUNWAY.elevation + 0.65, RUNWAY.southZ - 135], 5, {
      color: [0.96, 0.92, 0.88],
      size: 1.15,
      spread: 2.2,
      life: 1.4,
      emissive: 0.2,
    });
    renderer.spawnParticles([-4.4, RUNWAY.elevation + 0.65, RUNWAY.southZ - 135], 5, {
      color: [0.96, 0.92, 0.88],
      size: 1.15,
      spread: 2.2,
      life: 1.4,
      emissive: 0.2,
    });

    renderer.camera.mode = 'chase';
    renderer.snapCamera(ac);
    renderer.camera.pos = [-16.0, RUNWAY.elevation + 5.8, RUNWAY.southZ - 118];
    renderer.camera.target = [11.0, RUNWAY.elevation + 5.2, RUNWAY.southZ - 178];
    renderer.camera.locked = true;
    onStateReady({ ac, mission, uiMode: 'debrief', freezeSim: true });
    return true;
  }

  return false;
}
