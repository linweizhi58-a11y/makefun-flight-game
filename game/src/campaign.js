// Nine-sortie regional campaign structure (3 regions x 3 sorties) for Cloudridge Run.
// Every sortie uses real flight parameters: wind vector/gusts, lighting phase, fuel load, ring count,
// and cargo payload mass that affects stall speed, climb rate, and landing margin.

import { norm3, sub3 } from './math.js';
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

function buildCloudridgeRoute(ringCount, radius, hasFuel) {
  const base = [
    ringAt(125, 180, 92, radius, 'ring'),
    ringAt(riverCenterX(-140) + 40, -140, 108, radius, 'ring'),
    ringAt(riverCenterX(-560) - 20, -560, 128, radius, 'ring'),
    ringAt(riverCenterX(-1020) - 95, -1020, 145, radius, 'ring'),
    ringAt(riverCenterX(-1380) - 260, -1380, 165, radius, 'ring'),
    ringAt(-560, -760, 155, radius, hasFuel ? 'fuel' : 'ring'),
    ringAt(-660, 140, 125, radius, 'ring'),
    ringAt(-520, 740, 112, radius, 'ring'),
    ringAt(-410, 1220, 98, radius + 1, 'ring'),
  ];
  return orientRings(base.slice(0, Math.min(ringCount, base.length)));
}

function buildCanyonRoute(ringCount, radius, extraFuel) {
  const base = [
    ringAt(riverCenterX(80), 80, 74, radius, 'ring'),
    ringAt(riverCenterX(-340), -340, 62, radius - 1, 'fuel'),
    ringAt(riverCenterX(-740), -740, 88, radius, 'ring'),
    ringAt(riverCenterX(-1180), -1180, 95, radius, 'ring'),
    ringAt(riverCenterX(-1640), -1640, 105, radius, 'ring'),
    ringAt(-340, -1420, 155, radius, extraFuel ? 'fuel' : 'ring'),
    ringAt(-480, -680, 90, radius - 1, 'fuel'),
    ringAt(-520, 240, 110, radius, 'ring'),
    ringAt(-340, 1280, 92, radius + 1, 'ring'),
  ];
  return orientRings(base.slice(0, Math.min(ringCount, base.length)));
}

function buildGaleCoastRoute(ringCount, radius, fuelStop) {
  const base = [
    ringAt(-340, -140, 130, radius, 'ring'),
    ringAt(-580, -680, 145, radius, 'ring'),
    ringAt(-240, -1240, 160, radius, 'ring'),
    ringAt(280, -1120, 148, radius, fuelStop ? 'fuel' : 'ring'),
    ringAt(480, -420, 125, radius, 'ring'),
    ringAt(360, 480, 110, radius, 'ring'),
    ringAt(240, 980, 98, radius + 1, 'ring'),
    ringAt(160, 1480, 92, radius + 2, 'ring'),
  ];
  return orientRings(base.slice(0, Math.min(ringCount, base.length)));
}

export const CAMPAIGN_REGIONS = [
  { id: 'cloudridge', label: 'CLOUDRIDGE', code: 'R1' },
  { id: 'canyon', label: 'CANYON', code: 'R2' },
  { id: 'gale', label: 'GALE COAST', code: 'R3' },
];

