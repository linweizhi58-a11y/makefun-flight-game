// Dynamic weather, gusting wind shear, cloud-sea density, and Dusk-to-Night aviation lighting controller.
// Unifies every shader's sun direction, warm-orange key light, and cyan-cobalt shadow palette.

import { clamp, damp, lerp, norm3 } from './math.js';

export const LIGHTING_MODES = ['auto', 'golden', 'dusk', 'night'];

function lerpColor(a, b, t) {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
}

export function createWeatherState(mission) {
  return {
    mode: 'auto', // 'auto' | 'golden' | 'dusk' | 'night'
    nightFactor: mission?.startNight ?? 0.05,
    targetNight: mission?.startNight ?? 0.05,
    sunDir: norm3([-0.72, 0.19, -0.67]),
    sunColor: [1.36, 0.78, 0.40],
    skyZenith: [0.06, 0.14, 0.32],
    skyMid: [0.20, 0.32, 0.54],
    horizonWarm: [1.02, 0.58, 0.28],
    horizonCool: [0.24, 0.38, 0.60],
    ambientSky: [0.20, 0.34, 0.58],
    ambientGround: [0.24, 0.18, 0.22],
    fogWarm: [1.00, 0.58, 0.32],
    fogCool: [0.22, 0.35, 0.56],
    starIntensity: 0.0,
    beaconBoost: 1.0,
    landingLightOn: false,
    cloudSeaAlt: 112.0,
    cloudSeaDensity: 0.68,
    windVec: [...(mission?.wind ?? [1.5, 0, 0.8])],
    gustMps: 0,
    turbulence: 0,
  };
}

export function cycleLightingMode(weather) {
  const idx = LIGHTING_MODES.indexOf(weather.mode);
  weather.mode = LIGHTING_MODES[(idx + 1) % LIGHTING_MODES.length];
  return weather.mode;
}

export function setLightingPreset(weather, mode, immediate = false) {
  weather.mode = mode;
  updateWeather(weather, null, null, 0, immediate);
}

export function updateWeather(weather, mission, ac, dt, immediate = false) {
  const elapsed = mission?.elapsed ?? 0;
  if (weather.mode === 'golden') {
    weather.targetNight = 0.04;
  } else if (weather.mode === 'dusk') {
    weather.targetNight = 0.58;
  } else if (weather.mode === 'night') {
    weather.targetNight = 0.92;
  } else {
    // Progressive Golden-Hour -> Twilight Dusk -> Nightfall transition across the sortie
    const base = mission?.startNight ?? 0.05;
    const rate = mission?.nightRate ?? 0.0032;
    weather.targetNight = clamp(base + elapsed * rate, 0, 0.92);
  }

  weather.nightFactor = immediate
    ? weather.targetNight
    : damp(weather.nightFactor, weather.targetNight, 2.2, Math.max(dt, 0.001));

  const n = weather.nightFactor;
  // Sun descends smoothly from +11.5 deg golden hour through +2.0 deg deep dusk to -5.5 deg night afterglow
  const sunElevDeg = lerp(11.4, -5.2, n);
  const sunElevRad = (sunElevDeg * Math.PI) / 180;
  const sunAzRad = (314 * Math.PI) / 180;
  const cosE = Math.cos(sunElevRad);
  weather.sunDir = norm3([Math.sin(sunAzRad) * cosE, Math.sin(sunElevRad), -Math.cos(sunAzRad) * cosE]);

  const duskT = clamp(n / 0.58, 0, 1);
  const nightT = clamp((n - 0.52) / 0.44, 0, 1);

  // Unified cinema palette: Golden-Orange Key Light + Cyan-Cobalt Atmospheric Shadows
  const sunGolden = [1.42, 0.80, 0.40];
  const sunDusk = [1.18, 0.46, 0.22];
  const sunNight = [0.22, 0.30, 0.52]; // Cool moonlight rim when sun dips below horizon
  weather.sunColor = nightT > 0
    ? lerpColor(sunDusk, sunNight, nightT)
    : lerpColor(sunGolden, sunDusk, duskT);

  weather.skyZenith = nightT > 0
    ? lerpColor([0.04, 0.09, 0.24], [0.02, 0.04, 0.12], nightT)
    : lerpColor([0.06, 0.15, 0.34], [0.04, 0.09, 0.24], duskT);

  weather.skyMid = nightT > 0
    ? lerpColor([0.13, 0.22, 0.44], [0.04, 0.08, 0.20], nightT)
    : lerpColor([0.19, 0.33, 0.55], [0.13, 0.22, 0.44], duskT);

  weather.horizonWarm = nightT > 0
    ? lerpColor([0.96, 0.42, 0.20], [0.26, 0.16, 0.22], nightT)
    : lerpColor([1.05, 0.60, 0.28], [0.96, 0.42, 0.20], duskT);

  weather.horizonCool = nightT > 0
    ? lerpColor([0.16, 0.28, 0.48], [0.05, 0.10, 0.22], nightT)
    : lerpColor([0.24, 0.39, 0.60], [0.16, 0.28, 0.48], duskT);

  weather.ambientSky = nightT > 0
    ? lerpColor([0.16, 0.28, 0.50], [0.08, 0.14, 0.28], nightT)
    : lerpColor([0.22, 0.36, 0.60], [0.16, 0.28, 0.50], duskT);

  weather.ambientGround = nightT > 0
    ? lerpColor([0.16, 0.14, 0.22], [0.06, 0.08, 0.15], nightT)
    : lerpColor([0.25, 0.19, 0.23], [0.16, 0.14, 0.22], duskT);

  weather.fogWarm = weather.horizonWarm;
  weather.fogCool = weather.horizonCool;
  weather.starIntensity = clamp((n - 0.32) / 0.52, 0, 1);
  weather.beaconBoost = lerp(1.0, 1.85, clamp(n * 1.25, 0, 1));
  weather.landingLightOn = Boolean((ac && ac.gear > 0.5) || n > 0.38);

  // Subtle breathing alpine sea-of-clouds & dynamic multi-wave wind gusts
  weather.cloudSeaAlt = 114 + Math.sin(elapsed * 0.12) * 8;
  weather.cloudSeaDensity = clamp((mission?.cloudSea ?? 0.66) + Math.sin(elapsed * 0.18) * 0.08, 0.35, 0.92);

  const baseWind = mission?.wind ?? [1.5, 0, 0.8];
  const gustAmp = mission?.gustStrength ?? 1.0;
  const pz = ac ? ac.pos[2] * 0.003 : 0;
  const altFactor = ac ? clamp(ac.pos[1] / 260, 0.45, 1.45) : 1.0;
  const gWave = (Math.sin(elapsed * 0.85 + pz) * 0.65 + Math.cos(elapsed * 1.9 - pz * 1.4) * 0.35) * gustAmp * altFactor;
  const updraft = ac && ac.aglM < 130 ? Math.sin(elapsed * 1.4 + ac.pos[0] * 0.008) * gustAmp * 0.22 : 0;

  weather.gustMps = gWave;
  weather.windVec = [baseWind[0] + gWave, baseWind[1] + updraft, baseWind[2] + gWave * 0.35];
  weather.turbulence = clamp((Math.abs(gWave) / 9.5) * altFactor, 0, 1);
}

export function describeLighting(weather) {
  const label = weather.nightFactor < 0.28
    ? 'GOLDEN'
    : weather.nightFactor < 0.68
      ? 'DUSK'
      : 'NIGHT';
  return weather.mode === 'auto' ? `${label}` : `${weather.mode.toUpperCase()}`;
}
