// Mission definitions, 3D target ring courses, aerial fuel relays, and sortie scoring.

import { dist3, norm3, sub3 } from './math.js';
import { RUNWAY, riverCenterX, sampleTerrainHeight } from './terrain.js';

function ringAt(x, z, clearanceM, radius = 26, type = 'ring') {
  const ground = Math.max(0, sampleTerrainHeight(x, z));
  return {
    pos: [x, ground + clearanceM, z],
    radius,
    type, // 'ring' | 'fuel'
    passed: false,
    dir: [0, 0, -1],
  };
}

function orientRings(rings) {
  for (let i = 0; i < rings.length; i++) {
    const prev = i > 0 ? rings[i - 1].pos : [RUNWAY.centerX, RUNWAY.elevation + 30, RUNWAY.northZ];
    const next = i + 1 < rings.length ? rings[i + 1].pos : [RUNWAY.centerX, RUNWAY.elevation + 25, RUNWAY.southZ + 220];
    const tangent = sub3(next, prev);
    tangent[1] *= 0.25;
    rings[i].dir = norm3(tangent);
  }
  return rings;
}

export const MISSION_CATALOG = [
  {
    id: 'cloudridge-run',
    code: 'SORTIE 01',
    name: 'Cloudridge Ring Run',
    subtitle: 'Alpine Valley Circuit & Coastal Landing',
    brief: 'Climb off RWY 36, thread 8 rings through the river canyon and alpine saddle, then touch down on Coastal Strip RWY 36.',
    difficulty: 'STANDARD',
    timeLimitSec: 210,
    startFuel: 88,
    fuelBurnScale: 0.92,
    wind: [1.5, 0, 0.8],
    gustStrength: 0.9,
    startNight: 0.04,
    nightRate: 0.0022,
    cloudSea: 0.72,
    spawn: {
      pos: [0, RUNWAY.elevation + 68, 520],
      heading: 8,
      pitch: 2,
      roll: 0,
      speed: 62,
      throttle: 0.72,
      gear: 0,
      flaps: 0,
      onGround: false,
    },
    buildRings() {
      const r1x = riverCenterX(180);
      const r2x = riverCenterX(-320);
      const r3x = riverCenterX(-860);
      const r4x = riverCenterX(-1380);
      return orientRings([
        ringAt(125, 180, 92, 27, 'ring'),
        ringAt(r1x + 40, -140, 108, 27, 'ring'),
        ringAt(r2x - 20, -560, 128, 26, 'ring'),
        ringAt(r3x - 95, -1020, 145, 26, 'ring'),
        ringAt(r4x - 260, -1380, 165, 27, 'ring'),
        ringAt(-560, -760, 155, 27, 'ring'),
        ringAt(-660, 140, 125, 27, 'ring'),
        ringAt(-410, 1220, 98, 28, 'ring'),
      ]);
    },
  },
  {
    id: 'canyon-relay',
    code: 'SORTIE 02',
    name: 'Canyon Fuel Relay',
    subtitle: 'Low-Fuel River Gorge Endurance',
    brief: 'Fuel is critical (54%). Dive low into the gorge for optional Emerald Fuel Rings or lean throttle to glide home.',
    difficulty: 'TACTICAL',
    timeLimitSec: 230,
    startFuel: 54,
    fuelBurnScale: 1.48,
    wind: [3.2, 0, -1.2],
    gustStrength: 1.8,
    startNight: 0.20,
    nightRate: 0.0032,
    cloudSea: 0.62,
    spawn: {
      pos: [185, 118, 420],
      heading: 12,
      pitch: -1,
      roll: 0,
      speed: 60,
      throttle: 0.62,
      gear: 0,
      flaps: 0,
      onGround: false,
    },
    buildRings() {
      return orientRings([
        ringAt(riverCenterX(80), 80, 74, 25, 'ring'),
        ringAt(riverCenterX(-340), -340, 62, 24, 'fuel'),
        ringAt(riverCenterX(-740), -740, 88, 24, 'ring'),
        ringAt(riverCenterX(-1180), -1180, 95, 24, 'ring'),
        ringAt(riverCenterX(-1640), -1640, 105, 25, 'ring'),
        ringAt(-340, -1420, 155, 25, 'ring'),
        ringAt(-480, -680, 90, 24, 'fuel'),
        ringAt(-520, 240, 110, 25, 'ring'),
        ringAt(-340, 1280, 92, 26, 'ring'),
      ]);
    },
  },
  {
    id: 'gale-approach',
    code: 'SORTIE 03',
    name: 'Gale Dusk Approach',
    subtitle: 'Gusting Twilight Pass & Night-Lit RWY 36 Touchdown',
    brief: 'Dusk fades into night as crosswind gusts sweep Cloudridge Ridge. Thread 7 gates and stick an illuminated PAPI landing.',
    difficulty: 'ACE',
    timeLimitSec: 195,
    startFuel: 76,
    fuelBurnScale: 1.15,
    wind: [7.8, 0, 1.5],
    gustStrength: 4.5,
    startNight: 0.54,
    nightRate: 0.0038,
    cloudSea: 0.76,
    spawn: {
      pos: [-160, 185, 360],
      heading: 342,
      pitch: 1,
      roll: 0,
      speed: 66,
      throttle: 0.78,
      gear: 0,
      flaps: 0,
      onGround: false,
    },
    buildRings() {
      return orientRings([
        ringAt(-340, -140, 130, 23, 'ring'),
        ringAt(-580, -680, 145, 23, 'ring'),
        ringAt(-240, -1240, 160, 23, 'ring'),
        ringAt(280, -1120, 148, 23, 'ring'),
        ringAt(480, -420, 125, 23, 'ring'),
        ringAt(360, 480, 110, 24, 'ring'),
        ringAt(160, 1480, 92, 25, 'ring'),
      ]);
    },
  },
];

