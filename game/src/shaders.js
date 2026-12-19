// GLSL shaders and startup 256x256 seamless mipmapped 4-channel procedural noise baker.
// Hardware trilinear texture lookups replace expensive per-pixel FBM loops for 60fps performance
// while delivering hydraulic-erosion terrain detail, billowing cloud-sea, and unified sunset/night lighting.

import { clamp, lerp } from './math.js';

function hashPeriodic(ix, iy, period) {
  const x = ((ix % period) + period) % period;
  const y = ((iy % period) + period) % period;
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function periodicNoise(u, v, period) {
  const x = u * period;
  const y = v * period;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hashPeriodic(ix, iy, period);
  const b = hashPeriodic(ix + 1, iy, period);
  const c = hashPeriodic(ix, iy + 1, period);
  const d = hashPeriodic(ix + 1, iy + 1, period);
  return lerp(lerp(a, b, ux), lerp(c, d, ux), uy);
}

// Bakes a tileable 256x256 RGBA texture once at startup (~4 ms):
// R = smooth 4-octave FBM, G = sharp ridged erosion gullies, B = fine grain, A = warped cloud density
export function createNoiseTexture(gl, size = 256) {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const fbm = periodicNoise(u, v, 4) * 0.52
        + periodicNoise(u, v, 8) * 0.26
        + periodicNoise(u, v, 16) * 0.14
        + periodicNoise(u, v, 32) * 0.08;

      const r1 = 1 - Math.abs(periodicNoise(u + 0.13, v + 0.29, 6) * 2 - 1);
      const r2 = 1 - Math.abs(periodicNoise(u + 0.41, v + 0.07, 14) * 2 - 1);
      const r3 = 1 - Math.abs(periodicNoise(u + 0.71, v + 0.53, 28) * 2 - 1);
      const ridged = r1 * r1 * 0.55 + r2 * r2 * 0.30 + r3 * r3 * 0.15;

      const grain = periodicNoise(u, v, 24) * 0.55 + periodicNoise(u, v, 64) * 0.45;
      const warp = fbm * 0.12;
      const cloud = periodicNoise(u + warp, v - warp, 5) * 0.50
        + periodicNoise(u - warp, v + warp, 10) * 0.30
        + periodicNoise(u, v, 20) * 0.20;

      const idx = (y * size + x) * 4;
      data[idx] = clamp(Math.round(fbm * 255), 0, 255);
      data[idx + 1] = clamp(Math.round(ridged * 255), 0, 255);
      data[idx + 2] = clamp(Math.round(grain * 255), 0, 255);
      data[idx + 3] = clamp(Math.round(cloud * 255), 0, 255);
    }
  }

  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.generateMipmap(gl.TEXTURE_2D);
  return tex;
}

export const SKY_VS = `
attribute vec2 aPos;
varying vec2 vUv;
void main() {
  vUv = aPos;
  gl_Position = vec4(aPos, 0.9999, 1.0);
}`;

