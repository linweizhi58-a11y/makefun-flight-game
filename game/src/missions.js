// Mission runtime state, active target progression, low-fuel decision hook & sortie scoring.
// Reuses the 9-sortie campaign catalog from campaign.js.

import { dist3 } from './math.js';
import { RUNWAY } from './terrain.js';
import { CAMPAIGN_SORTIES } from './campaign.js';
import { checkLowFuelDecision, createFuelDecision } from './cargoDamage.js';

export const MISSION_CATALOG = CAMPAIGN_SORTIES;

export function createMissionState(missionIndex = 0) {
  const safeIdx = ((missionIndex % MISSION_CATALOG.length) + MISSION_CATALOG.length) % MISSION_CATALOG.length;
  const def = MISSION_CATALOG[safeIdx];
  const rings = def.buildRings();
  return {
    index: safeIdx,
    def,
    id: def.id,
    region: def.region,
    regionLabel: def.regionLabel,
    code: def.code,
    name: def.name,
    shortName: def.shortName,
    subtitle: def.subtitle,
    brief: def.brief,
    difficulty: def.difficulty,
    timeLabel: def.timeLabel,
    timeLimitSec: def.timeLimitSec,
    fuelBurnScale: def.fuelBurnScale,
    cargoKg: def.cargoKg ?? 120,
    wind: [...def.wind],
    liveWind: [...def.wind],
    liveTurbulence: 0,
    gustStrength: def.gustStrength,
    startNight: def.startNight ?? 0.05,
    nightRate: def.nightRate ?? 0.0025,
    cloudSea: def.cloudSea ?? 0.68,
    fuelDecision: createFuelDecision(),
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

  if (checkLowFuelDecision(mission.fuelDecision, ac, mission)) {
    emitEvent?.('lowFuelPrompt', { fuel: ac.fuel });
  }

  if (mission.phase === 'rings' && mission.activeIndex < mission.rings.length) {
    const ring = mission.rings[mission.activeIndex];
    const d = dist3(ac.pos, ring.pos);
    if (d <= ring.radius + 7.5) {
      ring.passed = true;
      mission.ringsCleared += 1;
      mission.streak += 1;
      const centerAccuracy = Math.max(0.5, 1.0 - d / (ring.radius + 8));
      const basePts = ring.type === 'fuel' ? 600 : 500;
      const riskMult = mission.fuelDecision?.scoreMult ?? 1.0;
      const gained = Math.round(basePts * (1 + (mission.streak - 1) * 0.25) * (0.75 + 0.5 * centerAccuracy) * riskMult);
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

  if (ac.status === 'landed') {
    mission.phase = 'complete';
    const isForced = ac.landingGrade === 'FORCED FIELD';
    const riskMult = mission.fuelDecision?.scoreMult ?? 1.0;
    const cargoBonus = Math.round((mission.cargoKg ?? 0) * 1.15);
    const timeBonus = isForced ? 0 : Math.max(0, Math.round((mission.timeLimitSec - mission.elapsed) * 16));
    const fuelBonus = Math.round(ac.fuel * (isForced ? 10 : 22));
    const hullBonus = Math.round(ac.hull * (isForced ? 12 : 18));
    const gradeBonus = isForced
      ? 250
      : ac.landingGrade === 'BUTTER'
        ? 1500
        : ac.landingGrade === 'SMOOTH'
          ? 1000
          : 550;
    const ringsBonus = !isForced && mission.ringsCleared === mission.totalRings ? 1200 : 0;
    const rawTotal = mission.score + timeBonus + fuelBonus + hullBonus + gradeBonus + ringsBonus + cargoBonus;
    const total = Math.round(rawTotal * riskMult);
    mission.score = total;
    mission.scoreBreakdown = {
      ringsCleared: mission.ringsCleared,
      totalRings: mission.totalRings,
      landingGrade: ac.landingGrade ?? 'SMOOTH',
      forced: isForced,
      sinkRate: ac.touchdownSinkMps,
      cargoKg: mission.cargoKg ?? 0,
      cargoBonus,
      decision: mission.fuelDecision?.resolved ?? null,
      scoreMult: riskMult,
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
