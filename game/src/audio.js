// Procedural WebAudio flight soundscape: RPM engine hum, airflow rush, ring chimes, stall horn & touchdown.

import { clamp } from './math.js';

export function createFlightAudio() {
  let ctx = null;
  let master = null;
  let engineOsc1 = null;
  let engineOsc2 = null;
  let engineGain = null;
  let windGain = null;
  let windFilter = null;
  let muted = false;
  let started = false;
  let stallCooldown = 0;

  function ensureStarted() {
    if (started) {
      if (ctx && ctx.state === 'suspended') ctx.resume();
      return;
    }
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    ctx = new AudioCtx();

    master = ctx.createGain();
    master.gain.value = muted ? 0 : 0.34;
    master.connect(ctx.destination);

    // Twin-harmonic propeller & engine hum
    engineGain = ctx.createGain();
    engineGain.gain.value = 0.14;
    const engineFilter = ctx.createBiquadFilter();
    engineFilter.type = 'lowpass';
    engineFilter.frequency.value = 310;
    engineGain.connect(engineFilter);
    engineFilter.connect(master);

    engineOsc1 = ctx.createOscillator();
    engineOsc1.type = 'sawtooth';
    engineOsc1.frequency.value = 68;
    engineOsc1.connect(engineGain);
    engineOsc1.start();

    engineOsc2 = ctx.createOscillator();
    engineOsc2.type = 'triangle';
    engineOsc2.frequency.value = 136;
    const subGain = ctx.createGain();
    subGain.gain.value = 0.55;
    engineOsc2.connect(subGain);
    subGain.connect(engineGain);
    engineOsc2.start();

    // Filtered white-noise airflow rush
    const bufLen = ctx.sampleRate * 2;
    const noiseBuf = ctx.createBuffer(1, bufLen, ctx.sampleRate);
    const ch = noiseBuf.getChannelData(0);
    for (let i = 0; i < bufLen; i++) ch[i] = Math.random() * 2 - 1;

    const noiseSrc = ctx.createBufferSource();
    noiseSrc.buffer = noiseBuf;
    noiseSrc.loop = true;

    windFilter = ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 520;
    windFilter.Q.value = 0.9;

    windGain = ctx.createGain();
    windGain.gain.value = 0.04;

    noiseSrc.connect(windFilter);
    windFilter.connect(windGain);
    windGain.connect(master);
    noiseSrc.start();

    started = true;
  }

  function tone(freq, duration, type = 'sine', volume = 0.25, slideTo = null) {
    if (!started || muted || !ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (slideTo !== null) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), now + duration);
    }
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(volume, now + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(g);
    g.connect(master);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  function update(ac, dt, active) {
    if (!started || !ctx) return;
    const now = ctx.currentTime;
    if (!active || muted || ac.status !== 'flying') {
      engineGain.gain.setTargetAtTime(0.001, now, 0.12);
      windGain.gain.setTargetAtTime(0.001, now, 0.12);
      return;
    }

    const rpmNorm = clamp(ac.rpm / 2900, 0.08, 1.15);
    const baseFreq = 46 + rpmNorm * 88;
    engineOsc1.frequency.setTargetAtTime(baseFreq, now, 0.06);
    engineOsc2.frequency.setTargetAtTime(baseFreq * 2.02, now, 0.06);
    engineGain.gain.setTargetAtTime(ac.fuel > 0 ? 0.08 + rpmNorm * 0.14 : 0.02, now, 0.08);

    const speedNorm = clamp(ac.airspeed / 95, 0, 1.2);
    windFilter.frequency.setTargetAtTime(280 + speedNorm * 920 + Math.abs(ac.gForce - 1) * 180, now, 0.08);
    windGain.gain.setTargetAtTime(0.02 + speedNorm * 0.11, now, 0.08);

    stallCooldown = Math.max(0, stallCooldown - dt);
    if ((ac.stalling || ac.pullUp) && stallCooldown <= 0) {
      tone(ac.pullUp ? 980 : 760, 0.14, 'square', 0.14);
      stallCooldown = ac.pullUp ? 0.28 : 0.45;
    }
  }

  function playRing(streak = 1) {
    const root = 523.25 * Math.pow(1.06, Math.min(streak - 1, 8));
    tone(root, 0.22, 'triangle', 0.26);
    setTimeout(() => tone(root * 1.25, 0.28, 'sine', 0.24), 75);
  }

  function playFuelRing() {
    tone(440, 0.18, 'sine', 0.24, 880);
    setTimeout(() => tone(660, 0.28, 'triangle', 0.24, 1320), 90);
  }

  function playActuator() {
    tone(210, 0.12, 'sawtooth', 0.14, 145);
  }

  function playTouchdown() {
    tone(190, 0.14, 'triangle', 0.22, 85);
  }

  function playScrape() {
    tone(140, 0.26, 'sawtooth', 0.30, 58);
  }

  function playCrash() {
    tone(120, 0.65, 'sawtooth', 0.42, 34);
    tone(82, 0.55, 'square', 0.24, 28);
  }

  function toggleMute() {
    muted = !muted;
    if (master && ctx) {
      master.gain.setTargetAtTime(muted ? 0 : 0.34, ctx.currentTime, 0.04);
    }
    return muted;
  }

  return {
    ensureStarted,
    update,
    playRing,
    playFuelRing,
    playActuator,
    playTouchdown,
    playScrape,
    playCrash,
    toggleMute,
    isMuted: () => muted,
  };
}