export const SKY_FS = `
precision highp float;
varying vec2 vUv;
uniform vec3 uCamRight;
uniform vec3 uCamUp;
uniform vec3 uCamForward;
uniform float uTanHalfFov;
uniform float uAspect;
uniform vec3 uSunDir;
uniform vec3 uSunCol;
uniform vec3 uZenith;
uniform vec3 uSkyMid;
uniform vec3 uHorWarm;
uniform vec3 uHorCool;
uniform float uStarAmt;
uniform float uTime;
uniform sampler2D uNoise;

float starHash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

void main() {
  vec3 dir = normalize(
    uCamForward
    + uCamRight * (vUv.x * uAspect * uTanHalfFov)
    + uCamUp * (vUv.y * uTanHalfFov)
  );

  float h = clamp(dir.y, -0.25, 1.0);
  float sunAzDot = max(dot(normalize(vec3(dir.x, 0.0, dir.z)), normalize(vec3(uSunDir.x, 0.0, uSunDir.z))), 0.0);
  float sunDot = max(dot(dir, uSunDir), 0.0);

  vec3 horizon = mix(uHorCool, uHorWarm, pow(sunAzDot, 1.4) * 0.88 + 0.12);
  vec3 col;
  if (h >= 0.0) {
    col = mix(horizon, mix(uHorWarm * 0.72, uSkyMid, 0.45), smoothstep(0.0, 0.13, h));
    col = mix(col, uSkyMid, smoothstep(0.08, 0.34, h));
    col = mix(col, uZenith, smoothstep(0.24, 0.84, h));
  } else {
    col = mix(horizon * 0.86, uZenith * 0.85, smoothstep(0.0, -0.22, h));
  }

  // Emergent twilight & night starfield near zenith
  if (uStarAmt > 0.01 && dir.y > 0.05) {
    vec2 sGrid = floor((dir.xz / (dir.y + 0.35)) * 155.0);
    float sh = starHash(sGrid);
    if (sh > 0.992) {
      float twinkle = 0.65 + 0.35 * sin(uTime * 2.8 + sh * 400.0);
      col += vec3(0.86, 0.92, 1.0) * smoothstep(0.992, 0.9995, sh) * uStarAmt * smoothstep(0.06, 0.36, dir.y) * twinkle * 1.4;
    }
  }

  // Solar aureole & blazing disc (fades naturally as sun dips below horizon at night)
  float sunVis = smoothstep(-0.08, 0.04, uSunDir.y);
  col += uHorWarm * pow(sunDot, 4.2) * 0.46 * (0.35 + 0.65 * sunVis);
  col += uSunCol * pow(sunDot, 28.0) * 0.76 * sunVis;
  col += vec3(1.15, 1.02, 0.82) * pow(sunDot, 240.0) * 1.25 * sunVis;
  float disc = smoothstep(0.9987, 0.99945, sunDot) * smoothstep(-0.01, 0.02, uSunDir.y);
  col = mix(col, vec3(1.55, 1.38, 1.08), disc);

  // High-altitude painted stratocumulus & cirrus cloud deck via fast mipmapped noise
  if (dir.y > 0.012) {
    vec2 p1 = dir.xz / (dir.y + 0.14) * 0.22 + vec2(uTime * 0.0008, -uTime * 0.0004);
    vec4 nA = texture2D(uNoise, p1);
    vec4 nB = texture2D(uNoise, p1 * 2.3 + vec2(nA.r * 0.18, -nA.a * 0.14));
    float cVal = nA.a * 0.62 + nB.a * 0.38;
    float density = smoothstep(0.47, 0.77, cVal) * smoothstep(0.012, 0.14, dir.y) * (1.0 - smoothstep(0.56, 0.94, dir.y));

    vec2 sunStep = normalize(uSunDir.xz) * 0.028;
    float cSun = texture2D(uNoise, p1 + sunStep).a * 0.62 + texture2D(uNoise, (p1 + sunStep) * 2.3).a * 0.38;
    float litF = clamp(0.46 + (cVal - cSun) * 3.8 + pow(sunDot, 2.5) * 0.55, 0.0, 1.0);

    vec3 cShadow = mix(uHorCool * 0.58, uHorWarm * 0.52, pow(sunAzDot, 1.8));
    vec3 cBright = mix(uHorWarm * 0.95, uSunCol * 1.08 + vec3(0.18, 0.14, 0.10), pow(sunDot, 2.2));
    vec3 cCol = mix(cShadow, cBright, litF);
    cCol += uSunCol * pow(sunDot, 6.0) * (1.0 - density * 0.5) * 0.55 * sunVis;
    col = mix(col, cCol, density * 0.78);

    // Upper wispy cirrus streaks
    vec2 p2 = vec2(p1.x * 1.8, p1.y * 0.45) + vec2(-0.17, 0.31);
    float cir = smoothstep(0.56, 0.80, texture2D(uNoise, p2).r) * smoothstep(0.06, 0.28, dir.y);
    col = mix(col, mix(uHorCool * 0.9, uHorWarm * 1.15, sunAzDot), cir * 0.28);
  }

  float hBand = exp(-abs(dir.y) * 13.5);
  col += uHorWarm * hBand * (0.14 + 0.28 * pow(sunAzDot, 2.0));

  gl_FragColor = vec4(col, 1.0);
}`;

export const TERRAIN_VS = `
attribute vec3 aPos;
attribute vec3 aNormal;
uniform mat4 uViewProj;
varying vec3 vWorldPos;
varying vec3 vNormal;
void main() {
  vWorldPos = aPos;
  vNormal = aNormal;
  gl_Position = uViewProj * vec4(aPos, 1.0);
}`;

