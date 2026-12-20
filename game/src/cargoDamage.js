// Cargo payload physics, 3-part subsystem damage model (wings / engine / gear),
// and tactical low-fuel DIVERT vs PUSH ON decision state for Cloudridge Run.

import { clamp, lerp } from './math.js';

export const LOW_FUEL_DECISION_PCT = 28;
export const EMPTY_WEIGHT_KG = 1150;
export const MAX_CARGO_KG = 950;

export function createSubsystemHealth(initial = {}) {
  return {
    wings: clamp(initial.wings ?? 100, 0, 100),
    engine: clamp(initial.engine ?? 100, 0, 100),
    gear: clamp(initial.gear ?? 100, 0, 100),
  };
}

export function computeOverallHull(systems) {
  return Math.round((systems.wings * 0.36 + systems.engine * 0.34 + systems.gear * 0.30));
}

// Cargo mass & wing damage directly affect stall speed, climb/thrust ratio, and control agility.
export function computeFlightLoadFactors(cargoKg, systems) {
  const payload = clamp(cargoKg ?? 0, 0, MAX_CARGO_KG);
  const weightRatio = (EMPTY_WEIGHT_KG + payload) / EMPTY_WEIGHT_KG; // 1.00 .. ~1.83
  const loadNorm = payload / MAX_CARGO_KG;

  const wingFactor = 0.55 + 0.45 * (systems.wings / 100);
  const engineFactor = 0.48 + 0.52 * (systems.engine / 100);
  const gearFactor = 0.65 + 0.35 * (systems.gear / 100);

  return {
    weightRatio,
    loadNorm,
    stallMultiplier: (1.0 + loadNorm * 0.24) * (1.0 + (1 - systems.wings / 100) * 0.16),
    thrustMultiplier: engineFactor / Math.pow(weightRatio, 0.26),
    liftMultiplier: wingFactor / Math.pow(weightRatio, 0.14),
    rollMultiplier: (1.0 - loadNorm * 0.18) * (0.62 + 0.38 * (systems.wings / 100)),
    pitchMultiplier: (1.0 - loadNorm * 0.14) * (0.72 + 0.28 * (systems.wings / 100)),
    dragPenalty: (1 - systems.gear / 100) * 0.0022 + (1 - systems.wings / 100) * 0.0018,
    gearFactor,
  };
}

export function applySubsystemDamage(systems, kind, amount) {
  const dmg = Math.max(0, amount);
  if (kind === 'wingstrike') {
    systems.wings = clamp(systems.wings - dmg * 0.72, 0, 100);
    systems.engine = clamp(systems.engine - dmg * 0.18, 0, 100);
    systems.gear = clamp(systems.gear - dmg * 0.10, 0, 100);
  } else if (kind === 'gear') {
    systems.gear = clamp(systems.gear - dmg * 0.76, 0, 100);
    systems.wings = clamp(systems.wings - dmg * 0.12, 0, 100);
    systems.engine = clamp(systems.engine - dmg * 0.12, 0, 100);
  } else if (kind === 'belly') {
    systems.engine = clamp(systems.engine - dmg * 0.42, 0, 100);
    systems.gear = clamp(systems.gear - dmg * 0.34, 0, 100);
    systems.wings = clamp(systems.wings - dmg * 0.24, 0, 100);
  } else {
    systems.wings = clamp(systems.wings - dmg * 0.36, 0, 100);
    systems.engine = clamp(systems.engine - dmg * 0.34, 0, 100);
    systems.gear = clamp(systems.gear - dmg * 0.30, 0, 100);
  }
  return computeOverallHull(systems);
}

export function createFuelDecision() {
  return {
    active: false,     // Prompt visible waiting for pilot [J] or [K]
    resolved: null,    // null | 'divert' | 'push'
    scoreMult: 1.0,
    burnMult: 1.0,
  };
}

export function checkLowFuelDecision(decision, ac, mission) {
  if (!decision || decision.resolved || decision.active) return false;
  if (ac.status !== 'flying' || mission.phase !== 'rings') return false;
  if (ac.fuel > 0 && ac.fuel <= LOW_FUEL_DECISION_PCT) {
    decision.active = true;
    return true;
  }
  return false;
}

export function resolveFuelDecision(decision, choice, mission) {
  if (!decision || decision.resolved) return null;
  decision.active = false;
  decision.resolved = choice;
  if (choice === 'divert') {
    decision.scoreMult = 0.85;
    decision.burnMult = 0.72; // Lean emergency mixture for safe glide back to RWY 36
    mission.phase = 'approach';
    return { label: 'DIVERTED TO RWY 36', detail: 'MIXTURE LEANED (-28% BURN) · ×0.85 SCORE', color: '#4ee8ff' };
  }
  decision.scoreMult = 1.30;
  decision.burnMult = 1.0;
  return { label: 'PUSHING ON TO GATES', detail: 'HIGH-RISK COMMIT · ×1.30 BONUS MULTIPLIER', color: '#ffbe44' };
}

export function formatDamageSummary(systems) {
  const low = [];
  if (systems.wings < 70) low.push(`WNG ${Math.round(systems.wings)}%`);
  if (systems.engine < 70) low.push(`ENG ${Math.round(systems.engine)}%`);
  if (systems.gear < 70) low.push(`GER ${Math.round(systems.gear)}%`);
  return low.length ? low.join(' · ') : 'ALL NOMINAL';
}
