// Cloudridge Run — main simulation loop, sortie orchestration, and UI bindings.

import { createFlightAudio } from './audio.js';
import { createAircraftState, stepAircraftPhysics } from './flightModel.js';
import { createHudRenderer } from './hud.js';
import { createFlightInput } from './input.js';
import { MISSION_CATALOG, createMissionState, pushBanner, updateMissionState } from './missions.js';
import { createRenderer } from './renderer.js';
import { applyShowcaseShot } from './shots.js';

const glCanvas = document.getElementById('gl-canvas');
const hudCanvas = document.getElementById('hud-canvas');

const titleOverlay = document.getElementById('title-overlay');
const pauseOverlay = document.getElementById('pause-overlay');
const debriefOverlay = document.getElementById('debrief-overlay');
const missionListEl = document.getElementById('mission-list');
const btnLaunch = document.getElementById('btn-launch');
const btnCamMode = document.getElementById('btn-cam-mode');
const btnResume = document.getElementById('btn-resume');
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
let mission = createMissionState(0);
let aircraft = createAircraftState({ ...mission.def.spawn, fuel: mission.def.startFuel });
let uiMode = 'title'; // 'title' | 'playing' | 'paused' | 'debrief'
let freezeSim = false;
let simTime = 0;
let lastFrameMs = performance.now();