export const TERRAIN_FS = `
precision highp float;
varying vec3 vWorldPos;
varying vec3 vNormal;
uniform vec3 uCamPos;
uniform vec3 uSunDir;
uniform vec3 uSunCol;
uniform vec3 uAmbSky;
uniform vec3 uAmbGround;
uniform vec3 uFogWarm;
uniform vec3 uFogCool;
uniform float uCloudSeaAlt;
uniform float uCloudSeaDensity;
uniform float uTime;
uniform sampler2D uNoise;

void main() {
  vec3 baseN = normalize(vNormal);
  vec3 V = normalize(uCamPos - vWorldPos);
  vec3 L = normalize(uSunDir);
  float dist = length(uCamPos - vWorldPos);

  // Fast trilinear multi-scale noise & hydraulic-erosion lookups
  vec2 wp = vWorldPos.xz;
  vec4 nMacro = texture2D(uNoise, wp * 0.00055);
  vec4 nMed = texture2D(uNoise, wp * 0.0032 + vec2(nMacro.r * 0.16, -nMacro.g * 0.14));
  vec4 nFine = texture2D(uNoise, wp * 0.019);

  // Per-pixel bump normal from ridged erosion & rock grain channels
  float eps = 0.0032 * 3.0;
  float h0 = nMed.g * 0.62 + nFine.b * 0.38;
  float hx = texture2D(uNoise, wp * 0.0032 + vec2(nMacro.r * 0.16 + eps, -nMacro.g * 0.14)).g * 0.62 + nFine.b * 0.38;
  float hz = texture2D(uNoise, wp * 0.0032 + vec2(nMacro.r * 0.16, -nMacro.g * 0.14 + eps)).g * 0.62 + nFine.b * 0.38;
  float slopeRaw = 1.0 - clamp(baseN.y, 0.0, 1.0);
  float bumpAmp = mix(0.32, 0.95, smoothstep(0.06, 0.42, slopeRaw)) * (1.0 - smoothstep(1600.0, 3400.0, dist));
  vec3 N = normalize(baseN + vec3((h0 - hx) * bumpAmp * 3.8, 0.0, (h0 - hz) * bumpAmp * 3.8));
  float slope = 1.0 - clamp(N.y, 0.0, 1.0);

  // Geological rock strata + hydraulic erosion gully synthesis
  float h = vWorldPos.y;
  float strata = sin(h * 0.14 + nMacro.r * 6.5 + nMed.r * 2.4) * 0.5 + 0.5;
  float gully = nMed.g; // 1 = sharp ridge, 0 = carved erosion channel

  float snowLine = 212.0 + (nMacro.r - 0.5) * 75.0 - (1.0 - gully) * 38.0; // snow lingers deeper in gullies!
  float treeLine = 158.0 + (nMacro.r - 0.5) * 42.0;

  // Dappled alpine meadow, heather & dark-spruce canopy floor (rich organic ground without plastic cones)
  vec3 meadowWarm = vec3(0.31, 0.39, 0.19);
  vec3 spruceDeep = vec3(0.08, 0.19, 0.14);
  vec3 vegCol = mix(meadowWarm, spruceDeep, smoothstep(0.34, 0.72, nMed.r * 0.65 + nFine.b * 0.35));
  vec3 heather = mix(vec3(0.35, 0.32, 0.23), vec3(0.45, 0.37, 0.28), nMed.b);
  vec3 albedo = mix(vegCol, heather, smoothstep(treeLine - 35.0, treeLine + 50.0, h));

  // Shoreline golden sand & wet pebbles
  vec3 sandCol = mix(vec3(0.72, 0.60, 0.43), vec3(0.48, 0.40, 0.31), nFine.b);
  albedo = mix(sandCol, albedo, smoothstep(1.2, 9.5, h + (nMed.r - 0.5) * 3.0));
  float wetEdge = 1.0 - smoothstep(-0.5, 2.8, h);
  albedo *= mix(1.0, 0.66, wetEdge);

  // Eroded granite & stratified sandstone cliffs
  vec3 rockSun = vec3(0.50, 0.38, 0.30);
  vec3 rockSlate = vec3(0.18, 0.21, 0.27);
  vec3 rockCol = mix(rockSlate, rockSun, clamp(gully * 0.72 + strata * 0.38 - 0.10, 0.0, 1.0));
  rockCol *= 0.85 + 0.30 * nFine.b;
  float rockMask = smoothstep(0.15, 0.39, slope + (0.5 - gully) * 0.16);
  albedo = mix(albedo, rockCol, rockMask * 0.93);

  // Natural wind-swept alpine snowfields & gully snow pockets
  float snowMask = smoothstep(snowLine, snowLine + 78.0, h) * (1.0 - smoothstep(0.35, 0.60, slope));
  vec3 snowCol = mix(vec3(0.80, 0.86, 0.96), vec3(1.00, 0.95, 0.91), nFine.b * 0.5 + 0.5);
  albedo = mix(albedo, snowCol, snowMask * 0.95);

  // Clean mowed airfield apron around RWY 36
  float rwyDist = length(max(vec2(abs(vWorldPos.x) - 54.0, abs(vWorldPos.z - 930.0) - 330.0), 0.0));
  float apronMask = 1.0 - smoothstep(12.0, 72.0, rwyDist);
  albedo = mix(albedo, vec3(0.20, 0.33, 0.17) * (0.90 + 0.20 * nFine.b), apronMask * 0.86);

  // Unified Golden-Orange Directional Key + Cyan-Cobalt Atmospheric Shadow Fill
  float NdotL = max(dot(N, L), 0.0);
  float sunVis = smoothstep(-0.12, 0.05, L.y);
  float gullyAO = mix(0.68, 1.06, gully);
  float heightAO = (smoothstep(-5.0, 175.0, h) * 0.28 + 0.72) * gullyAO;
  vec3 ambient = mix(uAmbGround, uAmbSky, N.y * 0.5 + 0.5) * heightAO;

  vec3 H = normalize(L + V);
  float spec = pow(max(dot(N, H), 0.0), mix(22.0, 56.0, snowMask)) * (snowMask * 0.38 + wetEdge * 0.40 + rockMask * 0.08) * sunVis;

  float sunAlign = max(dot(normalize(vec3(-V.x, 0.0, -V.z)), normalize(vec3(L.x, 0.0, L.z))), 0.0);
  float rim = pow(1.0 - max(dot(N, V), 0.0), 3.0) * pow(sunAlign, 2.0) * 0.36 * sunVis;

  vec3 lit = albedo * (ambient + uSunCol * (NdotL * 1.28 * (0.25 + 0.75 * sunVis))) + uSunCol * (spec + rim);

  // Billowing Alpine Sea-of-Clouds blanketing lower valleys (keeps coastal airfield & immediate foreground clear!)
  vec2 seaUv = wp * 0.00048 + vec2(uTime * 0.0012, -uTime * 0.0007);
  float seaN = texture2D(uNoise, seaUv).a * 0.65 + texture2D(uNoise, seaUv * 2.4).r * 0.35;
  float rwyKeepClear = smoothstep(320.0, 760.0, length(wp - vec2(0.0, 930.0)));
  float seaTop = uCloudSeaAlt + (seaN - 0.5) * 46.0;
  float seaMask = smoothstep(seaTop + 26.0, seaTop - 32.0, h)
                * smoothstep(180.0, 620.0, dist)
                * smoothstep(0.30, 0.68, seaN)
                * rwyKeepClear
                * uCloudSeaDensity;
  vec3 seaShadow = uFogCool * 0.85;
  vec3 seaLit = mix(uFogCool * 1.05, uFogWarm * 1.12 + vec3(0.12, 0.08, 0.06), pow(sunAlign, 1.5) * 0.82 + 0.18);
  vec3 seaCol = mix(seaShadow, seaLit, smoothstep(0.34, 0.76, seaN));
  lit = mix(lit, seaCol, clamp(seaMask * 0.88, 0.0, 0.90));

  // Multi-tier atmospheric perspective separating near, mid & far mountain ridges
  float fogAmt = clamp(1.0 - exp(-pow(dist * 0.00019, 1.52)), 0.0, 0.90);
  vec3 fogCol = mix(uFogCool, uFogWarm, pow(sunAlign, 1.8) * 0.88);
  gl_FragColor = vec4(mix(lit, fogCol, fogAmt), 1.0);
}`;

