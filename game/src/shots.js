// Deterministic live-engine showcase scenes (`?shot=cover|cockpit|approach|sortie`).
// Every shot renders the live 3D WebGL engine, weather/lighting system, Crestline K-7 & HUD.

import { add3, scale3, sub3 } from './math.js';
import { createAircraftState } from './flightModel.js';
import { createMissionState, pushBanner } from './missions.js';
import { RUNWAY } from './terrain.js';
import { setLightingPreset } from './weather.js';

function seedTrail(ac, count = 30) {
  ac.trailLeft = [];
  ac.trailRight = [];
  for (let i = count; i >= 1; i--) {
    const back = scale3(ac.forward, -i * 2.0);
    const drop = [0, Math.sin(i * 0.08) * 0.22, 0];
    const base = add3(add3(ac.pos, back), drop);
    ac.trailLeft.push(add3(add3(base, scale3(ac.right, -5.68)), scale3(ac.up, 0.48)));
    ac.trailRight.push(add3(add3(base, scale3(ac.right, 5.68)), scale3(ac.up, 0.48)));
  }
}

export function applyShowcaseShot(shotName, renderer, weather, onStateReady) {
  if (!shotName) return false;
  renderer.clearEffects();

  if (shotName === 'cover') {
    // 1. PROMO KEY-ART COVER (Chase View):
    // Close dynamic 3/4 rear-quarter chase angle (aircraft fills ~1/3 frame in lower-left),
    // backlit golden-hour sun & painted sunset clouds, billowing Sea of Clouds below with sunlit river,
    // 3-tier eroded snow-capped peaks, and glowing target ring chain along the upper-right leading line!
    const mission = createMissionState(0);
    mission.activeIndex = 2;
    mission.ringsCleared = 2;
    mission.streak = 2;
    mission.score = 1850;
    mission.elapsed = 34;
    mission.rings[0].passed = true;
    mission.rings[1].passed = true;

    setLightingPreset(weather, 'golden', true);
    weather.cloudSeaAlt = 186.0;
    weather.cloudSeaDensity = 0.92;
    weather.landingLightOn = false;

    // Curve of glowing rings leading diagonally across the open golden valley toward the snow massif
    mission.rings[2].pos = [225, 292, 330];
    mission.rings[2].dir = [-0.58, 0.04, -0.81];
    mission.rings[3].pos = [45, 304, 15];
    mission.rings[3].dir = [-0.46, 0.05, -0.88];
    mission.rings[4].pos = [-155, 332, -425];
    mission.rings[4].dir = [-0.36, 0.07, -0.93];

    const ac = createAircraftState({
      pos: [375, 272, 515],
      heading: 317,
      pitch: 4.2,
      roll: -22,
      speed: 76,
      throttle: 0.86,
      gear: 0,
      flaps: 0,
      fuel: 76,
      hull: 100,
    });
    ac.controlSurfaces = { aileron: -0.45, elevator: 0.16, rudder: -0.14 };
    ac.gForce = 1.5;
    seedTrail(ac, 32);

    renderer.camera.mode = 'chase';
    // Heroic 3/4 rear-quarter framing: full wingspan (port red to starboard green nav light) sits cleanly
    // in the lower-left third (~35% width), leaving upper-right & horizon open for rings, cloud sea & snow peaks!
    renderer.camera.pos = add3(
      add3(sub3(ac.pos, scale3(ac.forward, 14.2)), scale3(ac.right, 3.3)),
      [0, 2.3, 0],
    );
    renderer.camera.target = add3(
      add3(ac.pos, scale3(ac.forward, 48)),
      add3(scale3(ac.right, 5.4), [0, 5.2, 0]),
    );
    renderer.camera.up = [0, 1, 0];
    renderer.camera.fovOverride = 54;
    renderer.camera.locked = true;

    onStateReady({ ac, mission, uiMode: 'playing', freezeSim: true });
    return true;
  }

  if (shotName === 'cockpit') {
    // 2. DETAILED LIT COCKPIT VIEW:
    // Sortie 02 Canyon Fuel Relay banking above sunlit eroded cliffs & alpine cloud-sea toward an Emerald Fuel Gate!
    const mission = createMissionState(1);
    mission.activeIndex = 1;
    mission.ringsCleared = 1;
    mission.streak = 1;
    mission.score = 720;
    mission.elapsed = 29;
    mission.rings[0].passed = true;

    setLightingPreset(weather, 'golden', true);
    weather.nightFactor = 0.22;
    weather.cloudSeaAlt = 132.0;
    weather.cloudSeaDensity = 0.78;

    mission.rings[1].pos = [215, 214, 290];
    mission.rings[1].dir = [-0.55, 0.02, -0.83];
    mission.rings[2].pos = [20, 224, -100];
    mission.rings[2].dir = [-0.42, 0.04, -0.90];

    const ac = createAircraftState({
      pos: [332, 222, 468],
      heading: 322,
      pitch: 0.6,
      roll: -11,
      speed: 68,
      throttle: 0.58,
      gear: 0,
      flaps: 0,
      fuel: 38,
      hull: 92,
    });
    ac.controlSurfaces = { aileron: -0.32, elevator: -0.14, rudder: -0.1 };

    renderer.camera.mode = 'cockpit';
    renderer.camera.locked = false;
    renderer.camera.fovOverride = null;
    renderer.snapCamera(ac);
    onStateReady({ ac, mission, uiMode: 'playing', freezeSim: true });
    return true;
  }

  if (shotName === 'approach') {
    // 3. TWILIGHT DUSK / NIGHT-OPS RUNWAY APPROACH (RWY 36 + 2 RED / 2 WHITE PAPI + LED HEADLIGHT BEAMS!):
    // Showcases dynamic dusk-to-night aviation lighting, glowing runway centerline & lead-in rabbit lights,
    // illuminated tower/hangars, underwing landing light cones, and precision glideslope!
    const mission = createMissionState(2);
    mission.activeIndex = mission.rings.length;
    mission.ringsCleared = mission.rings.length;
    mission.streak = 7;
    mission.score = 7420;
    mission.elapsed = 132;
    mission.phase = 'approach';
    mission.rings.forEach((r) => { r.passed = true; });
    pushBanner(mission, 'NIGHT-OPS APPROACH · RWY 36', 'PAPI ON GLIDESLOPE · LANDING LIGHTS & GEAR DEPLOYED', '#46e8ff', 4.0);

    setLightingPreset(weather, 'dusk', true);
    weather.landingLightOn = true;
    weather.cloudSeaAlt = 98.0;
    weather.cloudSeaDensity = 0.52;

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
    renderer.camera.locked = false;
    renderer.camera.fovOverride = null;
    renderer.snapCamera(ac);
    onStateReady({ ac, mission, uiMode: 'playing', freezeSim: true });
    return true;
  }

  if (shotName === 'sortie') {
    // 4. COMPLETE SORTIE FLOW & TOUCHDOWN DEBRIEF ON RWY 36:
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
      forced: false,
      sinkRate: 1.3,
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

    setLightingPreset(weather, 'golden', true);
    weather.cloudSeaAlt = 112.0;
    weather.cloudSeaDensity = 0.68;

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
    ac.touchdownSinkMps = 1.3;
    ac.landingGrade = 'BUTTER';

    renderer.spawnParticles([-7.6, RUNWAY.elevation + 0.65, RUNWAY.southZ - 135], 5, {
      color: [0.96, 0.92, 0.88], size: 1.1, spread: 2.0, life: 1.4,
    });
    renderer.spawnParticles([-4.4, RUNWAY.elevation + 0.65, RUNWAY.southZ - 135], 5, {
      color: [0.96, 0.92, 0.88], size: 1.1, spread: 2.0, life: 1.4,
    });

    renderer.camera.mode = 'chase';
    renderer.camera.fovOverride = 54;
    renderer.camera.pos = [-15.8, RUNWAY.elevation + 5.6, RUNWAY.southZ - 118];
    renderer.camera.target = [10.5, RUNWAY.elevation + 5.0, RUNWAY.southZ - 178];
    renderer.camera.up = [0, 1, 0];
    renderer.camera.locked = true;
    onStateReady({ ac, mission, uiMode: 'debrief', freezeSim: true });
    return true;
  }

  return false;
}