export function createMissionState(missionIndex = 0) {
  const def = MISSION_CATALOG[missionIndex % MISSION_CATALOG.length];
  const rings = def.buildRings();
  return {
    index: missionIndex % MISSION_CATALOG.length,
    def,
    id: def.id,
    code: def.code,
    name: def.name,
    subtitle: def.subtitle,
    brief: def.brief,
    difficulty: def.difficulty,
    timeLimitSec: def.timeLimitSec,
    fuelBurnScale: def.fuelBurnScale,
    wind: [...def.wind],
    liveWind: [...def.wind],
    liveTurbulence: 0,
    gustStrength: def.gustStrength,
    startNight: def.startNight ?? 0.05,
    nightRate: def.nightRate ?? 0.0025,
    cloudSea: def.cloudSea ?? 0.68,
    rings,
    activeIndex: 0,
    ringsCleared: 0,
    totalRings: rings.length,
    elapsed: 0,
    score: 0,
    streak: 0,
    phase: 'rings', // 'rings' | 'approach' | 'complete' | 'failed'
    bannerText: '',
    bannerSub: '',
    bannerColor: '#38e8ff',
    bannerTimer: 0,
    scoreBreakdown: null,
  };
}

export function getActiveObjective(mission) {
  if (mission.phase === 'rings' && mission.activeIndex < mission.rings.length) {
    const ring = mission.rings[mission.activeIndex];
    return {
      kind: ring.type === 'fuel' ? 'FUEL GATE' : `GATE ${mission.activeIndex + 1}/${mission.totalRings}`,
      pos: ring.pos,
      radius: ring.radius,
      isRunway: false,
      isFuel: ring.type === 'fuel',
    };
  }
  return {
    kind: 'LAND RWY 36',
    pos: [RUNWAY.centerX, RUNWAY.elevation + 14, RUNWAY.southZ - 75],
    radius: 36,
    isRunway: true,
    isFuel: false,
  };
}