export const LIT_VS = `
attribute vec3 aPos;
attribute vec3 aNormal;
attribute vec3 aColor;
uniform mat4 uModel;
uniform mat4 uViewProj;
uniform mat3 uNormalMat;
varying vec3 vWorldPos;
varying vec3 vLocalPos;
varying vec3 vNormal;
varying vec3 vColor;
void main() {
  vec4 wp = uModel * vec4(aPos, 1.0);
  vWorldPos = wp.xyz;
  vLocalPos = aPos;
  vNormal = normalize(uNormalMat * aNormal);
  vColor = aColor;
  gl_Position = uViewProj * wp;
}`;

export const LIT_FS = `
precision highp float;
varying vec3 vWorldPos;
varying vec3 vLocalPos;
varying vec3 vNormal;
varying vec3 vColor;
uniform vec3 uCamPos;
uniform vec3 uSunDir;
uniform vec3 uSunCol;
uniform vec3 uAmbSky;
uniform vec3 uAmbGround;
uniform vec3 uFogWarm;
uniform vec3 uFogCool;
uniform vec3 uTint;
uniform float uEmissive;
uniform float uAlpha;
uniform float uSpecular;
uniform float uMatMode; // 0=landmark, 1=aircraft metal/paint, 2=canopy glass, 3=target ring, 4=headlight beam
uniform float uTime;

vec3 evalEnv(vec3 R, vec3 L, vec3 warm, vec3 cool, vec3 sunC) {
  float h = clamp(R.y, -1.0, 1.0);
  float s = max(dot(R, L), 0.0);
  vec3 sky = mix(warm, cool * 0.65, smoothstep(0.0, 0.68, max(h, 0.0)));
  vec3 gnd = mix(cool * 0.35, warm * 0.55, s * 0.6);
  return mix(gnd, sky, smoothstep(-0.12, 0.08, h)) + sunC * pow(s, 24.0);
}

void main() {
  if (uMatMode > 3.5) {
    // Mode 4: Volumetric landing headlight beam cone
    float axial = clamp((-vLocalPos.z - 1.3) / 28.5, 0.0, 1.0);
    vec3 N2 = normalize(vNormal);
    vec3 V2 = normalize(uCamPos - vWorldPos);
    float softEdge = pow(abs(dot(N2, V2)), 1.6);
    float beamA = (1.0 - axial) * (1.0 - axial) * softEdge * uAlpha;
    gl_FragColor = vec4(vec3(1.0, 0.95, 0.80), clamp(beamA, 0.0, 0.45));
    return;
  }

  vec3 N = normalize(vNormal);
  vec3 V = normalize(uCamPos - vWorldPos);
  vec3 L = normalize(uSunDir);
  vec3 R = reflect(-V, N);
  vec3 H = normalize(L + V);
  float NdotL = max(dot(N, L), 0.0);
  float NdotV = max(dot(N, V), 0.0);
  float fresnel = pow(1.0 - NdotV, 3.8);
  float sunVis = smoothstep(-0.12, 0.05, L.y);

  vec3 base = vColor * uTint;
  vec3 ambient = mix(uAmbGround, uAmbSky, N.y * 0.5 + 0.5);
  vec3 lit;

  if (uMatMode > 2.5) {
    // Mode 3: Holographic glowing target ring
    float ang = atan(vLocalPos.y, vLocalPos.x);
    float band = 0.74 + 0.26 * sin(ang * 12.0 - uTime * 5.2);
    float edgeGlow = 0.58 + 0.90 * pow(1.0 - NdotV, 1.5);
    lit = base * (1.18 * band + edgeGlow * 0.68) + vec3(0.30, 0.25, 0.16) * pow(max(dot(N, H), 0.0), 24.0);
  } else if (uMatMode > 1.5) {
    // Mode 2: Glossy sky-reflecting bubble canopy glass
    vec3 env = evalEnv(R, L, uFogWarm, uAmbSky, uSunCol);
    float glassF = 0.22 + 0.78 * pow(1.0 - NdotV, 2.5);
    float sunGlint = pow(max(dot(N, H), 0.0), 140.0) * 2.4 * sunVis;
    lit = mix(base * (ambient + uSunCol * NdotL * 0.45), env * 1.18, glassF) + uSunCol * sunGlint;
  } else if (uMatMode > 0.5) {
    // Mode 1: Painted aircraft aluminum with panel lines, micro-rivets & backlit golden rim
    float pX = smoothstep(0.955, 0.992, abs(sin(vLocalPos.x * 4.6)));
    float pZ = smoothstep(0.955, 0.992, abs(sin(vLocalPos.z * 3.9)));
    float seam = 1.0 - max(pX, pZ) * 0.12;
    float rivetRow = max(pX, pZ) * smoothstep(0.75, 0.96, abs(sin((vLocalPos.x + vLocalPos.z) * 36.0)));
    vec3 env = evalEnv(R, L, uFogWarm, uAmbSky, uSunCol);
    float coatSpec = pow(max(dot(N, H), 0.0), 72.0) * (0.96 + rivetRow * 0.45) * (0.3 + 0.7 * sunVis);
    float broadSpec = pow(max(dot(N, H), 0.0), 14.0) * 0.26;
    float backRim = pow(1.0 - NdotV, 2.8) * max(dot(-V, L), 0.0) * 0.65;
    lit = base * seam * (ambient * 1.05 + uSunCol * (NdotL * 1.15 + 0.12))
        + env * (0.12 + 0.36 * fresnel)
        + uSunCol * (coatSpec + broadSpec + backRim);
  } else {
    // Mode 0: Airfield buildings, tarmac, boulders & dark-spruce windbreak
    float spec = pow(max(dot(N, H), 0.0), 32.0) * uSpecular * (0.25 + 0.75 * sunVis);
    lit = base * (ambient + uSunCol * (NdotL * 1.12 * (0.25 + 0.75 * sunVis))) + uSunCol * spec;
    lit = mix(lit, base * 1.42, uEmissive);
  }

  float dist = length(uCamPos - vWorldPos);
  float fogAmt = clamp(1.0 - exp(-pow(dist * 0.00019, 1.52)), 0.0, 0.90);
  float sunAlign = max(dot(normalize(vec3(-V.x, 0.0, -V.z)), normalize(vec3(L.x, 0.0, L.z))), 0.0);
  vec3 fogCol = mix(uFogCool, uFogWarm, pow(sunAlign, 1.8) * 0.88);
  float fogKeep = uMatMode > 2.5 ? 0.32 : (1.0 - uEmissive * 0.65);

  gl_FragColor = vec4(mix(lit, fogCol, fogAmt * fogKeep), uAlpha);
}`;

