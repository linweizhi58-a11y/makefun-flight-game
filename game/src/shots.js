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
    ac.trailLeft.push(add3(add3(base, scale3(ac.right, -5.65)), scale3(ac.up, 0.46)));
    ac.trailRight.push(add3(add3(base, scale3(ac.right, 5.65)), scale3(ac.up, 0.46)));
  }
}

export function applyShowcaseShot(shotName, renderer, onStateReady) {
  if (!shotName) return false;

  if (shotName === 'cover') {
    // 1. Hero Cover Shot (Chase View):
    // Panoramic golden-hour vista overlooking the winding river valley, forested foothills,
    // snow-capped alpine peaks, glowing sunset sky, and a curved chain of target rings ahead!
    const mission = createMissionState(0);
    mission.activeIndex = 1;
    mission.ringsCleared = 1;
    mission.streak = 2;
    mission.score = 1650;
    mission.elapsed = 34;
    mission.rings[0].passed = true;

    // Position the Crestline K-7 at an elevated alpine-valley sweep heading NW toward Gate 2 & snow peaks
    const ring = mission.rings[1];
    ring.pos[1] = 178;
    const acPos = [ring.pos[0] + 68, ring.pos[1] + 24, ring.pos[2] + 195];
    const ac = createAircraftState({
      pos: acPos,
      heading: 340,
      pitch: -4.2,
      roll: -16,
      speed: 74,
      throttle: 0.84,
      gear: 0,
      flaps: 0,
      fuel: 76,
      hull: 100,
    });
    ac.controlSurfaces = { aileron: -0.45, elevator: 0.14, rudder: -0.14 };
    ac.gForce = 1.4;
    seedTrail(ac, 30);

    renderer.camera.mode = 'chase';
    renderer.snapCamera(ac);
    onStateReady({ ac, mission, uiMode: 'playing', freezeSim: true });
    return true;
  }

  if (shotName === 'cockpit') {
    // 2. First-Person Cockpit View:
    // Canyon Fuel Relay descending through sunlit mountain ridges toward a glowing Emerald Fuel Gate!
    const mission = createMissionState(1);
    mission.activeIndex = 1;
    mission.ringsCleared = 1;
    mission.streak = 1;
    mission.score = 720;
    mission.elapsed = 29;
    mission.rings[0].passed = true;

    const ring = mission.rings[1];
    ring.pos[1] = 162;
    const ac = createAircraftState({
      pos: [ring.pos[0] + 38, ring.pos[1] + 20, ring.pos[2] + 180],
      heading: 348,
      pitch: -4.6,
      roll: -11,
      speed: 68,
      throttle: 0.58,
      gear: 0,
      flaps: 0,
      fuel: 38,
      hull: 92,
    });
    ac.controlSurfaces = { aileron: -0.35, elevator: -0.18, rudder: -0.1 };

    renderer.camera.mode = 'cockpit';
    renderer.snapCamera(ac);
    onStateReady({ ac, mission, uiMode: 'playing', freezeSim: true });
    return true;
  }

  if (shotName === 'approach') {
    // 3. Final Runway Approach (Exact 3.0-degree Glideslope = 2 WHITE · 2 RED PAPI Lights!):
    // Descending over golden sunset bay onto Coastal Strip RWY 36 with tower, hangars & snow peaks behind!
    const mission = createMissionState(0);
    mission.activeIndex = mission.rings.length;
    mission.ringsCleared = mission.rings.length;
    mission.streak = 8;
    mission.score = 6480;
    mission.elapsed = 128;
    mission.phase = 'approach';
    mission.rings.forEach((r) => { r.passed = true; });
    pushBanner(mission, 'FINAL APPROACH · RWY 36', 'PAPI ON GLIDESLOPE · GEAR & FLAPS DEPLOYED', '#46e8ff', 4.0);

    // Distance to aim point (z = southZ - 95 = 1135) is 425m -> 425 * tan(3.0 deg) = 22.3m above runway elevation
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
    // Clear view of the Crestline K-7 stopped on the runway with subtle tire smoke, control tower,
    // hangars, alpine mountains ahead, and the translucent Sortie Complete / Mission Selector card!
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

    // Crisp, subtle tire-touchdown puffs trailing behind the main landing gear
    renderer.spawnParticles([-7.6, RUNWAY.elevation + 0.5, RUNWAY.southZ - 135], 4, {
      color: [0.95, 0.93, 0.90],
      size: 0.55,
      spread: 1.4,
      life: 1.4,
      emissive: 0.25,
    });
    renderer.spawnParticles([-4.4, RUNWAY.elevation + 0.5, RUNWAY.southZ - 135], 4, {
      color: [0.95, 0.93, 0.90],
      size: 0.55,
      spread: 1.4,
      life: 1.4,
      emissive: 0.25,
    });

    renderer.camera.mode = 'chase';
    renderer.snapCamera(ac);
    // Frame aircraft cleanly in the left-center on RWY 36 with tower, hangars & snow peaks unobstructed beside the debrief card
    renderer.camera.pos = [-16.0, RUNWAY.elevation + 5.8, RUNWAY.southZ - 118];
    renderer.camera.target = [11.0, RUNWAY.elevation + 5.2, RUNWAY.southZ - 178];
    renderer.camera.locked = true;
    onStateReady({ ac, mission, uiMode: 'debrief', freezeSim: true });
    return true;
  }

  return false;
}