export function pushBanner(mission, text, sub = '', color = '#46e8ff', duration = 2.6) {
  mission.bannerText = text;
  mission.bannerSub = sub;
  mission.bannerColor = color;
  mission.bannerTimer = duration;
}

export function updateMissionState(mission, ac, dt, emitEvent) {
  if (mission.phase === 'complete' || mission.phase === 'failed') {
    mission.bannerTimer = Math.max(0, mission.bannerTimer - dt);
    return;
  }

  mission.elapsed += dt;
  mission.bannerTimer = Math.max(0, mission.bannerTimer - dt);

  // Check active target ring passage
  if (mission.phase === 'rings' && mission.activeIndex < mission.rings.length) {
    const ring = mission.rings[mission.activeIndex];
    const d = dist3(ac.pos, ring.pos);
    if (d <= ring.radius + 7.5) {
      ring.passed = true;
      mission.ringsCleared += 1;
      mission.streak += 1;
      const centerAccuracy = Math.max(0.5, 1.0 - d / (ring.radius + 8));
      const basePts = ring.type === 'fuel' ? 600 : 500;
      const gained = Math.round(basePts * (1 + (mission.streak - 1) * 0.25) * (0.75 + 0.5 * centerAccuracy));
      mission.score += gained;

      if (ring.type === 'fuel') {
        ac.fuel = Math.min(100, ac.fuel + 32);
        pushBanner(mission, `FUEL RELAY +32% · +${gained}`, `TANK ${Math.round(ac.fuel)}% · STREAK ×${mission.streak}`, '#3ef09b', 2.6);
        emitEvent?.('fuelRing', { pos: [...ring.pos], gained });
      } else {
        pushBanner(
          mission,
          `GATE ${mission.ringsCleared}/${mission.totalRings} · +${gained}`,
          centerAccuracy > 0.8 ? `BULLSEYE PASS · ×${mission.streak} STREAK` : `CLEAN PASS · ×${mission.streak} STREAK`,
          '#ffb84d',
          2.1,
        );
        emitEvent?.('ring', { pos: [...ring.pos], gained, streak: mission.streak });
      }

      mission.activeIndex += 1;
      if (mission.activeIndex >= mission.rings.length) {
        mission.phase = 'approach';
        pushBanner(mission, 'ALL GATES CLEARED · RETURN TO RWY 36', 'ALIGN HEADING 000° · DEPLOY GEAR [G] & FLAPS [F]', '#46e8ff', 4.2);
      }
    }
  }

  // Evaluate mission finish on landing (runway or emergency forced field landing) or crash
  if (ac.status === 'landed') {
    mission.phase = 'complete';
    const isForced = ac.landingGrade === 'FORCED FIELD';
    const timeBonus = isForced ? 0 : Math.max(0, Math.round((mission.timeLimitSec - mission.elapsed) * 18));
    const fuelBonus = Math.round(ac.fuel * (isForced ? 10 : 24));
    const hullBonus = Math.round(ac.hull * (isForced ? 12 : 18));
    const gradeBonus = isForced
      ? 250
      : ac.landingGrade === 'BUTTER'
        ? 1500
        : ac.landingGrade === 'SMOOTH'
          ? 1000
          : 550;
    const ringsBonus = !isForced && mission.ringsCleared === mission.totalRings ? 1200 : 0;
    const total = mission.score + timeBonus + fuelBonus + hullBonus + gradeBonus + ringsBonus;
    mission.score = total;
    mission.scoreBreakdown = {
      ringsCleared: mission.ringsCleared,
      totalRings: mission.totalRings,
      landingGrade: ac.landingGrade ?? 'SMOOTH',
      forced: isForced,
      sinkRate: ac.touchdownSinkMps,
      timeBonus,
      fuelBonus,
      hullBonus,
      gradeBonus,
      ringsBonus,
      total,
      fuelLeft: Math.round(ac.fuel),
      hullLeft: Math.round(ac.hull),
      elapsed: mission.elapsed,
    };
  } else if (ac.status === 'crashed') {
    mission.phase = 'failed';
  }
}