export const WATER_VS = `
attribute vec3 aPos;
uniform mat4 uViewProj;
varying vec3 vWorldPos;
void main() {
  vWorldPos = aPos;
  gl_Position = uViewProj * vec4(aPos, 1.0);
}`;

export const WATER_FS = `
precision highp float;
varying vec3 vWorldPos;
uniform vec3 uCamPos;
uniform vec3 uSunDir;
uniform vec3 uSunCol;
uniform vec3 uFogWarm;
uniform vec3 uFogCool;
uniform float uTime;
uniform sampler2D uNoise;

void main() {
  vec2 p = vWorldPos.xz;
  vec4 wA = texture2D(uNoise, p * 0.0026 + vec2(uTime * 0.014, -uTime * 0.010));
  vec4 wB = texture2D(uNoise, p * 0.0095 + vec2(-uTime * 0.022, uTime * 0.018));
  float sx = (wA.r - 0.5) * 1.2 + (wB.b - 0.5) * 0.8;
  float sz = (wA.g - 0.5) * 1.2 - (wB.r - 0.5) * 0.8;
  vec3 N = normalize(vec3(sx * 0.11, 1.0, sz * 0.11));

  vec3 V = normalize(uCamPos - vWorldPos);
  vec3 L = normalize(uSunDir);
  vec3 R = reflect(-V, N);
  float fresnel = 0.04 + 0.96 * pow(1.0 - max(dot(N, V), 0.0), 4.2);

  vec3 deepWater = uFogCool * 0.28 + vec3(0.01, 0.08, 0.14);
  vec3 shallowTeal = uFogCool * 0.42 + vec3(0.03, 0.16, 0.20);
  vec3 waterBase = mix(deepWater, shallowTeal, wA.a);

  float refSun = max(dot(normalize(vec3(R.x, 0.0, R.z)), normalize(vec3(L.x, 0.0, L.z))), 0.0);
  vec3 skyReflect = mix(uFogCool * 0.92, uFogWarm * 1.06, pow(refSun, 1.7) * 0.88 + 0.12);
  vec3 col = mix(waterBase, skyReflect, clamp(0.18 + fresnel * 0.78, 0.0, 0.94));

  float sunVis = smoothstep(-0.14, 0.05, L.y);
  vec3 H = normalize(vec3(L.x, max(L.y, 0.08), L.z) + V);
  float NdotH = max(dot(N, H), 0.0);
  col += (uSunCol + vec3(0.25, 0.18, 0.10)) * (pow(NdotH, 220.0) * 2.8 + pow(NdotH, 26.0) * 0.52) * (0.25 + 0.75 * sunVis);

  float dist = length(uCamPos - vWorldPos);
  float fogAmt = clamp(1.0 - exp(-pow(dist * 0.00019, 1.52)), 0.0, 0.90);
  float sunAlign = max(dot(normalize(vec3(-V.x, 0.0, -V.z)), normalize(vec3(L.x, 0.0, L.z))), 0.0);
  vec3 fogCol = mix(uFogCool, uFogWarm, pow(sunAlign, 1.8) * 0.88);

  gl_FragColor = vec4(mix(col, fogCol, fogAmt), 0.94);
}`;

