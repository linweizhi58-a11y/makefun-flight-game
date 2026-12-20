// Cloudridge Run — main simulation loop, weather/dusk-night orchestration, crash debris & UI bindings.

import { createFlightAudio } from './audio.js';
import { createCampaignProgress, formatSortieTags, recordSortieCompletion } from './campaign.js';
import { resolveFuelDecision } from './cargoDamage.js';
import { createAircraftState, stepAircraftPhysics } from './flightModel.js';
import { createHudRenderer } from './hud.js';
import { createFlightInput } from './input.js';
import { MISSION_CATALOG, createMissionState, pushBanner, updateMissionState } from './missions.js';
import { createRenderer } from './renderer.js';
import { applyShowcaseShot } from './shots.js';
import { createWeatherState, cycleLightingMode, describeLighting, updateWeather } from './weather.js';

const glCanvas = document.getElementById('gl-canvas');
const hudCanvas = document.getElementById('hud-canvas');

const titleOverlay = document.getElementById('title-overlay');
const pauseOverlay = document.getElementById('pause-overlay');
const debriefOverlay = document.getElementById('debrief-overlay');
const missionListEl = document.getElementById('mission-list');
const btnLaunch = document.getElementById('btn-launch');
const btnCamMode = document.getElementById('btn-cam-mode');
const btnLightMode = document.getElementById('btn-light-mode');
const btnQualMode = document.getElementById('btn-qual-mode');
const btnResume = document.getElementById('btn-resume');
const btnLightPause = document.getElementById('btn-light-pause');
const btnQualPause = document.getElementById('btn-qual-pause');
const btnRestartPause = document.getElementById('btn-restart-pause');
const btnMenuPause = document.getElementById('btn-menu-pause');
const btnFlyNext = document.getElementById('btn-fly-next');
const btnDebriefMenu = document.getElementById('btn-debrief-menu');
const pauseMissionName = document.getElementById('pause-mission-name');
const debriefCard = debriefOverlay.querySelector('.debrief-card');
const debriefBadge = document.getElementById('debrief-badge');
const debriefTitle = document.getElementById('debrief-title');
const debriefSubtitle = document.getElementById('debrief-subtitle');
const debriefStats = document.getElementById('debrief-stats');
const debriefMissionTabs = document.getElementById('debrief-mission-tabs');

const renderer = createRenderer(glCanvas);
const hud = createHudRenderer(hudCanvas);
const audio = createFlightAudio();

let selectedMissionIndex = 0;
const campaignProgress = createCampaignProgress();
let mission = createMissionState(0);
let weather = createWeatherState(mission);
let aircraft = createAircraftState({ ...mission.def.spawn, fuel: mission.def.startFuel, cargoKg: mission.cargoKg });
let uiMode = 'title';
let freezeSim = false;
let simTime = 0;
let lastFrameMs = performance.now();

function renderMissionCards() {
  missionListEl.innerHTML = '';
  MISSION_CATALOG.forEach((m, idx) => {
    const done = campaignProgress.completed.has(m.id);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `mission-card${idx === selectedMissionIndex ? ' selected' : ''}`;
    btn.innerHTML = `
      <div class="mission-code">${m.code} ${m.regionLabel} · ${m.timeLabel}${done ? ' ✓' : ''}</div>
      <div class="mission-name">${m.name}</div>
      <div class="mission-tags">${formatSortieTags(m)} · ${m.ringCount}G</div>
    `;
    btn.addEventListener('click', () => {
      selectedMissionIndex = idx;
      renderMissionCards();
    });
    missionListEl.appendChild(btn);
  });
}

function updateOverlays() {
  titleOverlay.classList.toggle('hidden', uiMode !== 'title');
  pauseOverlay.classList.toggle('hidden', uiMode !== 'paused');
  debriefOverlay.classList.toggle('hidden', uiMode !== 'debrief');
  pauseMissionName.textContent = `${mission.code} · ${mission.name}`;
  btnCamMode.textContent = `VIEW: ${renderer.camera.mode.toUpperCase()}`;
  const lightTxt = `TIME: ${weather.mode.toUpperCase()}`;
  const qualTxt = `FX: ${renderer.perf.mode.toUpperCase()}`;
  btnLightMode.textContent = lightTxt;
  btnLightPause.textContent = lightTxt;
  btnQualMode.textContent = qualTxt;
  btnQualPause.textContent = qualTxt;
}

