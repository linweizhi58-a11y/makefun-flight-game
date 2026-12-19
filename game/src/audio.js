// Procedural multi-layered WebAudio flight synthesizer:
// RPM-coupled engine + exhaust growl, speed/gust airflow rush, ascending ring streak scale & crash debris.

import { clamp } from './math.js';

const STREAK_SCALE = [1.0, 1.122, 1.26, 1.498, 1.682, 2.0, 2.245, 2.52];

export function createFlightAudio() {
  let ctx = null;
  let master = null;
  let engineOsc1 = null;
  let engineOsc2 = null;
  let exhaustOsc = null;
  let engineGain = null;
  let exhaustGain = null;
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

    // Primary prop harmonic hum + low-end throttle exhaust growl
    engineGain = ctx.createGain();
    engineGain.gain.value = 0.12;
    const engineFilter = ctx.createBiquadFilter();
    engineFilter.type = 'lowpass';
    engineFilter.frequency.value = 340;
    engineGain.connect(engineFilter);
    engineFilter.connect(master);

    engineOsc1 = ctx.createOscillator();
    engineOsc1.type = 'sawtooth';
    engineOsc1.frequency.value = 66;
    engineOsc1.connect(engineGain);
    engineOsc1.start();

    engineOsc2 = ctx.createOscillator();
    engineOsc2.type = 'triangle';
    engineOsc2.frequency.value = 132;
    const subGain = ctx.createGain();
    subGain.gain.value = 0.55;
    engineOsc2.connect(subGain);
    subGain.connect(engineGain);
    engineOsc2.start();

    exhaustOsc = ctx.createOscillator();
    exhaustOsc.type = 'sawtooth';
    exhaustOsc.frequency.value = 33;
    exhaustGain = ctx.createGain();
    exhaustGain.gain.value = 0.04;
    const exhaustLp = ctx.createBiquadFilter();
    exhaustLp.type = 'lowpass';
    exhaustLp.frequency.value = 130;
    exhaustOsc.connect(exhaustGain);
    exhaustGain.connect(exhaustLp);
    exhaustLp.connect(master);
    exhaustOsc.start();

    // Speed & gust-reactive aerodynamic airflow noise
    const bufLen = ctx.sampleRate * 2;
    const noiseBuf = ctx.createBuffer(1, bufLen, ctx.sampleRate);
    const ch = noiseBuf.getChannelData(0);
    for (let i = 0; i < bufLen; i++) ch[i] = Math.random() * 2 - 1;

    const noiseSrc = ctx.createBufferSource();
    noiseSrc.buffer = noiseBuf;
    noiseSrc.loop = true;

    windFilter = ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 500;
    windFilter.Q.value = 0.85;

    windGain = ctx.createGain();
    windGain.gain.value = 0.04;

    noiseSrc.connect(windFilter);
    windFilter.connect(windGain);
    windGain.connect(master);
    noiseSrc.start();

    started = true;
  }

  function tone(freq, duration, type = 'sine', volume = 0.24, slideTo = null) {
    if (!started || muted || !ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (slideTo !== null) osc.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), now + duration);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(volume, now + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(g);
    g.connect(master);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  function update(ac, weather, dt, active) {
    if (!started || !ctx) return;
    const now = ctx.currentTime;
    if (!active || muted || ac.status !== 'flying') {
      engineGain.gain.setTargetAtTime(0.001, now, 0.12);
      exhaustGain.gain.setTargetAtTime(0.001, now, 0.12);
      windGain.gain.setTargetAtTime(0.001, now, 0.12);
      return;
    }

    const rpmNorm = clamp(ac.rpm / 2900, 0.08, 1.15);
    const baseFreq = 44 + rpmNorm * 90;
    engineOsc1.frequency.setTargetAtTime(baseFreq, now, 0.06);
    engineOsc2.frequency.setTargetAtTime(baseFreq * 2.02, now, 0.06);
    exhaustOsc.frequency.setTargetAtTime(baseFreq * 0.5, now, 0.08);
    engineGain.gain.setTargetAtTime(ac.fuel > 0 ? 0.07 + rpmNorm * 0.14 : 0.018, now, 0.08);
    exhaustGain.gain.setTargetAtTime(ac.fuel > 0 ? 0.03 + ac.throttle * 0.11 : 0.004, now, 0.08);

    const speedNorm = clamp(ac.airspeed / 92, 0, 1.25);
    const turb = weather?.turbulence ?? 0;
    windFilter.frequency.setTargetAtTime(260 + speedNorm * 940 + Math.abs(ac.gForce - 1) * 190 + turb * 260, now, 0.08);
    windGain.gain.setTargetAtTime(0.018 + speedNorm * 0.11 + turb * 0.06, now, 0.08);

    stallCooldown = Math.max(0, stallCooldown - dt);
    if ((ac.stalling || ac.pullUp) && stallCooldown <= 0) {
      tone(ac.pullUp ? 980 : 760, 0.13, 'square', 0.13);
      stallCooldown = ac.pullUp ? 0.27 : 0.44;
    }
  }

  function playRing(streak = 1) {
    const ratio = STREAK_SCALE[Math.min(Math.max(0, streak - 1), STREAK_SCALE.length - 1)];
    const root = 440 * ratio;
    tone(root, 0.20, 'triangle', 0.24);
    setTimeout(() => tone(root * 1.25, 0.26, 'sine', 0.22), 68);
    if (streak >= 3) setTimeout(() => tone(root * 1.5, 0.24, 'sine', 0.16), 130);
  }

  function playFuelRing() {
    tone(440, 0.18, 'sine', 0.24, 880);
    setTimeout(() => tone(660, 0.28, 'triangle', 0.24, 1320), 85);
  }

  function playActuator() {
    tone(210, 0.11, 'sawtooth', 0.13, 145);
  }

  function playTouchdown() {
    tone(195, 0.13, 'triangle', 0.22, 82);
    setTimeout(() => tone(310, 0.08, 'sine', 0.09, 180), 40);
  }

  function playScrape() {
    tone(145, 0.26, 'sawtooth', 0.28, 56);
  }

  function playCrash() {
    tone(130, 0.72, 'sawtooth', 0.44, 30);
    tone(86, 0.62, 'square', 0.26, 24);
    setTimeout(() => tone(240, 0.22, 'sawtooth', 0.18, 64), 95);
  }

  function toggleMute() {
    muted = !muted;
    if (master && ctx) master.gain.setTargetAtTime(muted ? 0 : 0.34, ctx.currentTime, 0.04);
    return muted;
  }

  return {
    ensureStarted, update, playRing, playFuelRing, playActuator,
    playTouchdown, playScrape, playCrash, toggleMute, isMuted: () => muted,
  };
}