export const CLOUD_VS = `
attribute vec2 aCorner;
uniform mat4 uViewProj;
uniform vec3 uCenter;
uniform vec3 uCamRight;
uniform vec3 uCamUp;
uniform vec2 uSize;
varying vec2 vUv;
varying vec3 vWorldPos;
void main() {
  vUv = aCorner;
  vec3 wp = uCenter + uCamRight * (aCorner.x * uSize.x) + uCamUp * (aCorner.y * uSize.y);
  vWorldPos = wp;
  gl_Position = uViewProj * vec4(wp, 1.0);
}`;

export const CLOUD_FS = `
precision highp float;
varying vec2 vUv;
varying vec3 vWorldPos;
uniform vec3 uCamPos;
uniform vec3 uSunDir;
uniform vec3 uSunCol;
uniform vec3 uFogWarm;
uniform vec3 uFogCool;
uniform float uSeed;
uniform float uOpacity;
uniform float uKind; // 0=sky cloud, 1=valley cloud-sea wisp, 2=smoke
uniform vec3 uSmokeColor;
uniform sampler2D uNoise;

void main() {
  float r = length(vUv * vec2(1.0, uKind > 1.5 ? 1.0 : 1.22));
  if (r >= 1.0) discard;

  float radial = smoothstep(1.0, 0.18, r);
  vec2 nUv = vUv * 0.38 + vec2(uSeed * 0.17, uSeed * 0.31);
  vec4 nSample = texture2D(uNoise, nUv);
  float n = nSample.a * 0.65 + nSample.r * 0.35;
  float shape = radial * smoothstep(0.26, 0.78, n + radial * 0.36);
  if (shape < 0.015) discard;

  vec3 V = normalize(uCamPos - vWorldPos);
  vec3 L = normalize(uSunDir);
  float sunAlign = max(dot(-V, L), 0.0);

  vec3 col;
  if (uKind > 1.5) {
    col = uSmokeColor * (0.68 + 0.32 * vUv.y);
  } else if (uKind > 0.5) {
    col = mix(uFogCool * 0.95, uFogWarm * 1.10, pow(sunAlign, 1.5) * 0.80 + 0.16);
  } else {
    float topLit = clamp(vUv.y * 0.55 + 0.55 + (n - 0.5) * 0.38, 0.0, 1.0);
    vec3 underside = mix(uFogCool * 0.72, uFogWarm * 0.62, pow(sunAlign, 1.8));
    vec3 sunlitTop = mix(uFogWarm * 1.05, uSunCol * 1.06 + vec3(0.22, 0.18, 0.14), pow(sunAlign, 2.2));
    col = mix(underside, sunlitTop, topLit);
    col += uSunCol * pow(sunAlign, 5.0) * (1.0 - shape * 0.4) * 0.48;
  }

  float dist = length(uCamPos - vWorldPos);
  float fogAmt = clamp(1.0 - exp(-pow(dist * 0.00018, 1.5)), 0.0, 0.80);
  vec3 fogCol = mix(uFogCool, uFogWarm, pow(sunAlign, 1.8) * 0.86);
  col = mix(col, fogCol, fogAmt * (uKind > 1.5 ? 0.2 : 0.6));

  gl_FragColor = vec4(col, shape * uOpacity);
}`;