function populateDebrief() {
  const landed = aircraft.status === 'landed' && mission.scoreBreakdown;
  debriefCard.classList.toggle('crashed', !landed);

  if (landed) {
    const b = mission.scoreBreakdown;
    const sys = aircraft.systems ?? { wings: 100, engine: 100, gear: 100 };
    debriefBadge.textContent = b.forced ? `EMERGENCY LANDING · ${mission.code}` : `SORTIE COMPLETE · ${mission.code}`;
    debriefTitle.textContent = b.forced ? 'FORCED FIELD LANDING' : `TOUCHDOWN · ${b.landingGrade}`;
    debriefSubtitle.textContent = b.forced
      ? `Off-runway stop at -${b.sinkRate.toFixed(1)} m/s · ${b.cargoKg} kg cargo delivered.`
      : `RWY 36 stop at -${b.sinkRate.toFixed(1)} m/s · ${b.cargoKg} kg cargo · W${Math.round(sys.wings)}/E${Math.round(sys.engine)}/G${Math.round(sys.gear)}`;
    debriefStats.innerHTML = `
      <div class="stat-cell"><div class="stat-label">FINAL SCORE</div><div class="stat-val ${b.forced ? 'warn' : 'good'}">${b.total.toLocaleString('en-US')}</div></div>
      <div class="stat-cell"><div class="stat-label">GATES / MULT</div><div class="stat-val">${b.ringsCleared}/${b.totalRings} · ×${b.scoreMult.toFixed(2)}</div></div>
      <div class="stat-cell"><div class="stat-label">CARGO BONUS</div><div class="stat-val good">+${b.cargoBonus}</div></div>
      <div class="stat-cell"><div class="stat-label">FUEL LEFT</div><div class="stat-val ${b.fuelLeft < 24 ? 'warn' : 'good'}">${b.fuelLeft}%</div></div>
      <div class="stat-cell"><div class="stat-label">SYSTEMS AVG</div><div class="stat-val ${b.hullLeft < 65 ? 'warn' : 'good'}">${b.hullLeft}%</div></div>
      <div class="stat-cell"><div class="stat-label">TOUCHDOWN</div><div class="stat-val good">-${b.sinkRate.toFixed(1)} m/s</div></div>
    `;
    btnFlyNext.textContent = `FLY ${MISSION_CATALOG[selectedMissionIndex].code}`;
  } else {
    debriefBadge.textContent = `SORTIE TERMINATED · ${mission.code}`;
    debriefTitle.textContent = 'AIRCRAFT LOST';
    debriefSubtitle.textContent = aircraft.crashReason || 'Terrain impact during sortie.';
    debriefStats.innerHTML = `
      <div class="stat-cell"><div class="stat-label">CAUSE</div><div class="stat-val bad">${aircraft.crashReason.split('·')[0].trim()}</div></div>
      <div class="stat-cell"><div class="stat-label">GATES</div><div class="stat-val">${mission.ringsCleared} / ${mission.totalRings}</div></div>
      <div class="stat-cell"><div class="stat-label">SCORE</div><div class="stat-val warn">${mission.score.toLocaleString('en-US')}</div></div>
      <div class="stat-cell"><div class="stat-label">CARGO</div><div class="stat-val">${mission.cargoKg} KG</div></div>
      <div class="stat-cell"><div class="stat-label">FUEL</div><div class="stat-val">${Math.round(aircraft.fuel)}%</div></div>
      <div class="stat-cell"><div class="stat-label">SINK</div><div class="stat-val bad">-${aircraft.touchdownSinkMps.toFixed(1)}</div></div>
    `;
    btnFlyNext.textContent = 'RETRY SORTIE';
  }

  debriefMissionTabs.innerHTML = '';
  MISSION_CATALOG.forEach((m, idx) => {
    const done = campaignProgress.completed.has(m.id);
    const tab = document.createElement('button');
    tab.type = 'button';
    tab.className = `mini-tab${idx === selectedMissionIndex ? ' active' : ''}${done ? ' done' : ''}`;
    tab.innerHTML = `
      <div class="mini-tab-top">${m.code} · ${m.timeLabel}${done ? ' ✓' : ''}</div>
      <div class="mini-tab-name">${m.shortName}</div>
      <div class="mini-tab-tags">${formatSortieTags(m)}</div>
    `;
    tab.addEventListener('click', () => {
      selectedMissionIndex = idx;
      populateDebrief();
    });
    debriefMissionTabs.appendChild(tab);
  });
}