function renderMissionCards() {
  missionListEl.innerHTML = '';
  MISSION_CATALOG.forEach((m, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `mission-card${idx === selectedMissionIndex ? ' selected' : ''}`;
    btn.innerHTML = `
      <div class="mission-code">${m.code} · ${m.difficulty}</div>
      <div class="mission-name">${m.name}</div>
      <div class="mission-brief">${m.brief}</div>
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
}

function populateDebrief() {
  const landed = aircraft.status === 'landed' && mission.scoreBreakdown;
  debriefCard.classList.toggle('crashed', !landed);

  if (landed) {
    const b = mission.scoreBreakdown;
    debriefBadge.textContent = `SORTIE COMPLETE · ${mission.code}`;
    debriefTitle.textContent = `TOUCHDOWN · ${b.landingGrade}`;
    debriefSubtitle.textContent = `Stopped safely on Coastal Strip RWY 36 at -${b.sinkRate.toFixed(1)} m/s sink rate.`;
    debriefStats.innerHTML = `
      <div class="stat-cell"><div class="stat-label">FINAL SCORE</div><div class="stat-val good">${b.total.toLocaleString('en-US')}</div></div>
      <div class="stat-cell"><div class="stat-label">GATES CLEARED</div><div class="stat-val">${b.ringsCleared} / ${b.totalRings}</div></div>
      <div class="stat-cell"><div class="stat-label">FUEL REMAINING</div><div class="stat-val ${b.fuelLeft < 20 ? 'warn' : 'good'}">${b.fuelLeft}%</div></div>
      <div class="stat-cell"><div class="stat-label">HULL INTEGRITY</div><div class="stat-val ${b.hullLeft < 60 ? 'warn' : 'good'}">${b.hullLeft}%</div></div>
      <div class="stat-cell"><div class="stat-label">SINK RATE</div><div class="stat-val good">-${b.sinkRate.toFixed(1)} m/s</div></div>
      <div class="stat-cell"><div class="stat-label">LANDING BONUS</div><div class="stat-val good">+${b.gradeBonus}</div></div>
    `;
    btnFlyNext.textContent = 'FLY SELECTED SORTIE';
  } else {
    debriefBadge.textContent = `SORTIE TERMINATED · ${mission.code}`;
    debriefTitle.textContent = 'AIRCRAFT LOST';
    debriefSubtitle.textContent = aircraft.crashReason || 'Terrain impact during sortie.';
    debriefStats.innerHTML = `
      <div class="stat-cell"><div class="stat-label">CAUSE</div><div class="stat-val bad">${aircraft.crashReason.split('·')[0].trim()}</div></div>
      <div class="stat-cell"><div class="stat-label">GATES CLEARED</div><div class="stat-val">${mission.ringsCleared} / ${mission.totalRings}</div></div>
      <div class="stat-cell"><div class="stat-label">SCORE EARNED</div><div class="stat-val warn">${mission.score.toLocaleString('en-US')}</div></div>
      <div class="stat-cell"><div class="stat-label">FUEL AT IMPACT</div><div class="stat-val">${Math.round(aircraft.fuel)}%</div></div>
    `;
    btnFlyNext.textContent = 'RETRY SORTIE';
  }

  debriefMissionTabs.innerHTML = '';
  MISSION_CATALOG.forEach((m, idx) => {
    const tab = document.createElement('button');
    tab.type = 'button';
    tab.className = `mini-tab${idx === selectedMissionIndex ? ' active' : ''}`;
    tab.textContent = `0${idx + 1} ${m.name.split(' ')[0].toUpperCase()}`;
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
    renderer.spawnParticles(payload.pos, 14, { color: [1.0, 0.84, 0.36], size: 2.2, spread: 14, life: 0.75, emissive: 0.92 });
  } else if (kind === 'fuelRing') {
    audio.playFuelRing();
    renderer.spawnParticles(payload.pos, 16, { color: [0.30, 1.0, 0.62], size: 2.4, spread: 14, life: 0.85, emissive: 0.92 });
  } else if (kind === 'actuator') {
    audio.playActuator();
  } else if (kind === 'touchdown') {
    audio.playTouchdown();
    renderer.spawnParticles(payload.pos, 12, { color: [0.92, 0.90, 0.88], size: 1.9, spread: 5.5, life: 1.1, emissive: 0.22 });
    pushBanner(mission, `TOUCHDOWN · ${payload.grade}`, `SINK -${payload.sinkRate.toFixed(1)} M/S · HOLD [B] TO BRAKE`, '#3ef29e', 2.8);
  } else if (kind === 'scrape') {
    audio.playScrape();
    renderer.spawnParticles(payload.pos, 14, { color: [1.0, 0.62, 0.24], size: 1.8, spread: 9, life: 0.8, emissive: 0.85 });
    pushBanner(mission, 'HARD CONTACT · HULL DAMAGED', `INTEGRITY ${Math.round(aircraft.hull)}%`, '#ff6852', 2.4);
  } else if (kind === 'crash') {
    audio.playCrash();
    renderer.spawnParticles(payload.pos, 26, { color: [1.0, 0.44, 0.16], size: 3.4, spread: 16, life: 1.6, emissive: 0.95 });
    renderer.spawnParticles(payload.pos, 18, { color: [0.22, 0.20, 0.20], size: 4.0, spread: 10, life: 2.0, emissive: 0.1 });
  } else if (kind === 'landed') {
    audio.playRing(4);
  }
}

function startSortie(idx = selectedMissionIndex) {
  selectedMissionIndex = idx;
  freezeSim = false;
  renderer.camera.locked = false;
  mission = createMissionState(idx);
  aircraft = createAircraftState({ ...mission.def.spawn, fuel: mission.def.startFuel });
  renderer.snapCamera(aircraft);
  pushBanner(mission, `${mission.code} · ${mission.name.toUpperCase()}`, mission.subtitle, '#42e8ff', 3.0);
  uiMode = 'playing';
  updateOverlays();
  audio.ensureStarted();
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
  onTogglePause() {
    if (uiMode === 'playing') {
      uiMode = 'paused';
      updateOverlays();
    } else if (uiMode === 'paused') {
      uiMode = 'playing';
      updateOverlays();
    }
  },
  onRestart() {
    if (uiMode === 'playing' || uiMode === 'paused' || uiMode === 'debrief') {
      startSortie(selectedMissionIndex);
    }
  },
  onToggleMute() {
    audio.toggleMute();
  },
  onUserInteract() {
    audio.ensureStarted();
  },
});

btnLaunch.addEventListener('click', () => startSortie(selectedMissionIndex));
btnCamMode.addEventListener('click', () => {
  renderer.camera.mode = renderer.camera.mode === 'chase' ? 'cockpit' : 'chase';
  updateOverlays();
});
btnResume.addEventListener('click', () => {
  uiMode = 'playing';
  updateOverlays();
});
btnRestartPause.addEventListener('click', () => startSortie(selectedMissionIndex));
btnMenuPause.addEventListener('click', () => {
  uiMode = 'title';
  updateOverlays();
});
btnFlyNext.addEventListener('click', () => startSortie(selectedMissionIndex));
btnDebriefMenu.addEventListener('click', () => {
  uiMode = 'title';
  updateOverlays();
});

renderMissionCards();

// Check optional deterministic live showcase query parameter (`?shot=cover|cockpit|approach|sortie`)
const params = new URLSearchParams(window.location.search);
const shotParam = params.get('shot');
if (shotParam) {
  applyShowcaseShot(shotParam, renderer, (state) => {
    aircraft = state.ac;
    mission = state.mission;
    uiMode = state.uiMode;
    freezeSim = state.freezeSim;
    if (uiMode === 'debrief') populateDebrief();
    updateOverlays();
  });
} else {
  // Title screen scenic autopilot flyby over Cloudridge Bay
  aircraft = createAircraftState({
    pos: [120, 175, 480],
    heading: 348,
    pitch: 0,
    roll: -10,
    speed: 64,
    throttle: 0.72,
  });
  renderer.snapCamera(aircraft);
  updateOverlays();
}

function frame(nowMs) {
  const dt = Math.min(0.05, Math.max(0.001, (nowMs - lastFrameMs) / 1000));
  lastFrameMs = nowMs;

  if (!freezeSim) {
    simTime += dt;
    if (uiMode === 'title') {
      // Gentle scenic patrol circle behind the title card
      const autopilot = {
        pitch: Math.sin(simTime * 0.45) * 0.08,
        roll: -0.22 - aircraft.roll * 0.025,
        yaw: 0,
        throttleDelta: 0,
        toggleFlaps: false,
        toggleGear: false,
        brakes: false,
      };
      stepAircraftPhysics(aircraft, autopilot, mission, dt);
      aircraft.fuel = 88;
    } else if (uiMode === 'playing') {
      const ctrl = input.sample();
      stepAircraftPhysics(aircraft, ctrl, mission, dt, handleFlightEvent);
      updateMissionState(mission, aircraft, dt, handleFlightEvent);

      if (aircraft.status === 'landed' || aircraft.status === 'crashed') {
        uiMode = 'debrief';
        populateDebrief();
        updateOverlays();
      }
    }
  } else {
    simTime = 4.2;
  }

  audio.update(aircraft, dt, uiMode === 'playing' && !freezeSim);
  renderer.render(aircraft, mission, simTime, freezeSim ? 0 : dt);
  hud.render(aircraft, mission, renderer.getViewProj(), renderer.camera.mode, uiMode, input.isMouseYokeEnabled());

  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