export const PROP_VS = `
attribute vec2 aCorner;
uniform mat4 uModel;
uniform mat4 uViewProj;
uniform float uRadius;
varying vec2 vUv;
void main() {
  vUv = aCorner;
  vec4 wp = uModel * vec4(aCorner.x * uRadius, aCorner.y * uRadius, 0.0, 1.0);
  gl_Position = uViewProj * wp;
}`;

export const PROP_FS = `
precision highp float;
varying vec2 vUv;
uniform float uAngle;
uniform float uRpmNorm;
void main() {
  float r = length(vUv);
  if (r > 1.0 || r < 0.14) discard;
  float a = atan(vUv.y, vUv.x) + uAngle;
  float blades = pow(max(0.0, cos(a * 3.0)), 2.6) * 0.54 + 0.20;
  float radialFade = smoothstep(0.14, 0.28, r) * smoothstep(1.0, 0.80, r);
  float tipRing = smoothstep(0.85, 0.92, r) * smoothstep(0.99, 0.93, r);
  vec3 col = mix(vec3(0.30, 0.34, 0.40), vec3(1.0, 0.78, 0.26), tipRing);
  col += vec3(1.0, 0.86, 0.64) * max(0.0, vUv.y) * 0.32;
  float alpha = (blades * radialFade * 0.44 + tipRing * 0.44) * clamp(uRpmNorm, 0.15, 1.0);
  gl_FragColor = vec4(col, alpha);
}`;