function handleFlightEvent(kind, payload) {
  if (kind === 'ring') {
    audio.playRing(payload.streak);
    renderer.spawnParticles(payload.pos, 14, { color: [1.0, 0.84, 0.36], size: 2.2, spread: 14, life: 0.75 });
  } else if (kind === 'fuelRing') {
    audio.playFuelRing();
    renderer.spawnParticles(payload.pos, 16, { color: [0.30, 1.0, 0.62], size: 2.4, spread: 14, life: 0.85 });
  } else if (kind === 'actuator') {
    audio.playActuator();
  } else if (kind === 'touchdown') {
    audio.playTouchdown();
    renderer.spawnParticles(payload.pos, 12, { color: [0.94, 0.90, 0.86], size: 1.5, spread: 4.5, life: 1.2 });
    pushBanner(mission, `TOUCHDOWN · ${payload.grade}`, `SINK -${payload.sinkRate.toFixed(1)} M/S · HOLD [B] TO BRAKE`, '#3ef29e', 2.8);
  } else if (kind === 'scrape') {
    audio.playScrape();
    renderer.spawnParticles(payload.pos, 14, { color: payload.forced ? [0.68, 0.58, 0.44] : [1.0, 0.62, 0.24], size: 1.8, spread: 9, life: 0.9 });
    pushBanner(mission, payload.forced ? 'FORCED OFF-FIELD CONTACT' : 'HARD CONTACT · HULL DAMAGED', `INTEGRITY ${Math.round(aircraft.hull)}% · HOLD [B] TO STOP`, '#ff9c38', 2.6);
  } else if (kind === 'crash') {
    audio.playCrash();
    renderer.spawnCrashDebris(payload.pos, aircraft.vel);
    const colA = payload.water ? [0.85, 0.94, 1.0] : [1.0, 0.48, 0.16];
    const colB = payload.water ? [0.55, 0.76, 0.90] : [0.18, 0.16, 0.17];
    renderer.spawnParticles(payload.pos, 22, { color: colA, size: 3.2, spread: 15, life: 1.5 });
    renderer.spawnParticles(payload.pos, 18, { color: colB, size: 3.8, spread: 9, life: 2.2 });
  } else if (kind === 'lowFuelPrompt') {
    audio.playActuator();
  } else if (kind === 'landed') {
    audio.playRing(payload.offField ? 2 : 5);
  }
}

function handleFuelDecision(choice) {
  if (uiMode !== 'playing' || !mission.fuelDecision?.active) return;
  const res = resolveFuelDecision(mission.fuelDecision, choice, mission);
  if (res) {
    audio.playActuator();
    pushBanner(mission, res.label, res.detail, res.color, 3.2);
  }
}

function startSortie(idx = selectedMissionIndex) {
  selectedMissionIndex = idx;
  freezeSim = false;
  renderer.camera.locked = false;
  renderer.camera.fovOverride = null;
  renderer.clearEffects();
  mission = createMissionState(idx);
  const keepMode = weather.mode;
  weather = createWeatherState(mission);
  weather.mode = keepMode;
  updateWeather(weather, mission, null, 0, true);
  aircraft = createAircraftState({ ...mission.def.spawn, fuel: mission.def.startFuel, cargoKg: mission.cargoKg });
  renderer.snapCamera(aircraft);
  pushBanner(mission, `${mission.code} · ${mission.name.toUpperCase()}`, `${mission.cargoKg} KG CARGO · ${mission.subtitle}`, '#42e8ff', 3.0);
  uiMode = 'playing';
  updateOverlays();
  audio.ensureStarted();
}

function handleCycleLighting() {
  const mode = cycleLightingMode(weather);
  updateWeather(weather, mission, aircraft, 0, true);
  if (uiMode === 'playing') {
    pushBanner(mission, `LIGHTING · ${mode.toUpperCase()}`, `SKY STATE: ${describeLighting(weather)}`, '#ffbe44', 1.8);
  }
  updateOverlays();
}

function handleCycleQuality() {
  const mode = renderer.cycleQualityMode();
  if (uiMode === 'playing') {
    pushBanner(mission, `GRAPHICS · ${mode.toUpperCase()}`, `ADAPTIVE SCALE ${Math.round(renderer.perf.scale * 100)}%`, '#42e8ff', 1.8);
  }
  updateOverlays();
}