export const CAMPAIGN_SORTIES = [
  // Region 1: Cloudridge Valley
  {
    id: 'cr-1', region: 'cloudridge', regionLabel: 'CLOUDRIDGE', code: '1-1',
    name: 'Cloudridge Ring Run', shortName: 'Ring Run',
    subtitle: 'Alpine Valley Circuit & Coastal Landing',
    brief: 'Light mail payload in golden air. Thread 8 gates over the river valley and land on RWY 36.',
    difficulty: 'STD', timeLabel: 'GOLD', timeLimitSec: 210,
    startFuel: 88, fuelBurnScale: 0.92, cargoKg: 120,
    wind: [1.5, 0, 0.8], gustStrength: 0.9, startNight: 0.04, nightRate: 0.0020, cloudSea: 0.72,
    ringCount: 8,
    spawn: { pos: [0, RUNWAY.elevation + 68, 520], heading: 8, pitch: 2, roll: 0, speed: 62, throttle: 0.72 },
    buildRings: () => buildCloudridgeRoute(8, 27, false),
  },
  {
    id: 'cr-2', region: 'cloudridge', regionLabel: 'CLOUDRIDGE', code: '1-2',
    name: 'Ridge Timber Haul', shortName: 'Timber Haul',
    subtitle: 'Heavy Cargo Climb Over Alpine Saddle',
    brief: 'Heavy 640 kg cargo raises stall speed & slows climb. Manage pitch and throttle through 7 dusk gates.',
    difficulty: 'CARGO', timeLabel: 'DUSK', timeLimitSec: 225,
    startFuel: 76, fuelBurnScale: 1.12, cargoKg: 640,
    wind: [-3.6, 0, 1.4], gustStrength: 1.9, startNight: 0.44, nightRate: 0.0028, cloudSea: 0.68,
    ringCount: 7,
    spawn: { pos: [0, RUNWAY.elevation + 72, 540], heading: 8, pitch: 1, roll: 0, speed: 64, throttle: 0.80 },
    buildRings: () => buildCloudridgeRoute(7, 26, true),
  },
  {
    id: 'cr-3', region: 'cloudridge', regionLabel: 'CLOUDRIDGE', code: '1-3',
    name: 'Starlight Ridge Mail', shortName: 'Night Mail',
    subtitle: 'Full Night Run With Heavy Payload',
    brief: '9 gates in full darkness with 480 kg cargo and shifting ridge winds. Trust PAPI and runway lights.',
    difficulty: 'NIGHT', timeLabel: 'NGHT', timeLimitSec: 245,
    startFuel: 68, fuelBurnScale: 1.18, cargoKg: 480,
    wind: [5.4, 0, -1.8], gustStrength: 2.8, startNight: 0.84, nightRate: 0.0005, cloudSea: 0.58,
    ringCount: 9,
    spawn: { pos: [0, RUNWAY.elevation + 78, 530], heading: 6, pitch: 1, roll: 0, speed: 65, throttle: 0.80 },
    buildRings: () => buildCloudridgeRoute(9, 26, true),
  },

  // Region 2: Canyon Gorge
  {
    id: 'cy-1', region: 'canyon', regionLabel: 'CANYON', code: '2-1',
    name: 'Canyon Fuel Relay', shortName: 'Fuel Relay',
    subtitle: 'Low-Fuel River Gorge Endurance',
    brief: 'Fuel starts critical (54%). Dive low for Emerald Fuel Gates or decide to divert before tanks run dry.',
    difficulty: 'FUEL', timeLabel: 'GOLD', timeLimitSec: 230,
    startFuel: 54, fuelBurnScale: 1.48, cargoKg: 260,
    wind: [3.2, 0, -1.2], gustStrength: 1.8, startNight: 0.20, nightRate: 0.0030, cloudSea: 0.62,
    ringCount: 9,
    spawn: { pos: [185, 118, 420], heading: 12, pitch: -1, roll: 0, speed: 60, throttle: 0.62 },
    buildRings: () => buildCanyonRoute(9, 25, false),
  },
  {
    id: 'cy-2', region: 'canyon', regionLabel: 'CANYON', code: '2-2',
    name: 'Gorge Medical Drop', shortName: 'Med Drop',
    subtitle: 'Max Payload Express at Twilight',
    brief: 'Urgent 820 kg medical cargo. Plan energy carefully—steep climbs stall early under full weight.',
    difficulty: 'HEAVY', timeLabel: 'DUSK', timeLimitSec: 215,
    startFuel: 64, fuelBurnScale: 1.32, cargoKg: 820,
    wind: [-4.8, 0, 0.9], gustStrength: 2.5, startNight: 0.50, nightRate: 0.0026, cloudSea: 0.66,
    ringCount: 7,
    spawn: { pos: [175, 128, 420], heading: 10, pitch: 0, roll: 0, speed: 66, throttle: 0.82 },
    buildRings: () => buildCanyonRoute(7, 25, true),
  },
  {
    id: 'cy-3', region: 'canyon', regionLabel: 'CANYON', code: '2-3',
    name: 'Blackwater Night Pass', shortName: 'Night Pass',
    subtitle: 'Tight Night Gorge & Fuel Gamble',
    brief: '46% fuel, 390 kg cargo, tight gates in night turbulence. Hit fuel relays or call a divert.',
    difficulty: 'ACE', timeLabel: 'NGHT', timeLimitSec: 235,
    startFuel: 46, fuelBurnScale: 1.42, cargoKg: 390,
    wind: [6.4, 0, 2.2], gustStrength: 3.4, startNight: 0.88, nightRate: 0.0004, cloudSea: 0.54,
    ringCount: 8,
    spawn: { pos: [180, 122, 410], heading: 10, pitch: 0, roll: 0, speed: 62, throttle: 0.72 },
    buildRings: () => buildCanyonRoute(8, 24, true),
  },

  // Region 3: Gale Coast
  {
    id: 'gc-1', region: 'gale', regionLabel: 'GALE COAST', code: '3-1',
    name: 'Gale Dusk Approach', shortName: 'Gale Dusk',
    subtitle: 'Crosswind Mountain Pass & Lit Landing',
    brief: 'Strong crosswinds sweep Cloudridge Ridge. Hold tight turn discipline and nail an illuminated PAPI landing.',
    difficulty: 'WIND', timeLabel: 'DUSK', timeLimitSec: 195,
    startFuel: 76, fuelBurnScale: 1.15, cargoKg: 300,
    wind: [7.8, 0, 1.5], gustStrength: 4.5, startNight: 0.54, nightRate: 0.0036, cloudSea: 0.76,
    ringCount: 7,
    spawn: { pos: [-160, 185, 360], heading: 342, pitch: 1, roll: 0, speed: 66, throttle: 0.78 },
    buildRings: () => buildGaleCoastRoute(7, 23, false),
  },
  {
    id: 'gc-2', region: 'gale', regionLabel: 'GALE COAST', code: '3-2',
    name: 'Storm Beacon Cargo', shortName: 'Storm Haul',
    subtitle: 'Gusting Headwinds & 740 kg Freight',
    brief: 'High crosswind shear plus 740 kg cargo. Protect wings and landing gear on final approach.',
    difficulty: 'HARD', timeLabel: 'GOLD', timeLimitSec: 215,
    startFuel: 70, fuelBurnScale: 1.28, cargoKg: 740,
    wind: [-9.2, 0, 2.4], gustStrength: 5.0, startNight: 0.16, nightRate: 0.0032, cloudSea: 0.80,
    ringCount: 8,
    spawn: { pos: [-155, 192, 360], heading: 344, pitch: 1, roll: 0, speed: 68, throttle: 0.84 },
    buildRings: () => buildGaleCoastRoute(8, 23, true),
  },
  {
    id: 'gc-3', region: 'gale', regionLabel: 'GALE COAST', code: '3-3',
    name: 'Night Gale Gauntlet', shortName: 'Gauntlet',
    subtitle: 'Ultimate Night Crosswind Cargo Sortie',
    brief: '9.8 kt crosswinds, 52% fuel, 900 kg max cargo, full night. The ultimate test of throttle & gear discipline.',
    difficulty: 'ELITE', timeLabel: 'NGHT', timeLimitSec: 225,
    startFuel: 52, fuelBurnScale: 1.38, cargoKg: 900,
    wind: [9.8, 0, -2.1], gustStrength: 5.6, startNight: 0.90, nightRate: 0.0002, cloudSea: 0.62,
    ringCount: 8,
    spawn: { pos: [-165, 198, 355], heading: 342, pitch: 1, roll: 0, speed: 70, throttle: 0.88 },
    buildRings: () => buildGaleCoastRoute(8, 23, true),
  },
];

export function getSortieWindKt(sortie) {
  const mps = Math.hypot(sortie.wind[0], sortie.wind[2]);
  return Math.round(mps * 1.943844);
}

export function formatSortieTags(sortie) {
  return `${getSortieWindKt(sortie)}KT · ${sortie.startFuel}% · ${sortie.cargoKg}KG`;
}

export function createCampaignProgress() {
  return {
    completed: new Set(),
    bestScores: new Map(),
  };
}

export function recordSortieCompletion(progress, sortieId, score) {
  progress.completed.add(sortieId);
  const prev = progress.bestScores.get(sortieId) ?? 0;
  if (score > prev) progress.bestScores.set(sortieId, score);
}