export const GLOW_VS = `
attribute vec2 aCorner;
uniform mat4 uViewProj;
uniform vec3 uCenter;
uniform vec3 uCamRight;
uniform vec3 uCamUp;
uniform float uSize;
varying vec2 vUv;
void main() {
  vUv = aCorner;
  vec3 wp = uCenter + (uCamRight * aCorner.x + uCamUp * aCorner.y) * uSize;
  gl_Position = uViewProj * vec4(wp, 1.0);
}`;

export const GLOW_FS = `
precision highp float;
varying vec2 vUv;
uniform vec3 uColor;
uniform float uIntensity;
void main() {
  float r = length(vUv);
  if (r >= 1.0) discard;
  float core = exp(-r * r * 11.5);
  float halo = pow(1.0 - r, 2.8) * 0.48;
  float a = (core + halo) * uIntensity;
  gl_FragColor = vec4(uColor * (1.0 + core * 0.85), clamp(a, 0.0, 1.0));
}`;

export const POST_VS = `
attribute vec2 aPos;
varying vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

export const POST_FS = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uScene;
uniform vec2 uTexel;

vec3 acesTone(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

vec3 brightPass(vec3 c) {
  float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
  return c * smoothstep(0.66, 1.10, lum);
}

void main() {
  vec3 base = texture2D(uScene, vUv).rgb;
  vec2 d1 = uTexel * 3.0;
  vec2 d2 = uTexel * 7.2;
  vec3 bloom = (
    brightPass(texture2D(uScene, vUv + vec2( d1.x, 0.0)).rgb) +
    brightPass(texture2D(uScene, vUv + vec2(-d1.x, 0.0)).rgb) +
    brightPass(texture2D(uScene, vUv + vec2(0.0,  d1.y)).rgb) +
    brightPass(texture2D(uScene, vUv + vec2(0.0, -d1.y)).rgb) +
    (brightPass(texture2D(uScene, vUv + vec2( d2.x,  d2.y)).rgb) +
     brightPass(texture2D(uScene, vUv + vec2(-d2.x,  d2.y)).rgb) +
     brightPass(texture2D(uScene, vUv + vec2( d2.x, -d2.y)).rgb) +
     brightPass(texture2D(uScene, vUv + vec2(-d2.x, -d2.y)).rgb)) * 0.7
  ) / 6.8;

  vec3 col = acesTone((base + bloom * 0.36) * 1.12);
  // Cinema warm-orange highlight & cyan-blue shadow split-tone harmony
  float lum = dot(col, vec3(0.299, 0.587, 0.114));
  col = mix(vec3(lum), col, 1.12);
  col += vec3(-0.012, 0.004, 0.022) * (1.0 - lum) * 0.55;

  vec2 dv = vUv - 0.5;
  col *= clamp(1.0 - dot(dv, dv) * 0.44, 0.72, 1.0);
  gl_FragColor = vec4(col, 1.0);
}`;