const input = createFlightInput(glCanvas, {
  onToggleCamera() {
    renderer.camera.mode = renderer.camera.mode === 'chase' ? 'cockpit' : 'chase';
    renderer.snapCamera(aircraft);
    updateOverlays();
  },
  onSetCamera(mode) {
    renderer.camera.mode = mode;
    renderer.snapCamera(aircraft);
    updateOverlays();
  },
  onCycleLighting: handleCycleLighting,
  onCycleQuality: handleCycleQuality,
  onFuelDecision: handleFuelDecision,
  onTogglePause() {
    if (uiMode === 'playing') { uiMode = 'paused'; updateOverlays(); }
    else if (uiMode === 'paused') { uiMode = 'playing'; updateOverlays(); }
  },
  onRestart() {
    if (uiMode !== 'title') startSortie(selectedMissionIndex);
  },
  onToggleMute() { audio.toggleMute(); },
  onUserInteract() { audio.ensureStarted(); },
});

btnLaunch.addEventListener('click', () => startSortie(selectedMissionIndex));
btnCamMode.addEventListener('click', () => {
  renderer.camera.mode = renderer.camera.mode === 'chase' ? 'cockpit' : 'chase';
  updateOverlays();
});
btnLightMode.addEventListener('click', handleCycleLighting);
btnLightPause.addEventListener('click', handleCycleLighting);
btnQualMode.addEventListener('click', handleCycleQuality);
btnQualPause.addEventListener('click', handleCycleQuality);
btnResume.addEventListener('click', () => { uiMode = 'playing'; updateOverlays(); });
btnRestartPause.addEventListener('click', () => startSortie(selectedMissionIndex));
btnMenuPause.addEventListener('click', () => { uiMode = 'title'; updateOverlays(); });
btnFlyNext.addEventListener('click', () => startSortie(selectedMissionIndex));
btnDebriefMenu.addEventListener('click', () => { uiMode = 'title'; updateOverlays(); });

renderMissionCards();

const params = new URLSearchParams(window.location.search);
const shotParam = params.get('shot');
if (shotParam) {
  applyShowcaseShot(shotParam, renderer, weather, campaignProgress, (state) => {
    aircraft = state.ac;
    mission = state.mission;
    uiMode = state.uiMode;
    freezeSim = state.freezeSim;
    if (uiMode === 'debrief') populateDebrief();
    updateOverlays();
  });
} else {
  aircraft = createAircraftState({
    pos: [120, 175, 480],
    heading: 348,
    pitch: 0,
    roll: -10,
    speed: 64,
    throttle: 0.72,
  });
  updateWeather(weather, mission, aircraft, 0, true);
  renderer.snapCamera(aircraft);
  updateOverlays();
}

function frame(nowMs) {
  const dt = Math.min(0.05, Math.max(0.001, (nowMs - lastFrameMs) / 1000));
  lastFrameMs = nowMs;

  if (!freezeSim) {
    simTime += dt;
    updateWeather(weather, mission, aircraft, dt, false);
    mission.liveWind = weather.windVec;
    mission.liveTurbulence = weather.turbulence;

    if (uiMode === 'title') {
      stepAircraftPhysics(aircraft, {
        pitch: Math.sin(simTime * 0.45) * 0.08,
        roll: -0.22 - aircraft.roll * 0.025,
        yaw: 0, throttleDelta: 0, toggleFlaps: false, toggleGear: false, brakes: false,
      }, mission, dt);
      aircraft.fuel = 88;
    } else if (uiMode === 'playing') {
      const ctrl = input.sample();
      stepAircraftPhysics(aircraft, ctrl, mission, dt, handleFlightEvent);
      updateMissionState(mission, aircraft, dt, handleFlightEvent);
      if (aircraft.status === 'landed' || aircraft.status === 'crashed') {
        if (aircraft.status === 'landed') {
          recordSortieCompletion(campaignProgress, mission.id, mission.score);
        }
        uiMode = 'debrief';
        populateDebrief();
        updateOverlays();
      }
    }
  } else {
    simTime = 4.2;
  }

  audio.update(aircraft, weather, dt, uiMode === 'playing' && !freezeSim);
  renderer.render(aircraft, mission, weather, simTime, freezeSim ? 0 : dt, freezeSim);
  hud.render(
    aircraft, mission, weather, renderer.perf,
    renderer.getViewProj(), renderer.getAircraftModelMat(),
    renderer.camera.mode, uiMode, input.isMouseYokeEnabled(), simTime,
  );
  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
