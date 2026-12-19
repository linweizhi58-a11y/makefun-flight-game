// High-craft zero-dependency WebGL 3D renderer for Cloudridge Run:
// - Golden-hour atmospheric sky dome with procedural painted cloud deck & Mie solar halo
// - Per-pixel multi-octave bump-mapped alpine terrain with biome blending & valley cloud-sea
// - Fresnel animated sunset water with golden sun-glitter & river/bay reflections
// - PBR-style specular/Fresnel Crestline K-7 aircraft, sky-reflecting canopy & prop motion-blur disc
// - Soft FBM billboard 3D clouds, additive light halos, and ACES filmic bloom + vignette post-FX.

import {
  add3, clamp, damp, dist3, mat4FromBasis, mat4Identity, mat4LookAt, mat4Multiply,
  mat4Perspective, mat4RotateX, mat4RotateY, mat4RotateZ, mat4Scale, mat4Translate,
  norm3, scale3, sub3,
} from './math.js';
import {
  LIGHTHOUSE_POS, RUNWAY, SEA_LEVEL, WORLD_HALF, buildLandmarksMesh, buildTerrainMesh,
} from './terrain.js';
import { buildAircraftMeshes } from './aircraftModel.js';
import { computePapiLights } from './flightModel.js';

// Low golden-hour sunset sun in the West-Northwest (catches mountain ridges, river & aircraft wings)
const SUN_DIR = norm3([-0.70, 0.19, -0.69]);

function compileShader(gl, type, src) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    throw new Error(`Shader error: ${gl.getShaderInfoLog(sh)}`);
  }
  return sh;
}

function createProgram(gl, vsSrc, fsSrc) {
  const prog = gl.createProgram();
  gl.attachShader(prog, compileShader(gl, gl.VERTEX_SHADER, vsSrc));
  gl.attachShader(prog, compileShader(gl, gl.FRAGMENT_SHADER, fsSrc));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    throw new Error(`Program link error: ${gl.getProgramInfoLog(prog)}`);
  }
  return prog;
}

function uploadMesh(gl, data) {
  const posBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
  gl.bufferData(gl.ARRAY_BUFFER, data.positions, gl.STATIC_DRAW);

  const normBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, normBuf);
  gl.bufferData(gl.ARRAY_BUFFER, data.normals, gl.STATIC_DRAW);

  const colBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, colBuf);
  gl.bufferData(gl.ARRAY_BUFFER, data.colors, gl.STATIC_DRAW);

  let idxBuf = null;
  let indexType = null;
  let count = data.positions.length / 3;
  if (data.indices) {
    idxBuf = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, data.indices, gl.STATIC_DRAW);
    indexType = data.indices instanceof Uint32Array ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT;
    count = data.indices.length;
  }
  return { posBuf, normBuf, colBuf, idxBuf, indexType, count };
}

function buildRingMesh(majorR = 1.0, tubeR = 0.082, segs = 32, sides = 10) {
  const pos = [];
  const norm = [];
  const col = [];
  for (let i = 0; i < segs; i++) {
    const a0 = (i / segs) * Math.PI * 2;
    const a1 = ((i + 1) / segs) * Math.PI * 2;
    for (let j = 0; j < sides; j++) {
      const b0 = (j / sides) * Math.PI * 2;
      const b1 = ((j + 1) / sides) * Math.PI * 2;
      const pt = (a, b) => {
        const rr = majorR + Math.cos(b) * tubeR;
        return [Math.cos(a) * rr, Math.sin(a) * rr, Math.sin(b) * tubeR];
      };
      const nr = (a, b) => [Math.cos(a) * Math.cos(b), Math.sin(a) * Math.cos(b), Math.sin(b)];
      const p00 = pt(a0, b0), p10 = pt(a1, b0), p11 = pt(a1, b1), p01 = pt(a0, b1);
      const n00 = nr(a0, b0), n10 = nr(a1, b0), n11 = nr(a1, b1), n01 = nr(a0, b1);
      const stripe = i % 2 === 0 ? [1.0, 1.0, 1.0] : [0.80, 0.92, 1.0];
      const push = (p, n) => {
        pos.push(p[0], p[1], p[2]);
        norm.push(n[0], n[1], n[2]);
        col.push(stripe[0], stripe[1], stripe[2]);
      };
      push(p00, n00); push(p10, n10); push(p11, n11);
      push(p00, n00); push(p11, n11); push(p01, n01);
    }
  }
  return { positions: new Float32Array(pos), normals: new Float32Array(norm), colors: new Float32Array(col) };
}

function buildSphereMesh(latBands = 8, lonBands = 12) {
  const pos = [];
  const norm = [];
  const col = [];
  for (let lat = 0; lat < latBands; lat++) {
    const t0 = (lat / latBands) * Math.PI;
    const t1 = ((lat + 1) / latBands) * Math.PI;
    for (let lon = 0; lon < lonBands; lon++) {
      const p0 = (lon / lonBands) * Math.PI * 2;
      const p1 = ((lon + 1) / lonBands) * Math.PI * 2;
      const v = (t, p) => [Math.sin(t) * Math.cos(p), Math.cos(t), Math.sin(t) * Math.sin(p)];
      const a = v(t0, p0), b = v(t1, p0), c = v(t1, p1), d = v(t0, p1);
      const push = (pt) => { pos.push(pt[0], pt[1], pt[2]); norm.push(pt[0], pt[1], pt[2]); col.push(1, 1, 1); };
      push(a); push(b); push(c);
      push(a); push(c); push(d);
    }
  }
  return { positions: new Float32Array(pos), normals: new Float32Array(norm), colors: new Float32Array(col) };
}

function buildCloudLayers() {
  const puffs = [];
  let seed = 4242;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  // High-altitude sunlit volumetric cloud clusters drifting above alpine peaks
  for (let i = 0; i < 36; i++) {
    const cx = (rand() - 0.5) * 5400;
    const cz = -2600 + rand() * 4400;
    const cy = 470 + rand() * 340;
    const n = 2 + Math.floor(rand() * 2);
    for (let k = 0; k < n; k++) {
      puffs.push({
        pos: [cx + (rand() - 0.5) * 210, cy + (rand() - 0.5) * 34, cz + (rand() - 0.5) * 160],
        w: 220 + rand() * 240,
        h: 72 + rand() * 68,
        drift: 4.0 + rand() * 4.5,
        seed: rand() * 50,
        opacity: 0.62 + rand() * 0.22,
        kind: 0, // sky cloud
      });
    }
  }
  // Distant low-altitude valley cloud-sea mist pooling softly in northern alpine passes
  for (let i = 0; i < 22; i++) {
    const cx = (rand() - 0.5) * 3800;
    const cz = -2300 + rand() * 2050;
    const cy = 118 + rand() * 78;
    puffs.push({
      pos: [cx, cy, cz],
      w: 360 + rand() * 340,
      h: 78 + rand() * 56,
      drift: 1.6 + rand() * 2.0,
      seed: rand() * 90,
      opacity: 0.34 + rand() * 0.16,
      kind: 1, // valley mist sea
    });
  }
  return puffs;
}

// --- Shared GLSL procedural noise snippet ---
const GLSL_NOISE = `
float hash21(vec2 p) {
  p = fract(p * vec2(234.34, 435.345));
  p += dot(p, p + 34.23);
  return fract(p.x * p.y);
}
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}
float fbm4(vec2 p) {
  float s = 0.0;
  float a = 0.52;
  mat2 m = mat2(0.80, -0.60, 0.60, 0.80);
  for (int i = 0; i < 4; i++) {
    s += a * vnoise(p);
    p = m * p * 2.04 + vec2(17.1, 31.7);
    a *= 0.48;
  }
  return s;
}
`;

// --- 1. Sky Dome + Procedural Painted Sunset Cloud Deck ---
const SKY_VS = `
attribute vec2 aPos;
varying vec2 vUv;
void main() {
  vUv = aPos;
  gl_Position = vec4(aPos, 0.9999, 1.0);
}`;

const SKY_FS = `
precision highp float;
varying vec2 vUv;
uniform vec3 uCamRight;
uniform vec3 uCamUp;
uniform vec3 uCamForward;
uniform float uTanHalfFov;
uniform float uAspect;
uniform vec3 uSunDir;
uniform float uTime;
${GLSL_NOISE}

void main() {
  vec3 dir = normalize(
    uCamForward
    + uCamRight * (vUv.x * uAspect * uTanHalfFov)
    + uCamUp * (vUv.y * uTanHalfFov)
  );

  float h = clamp(dir.y, -0.25, 1.0);
  float sunDot = max(dot(dir, uSunDir), 0.0);

  // Cohesive golden-hour Rayleigh/Mie atmospheric palette
  vec3 zenith = vec3(0.07, 0.14, 0.34);
  vec3 upperSky = vec3(0.24, 0.32, 0.54);
  vec3 roseBand = vec3(0.76, 0.44, 0.42);
  vec3 horizonGold = vec3(1.00, 0.62, 0.32);
  vec3 horizonCool = vec3(0.58, 0.50, 0.64);
  vec3 horizon = mix(horizonCool, horizonGold, pow(sunDot, 1.45) * 0.86 + 0.14);

  vec3 col;
  if (h >= 0.0) {
    col = mix(horizon, roseBand, smoothstep(0.0, 0.12, h));
    col = mix(col, upperSky, smoothstep(0.08, 0.34, h));
    col = mix(col, zenith, smoothstep(0.26, 0.82, h));
  } else {
    col = mix(horizon * 0.88, vec3(0.18, 0.22, 0.32), smoothstep(0.0, -0.22, h));
  }

  // Wide sunset solar aureole + blazing crisp sun disc
  col += vec3(1.0, 0.48, 0.18) * pow(sunDot, 4.5) * 0.44;
  col += vec3(1.0, 0.78, 0.42) * pow(sunDot, 28.0) * 0.72;
  col += vec3(1.0, 0.94, 0.78) * pow(sunDot, 240.0) * 1.15;
  float disc = smoothstep(0.9987, 0.99945, sunDot);
  col = mix(col, vec3(1.45, 1.32, 1.05), disc);

  // Procedural high-altitude sunset stratocumulus & cirrus cloud bands (zero polygon seams!)
  if (dir.y > 0.015) {
    vec2 p1 = dir.xz / (dir.y + 0.14) * 1.65 + vec2(uTime * 0.004, -uTime * 0.002);
    float warp = fbm4(p1 * 0.75 + vec2(3.2, -1.8));
    float c1 = fbm4(p1 * 1.15 + vec2(warp * 0.85, -warp * 0.55));
    float density1 = smoothstep(0.47, 0.78, c1) * smoothstep(0.015, 0.15, dir.y) * (1.0 - smoothstep(0.55, 0.95, dir.y));

    // Directional cloud self-shadowing toward sunset sun
    vec2 sunStep = normalize(uSunDir.xz) * 0.14;
    float cLit = fbm4((p1 + sunStep) * 1.15 + vec2(warp * 0.85, -warp * 0.55));
    float litFactor = clamp(0.45 + (c1 - cLit) * 3.8 + pow(sunDot, 3.0) * 0.55, 0.0, 1.0);

    vec3 cloudShadow = mix(vec3(0.26, 0.24, 0.39), vec3(0.54, 0.34, 0.42), pow(sunDot, 1.5));
    vec3 cloudBright = mix(vec3(0.98, 0.68, 0.48), vec3(1.22, 0.88, 0.56), pow(sunDot, 3.0));
    vec3 cloudCol = mix(cloudShadow, cloudBright, litFactor);
    // Bright golden silver-lining along cloud edges facing the sun
    cloudCol += vec3(1.0, 0.78, 0.44) * pow(sunDot, 6.0) * (1.0 - density1 * 0.5) * 0.55;
    col = mix(col, cloudCol, density1 * 0.78);

    // Delicate upper cirrus streaks
    vec2 p2 = dir.xz / (dir.y + 0.24) * 3.2 + vec2(-uTime * 0.002, uTime * 0.003);
    float cirrus = smoothstep(0.58, 0.82, fbm4(vec2(p2.x * 2.2, p2.y * 0.55))) * smoothstep(0.06, 0.28, dir.y);
    col = mix(col, mix(vec3(0.95, 0.72, 0.58), vec3(1.15, 0.88, 0.64), sunDot), cirrus * 0.32);
  }

  // Luminous golden atmospheric horizon scatter band
  float hBand = exp(-abs(dir.y) * 13.0);
  col += vec3(1.0, 0.62, 0.32) * hBand * (0.14 + 0.28 * pow(sunDot, 2.0));

  gl_FragColor = vec4(col, 1.0);
}`;

// --- 2. High-Detail Procedural Bump-Mapped Alpine Terrain Shader ---
const TERRAIN_VS = `
attribute vec3 aPos;
attribute vec3 aNormal;
attribute vec3 aColor;
uniform mat4 uViewProj;
varying vec3 vWorldPos;
varying vec3 vNormal;
varying vec3 vColor;
void main() {
  vWorldPos = aPos;
  vNormal = aNormal;
  vColor = aColor;
  gl_Position = uViewProj * vec4(aPos, 1.0);
}`;

const TERRAIN_FS = `
precision highp float;
varying vec3 vWorldPos;
varying vec3 vNormal;
varying vec3 vColor;
uniform vec3 uCamPos;
uniform vec3 uSunDir;
${GLSL_NOISE}

void main() {
  vec3 baseN = normalize(vNormal);
  vec3 V = normalize(uCamPos - vWorldPos);
  vec3 L = normalize(uSunDir);
  float dist = length(uCamPos - vWorldPos);

  // Multi-scale procedural rock, pine-forest & alpine snow detail (zero repetitive stripes!)
  vec2 wp = vWorldPos.xz;
  float macroN = fbm4(wp * 0.0042);
  float medN = fbm4(wp * 0.022 + vec2(macroN * 1.4, -macroN * 1.1));
  float fineN = vnoise(wp * 0.125);
  float cliffN = fbm4(vec2(wp.x * 0.018 + wp.y * 0.018, vWorldPos.y * 0.042));

  // Analytical micro-normal perturbation (bump mapping) for sculpted alpine ridges & crags
  float eps = 3.2;
  float h0 = medN * 0.7 + cliffN * 0.3;
  float hx = fbm4((wp + vec2(eps, 0.0)) * 0.022 + vec2(macroN * 1.4, -macroN * 1.1)) * 0.7 + cliffN * 0.3;
  float hz = fbm4((wp + vec2(0.0, eps)) * 0.022 + vec2(macroN * 1.4, -macroN * 1.1)) * 0.7 + cliffN * 0.3;
  float slopeRaw = 1.0 - clamp(baseN.y, 0.0, 1.0);
  float bumpAmp = mix(0.28, 0.82, smoothstep(0.08, 0.45, slopeRaw)) * (1.0 - smoothstep(1400.0, 3200.0, dist));
  vec3 N = normalize(baseN + vec3((h0 - hx) * bumpAmp * 3.4, 0.0, (h0 - hz) * bumpAmp * 3.4));
  float slope = 1.0 - clamp(N.y, 0.0, 1.0);

  // Organic elevation + slope biome synthesis (shore -> sunlit meadow -> alpine pine -> granite cliff -> glacier snow)
  float h = vWorldPos.y;
  float snowLine = 225.0 + (macroN - 0.5) * 85.0;
  float treeLine = 165.0 + (macroN - 0.5) * 45.0;

  // Base meadow & pine forest canopy texture
  vec3 meadowCol = mix(vec3(0.26, 0.40, 0.19), vec3(0.38, 0.46, 0.22), medN);
  vec3 pineCol = mix(vec3(0.11, 0.23, 0.14), vec3(0.19, 0.32, 0.17), fineN * 0.6 + medN * 0.4);
  vec3 vegCol = mix(meadowCol, pineCol, smoothstep(16.0, 95.0, h) * 0.75 + smoothstep(0.38, 0.66, medN) * 0.25);

  // Subalpine tundra & ochre scree transition
  vec3 tundraCol = mix(vec3(0.36, 0.35, 0.24), vec3(0.48, 0.40, 0.31), medN);
  vec3 albedo = mix(vegCol, tundraCol, smoothstep(treeLine - 30.0, treeLine + 55.0, h));

  // Warm coastal beach sand & wet waterline pebbles
  vec3 sandCol = mix(vec3(0.76, 0.65, 0.46), vec3(0.54, 0.45, 0.33), fineN);
  albedo = mix(sandCol, albedo, smoothstep(1.0, 9.5, h + (medN - 0.5) * 3.0));
  // Wet shoreline darkening right at sea/river edge
  float wetEdge = 1.0 - smoothstep(-0.5, 2.8, h);
  albedo *= mix(1.0, 0.68, wetEdge);

  // Exposed granite cliff rock with warm sunlit ochre + crisp dark slate fissures
  vec3 rockWarm = vec3(0.49, 0.38, 0.30);
  vec3 rockCool = vec3(0.20, 0.21, 0.26);
  vec3 rockCol = mix(rockCool, rockWarm, clamp(cliffN * 1.25 + fineN * 0.26 - 0.16, 0.0, 1.0));
  float rockMask = smoothstep(0.16, 0.40, slope + (cliffN - 0.5) * 0.16);
  albedo = mix(albedo, rockCol, rockMask * 0.92);

  // Wind-swept alpine snow & high glacier ridges
  float snowMask = smoothstep(snowLine + 12.0, snowLine + 95.0, h) * (1.0 - smoothstep(0.32, 0.56, slope));
  vec3 snowCol = mix(vec3(0.84, 0.86, 0.95), vec3(1.00, 0.94, 0.90), fineN * 0.5 + 0.5);
  albedo = mix(albedo, snowCol, snowMask * 0.94);

  // Keep mowed airfield peninsula grass clean & uniform around RWY 36
  float rwyDist = length(max(vec2(abs(vWorldPos.x) - 54.0, abs(vWorldPos.z - 930.0) - 330.0), 0.0));
  float apronMask = 1.0 - smoothstep(12.0, 72.0, rwyDist);
  albedo = mix(albedo, vec3(0.22, 0.36, 0.18) * (0.88 + 0.22 * fineN), apronMask * 0.85);

  // Sculpted golden sunset key light + rich cobalt-indigo twilight shadow fill (crisp light/dark contrast!)
  float NdotL = max(dot(N, L), 0.0);
  float wrapSun = max(dot(N, L) * 0.5 + 0.5, 0.0);
  vec3 sunCol = vec3(1.38, 0.82, 0.44);
  vec3 skyFill = vec3(0.22, 0.31, 0.56);
  vec3 valleyBounce = vec3(0.26, 0.19, 0.22);
  float hemi = N.y * 0.5 + 0.5;
  float heightAO = smoothstep(-5.0, 160.0, h) * 0.30 + 0.70;
  vec3 ambient = mix(valleyBounce, skyFill, hemi) * heightAO * 0.76;

  // Crisp snow/wet-rock specular sheen
  vec3 H = normalize(L + V);
  float specPower = mix(20.0, 52.0, snowMask);
  float specStrength = snowMask * 0.34 + wetEdge * 0.38 + rockMask * 0.08;
  float spec = pow(max(dot(N, H), 0.0), specPower) * specStrength;

  // Warm sunset rim scatter on mountain silhouettes facing toward the sun
  float sunAlign = max(dot(-V, L), 0.0);
  float rim = pow(1.0 - max(dot(N, V), 0.0), 3.0) * pow(sunAlign, 2.0) * 0.32;

  vec3 lit = albedo * (ambient + sunCol * (NdotL * 1.24 + wrapSun * 0.10)) + sunCol * (spec + rim);

  // Subtle translucent sunset valley mist pooling softly in distant low valleys
  float valleyMist = smoothstep(205.0, 18.0, h) * smoothstep(680.0, 2300.0, dist);
  vec3 mistCol = mix(vec3(0.56, 0.52, 0.68), vec3(1.00, 0.68, 0.46), pow(sunAlign, 1.8) * 0.85);
  lit = mix(lit, mistCol, valleyMist * 0.28);

  // Exponential golden-violet aerial perspective separating foreground, midground & far peaks
  float fogAmt = clamp(1.0 - exp(-pow(dist * 0.000185, 1.55)), 0.0, 0.88);
  vec3 fogCol = mix(vec3(0.42, 0.42, 0.60), vec3(1.00, 0.62, 0.36), pow(sunAlign, 2.0) * 0.88);
  vec3 finalCol = mix(lit, fogCol, fogAmt);

  gl_FragColor = vec4(finalCol, 1.0);
}`;

// --- 3. PBR-Inspired Lit Shader for Aircraft, Canopy Glass, Landmarks & Target Rings ---
const LIT_VS = `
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

const LIT_FS = `
precision highp float;
varying vec3 vWorldPos;
varying vec3 vLocalPos;
varying vec3 vNormal;
varying vec3 vColor;
uniform vec3 uCamPos;
uniform vec3 uSunDir;
uniform vec3 uTint;
uniform float uEmissive;
uniform float uAlpha;
uniform float uSpecular;
uniform float uMatMode; // 0=landmark, 1=aircraft paint/metal, 2=canopy glass, 3=energy ring
uniform float uTime;

vec3 evalSunsetEnv(vec3 R, vec3 L) {
  float h = clamp(R.y, -1.0, 1.0);
  float s = max(dot(R, L), 0.0);
  vec3 sky = mix(vec3(0.98, 0.60, 0.34), vec3(0.16, 0.26, 0.50), smoothstep(0.0, 0.65, max(h, 0.0)));
  vec3 gnd = mix(vec3(0.26, 0.24, 0.28), vec3(0.68, 0.44, 0.30), s * 0.6);
  vec3 env = mix(gnd, sky, smoothstep(-0.12, 0.08, h));
  env += vec3(1.3, 0.92, 0.54) * pow(s, 22.0);
  return env;
}

void main() {
  vec3 N = normalize(vNormal);
  vec3 V = normalize(uCamPos - vWorldPos);
  vec3 L = normalize(uSunDir);
  vec3 R = reflect(-V, N);
  vec3 H = normalize(L + V);
  float NdotL = max(dot(N, L), 0.0);
  float NdotV = max(dot(N, V), 0.0);
  float fresnel = pow(1.0 - NdotV, 4.0);

  vec3 base = vColor * uTint;
  vec3 sunCol = vec3(1.22, 0.84, 0.52);
  vec3 skyAmb = vec3(0.34, 0.44, 0.66);
  vec3 groundAmb = vec3(0.40, 0.27, 0.22);
  vec3 ambient = mix(groundAmb, skyAmb, N.y * 0.5 + 0.5) * 0.84;
  vec3 lit;

  if (uMatMode > 2.5) {
    // Mode 3: Holographic glowing target ring with animated chevron energy bands & Fresnel halo
    float ang = atan(vLocalPos.y, vLocalPos.x);
    float band = 0.72 + 0.28 * sin(ang * 12.0 - uTime * 5.0);
    float edgeGlow = 0.55 + 0.85 * pow(1.0 - NdotV, 1.6);
    lit = base * (1.15 * band + edgeGlow * 0.65) + vec3(0.28, 0.24, 0.16) * pow(max(dot(N, H), 0.0), 24.0);
  } else if (uMatMode > 1.5) {
    // Mode 2: Glossy sky-reflecting tinted bubble canopy glass
    vec3 env = evalSunsetEnv(R, L);
    float glassF = 0.18 + 0.82 * pow(1.0 - NdotV, 2.8);
    float sunGlint = pow(max(dot(N, H), 0.0), 140.0) * 2.2;
    lit = mix(base * (ambient + sunCol * NdotL * 0.5), env * 1.15, glassF) + sunCol * sunGlint;
  } else if (uMatMode > 0.5) {
    // Mode 1: Polished painted aircraft aluminum with subtle panel seams & sunset sky reflections
    float panelX = smoothstep(0.95, 0.99, abs(sin(vLocalPos.x * 4.5)));
    float panelZ = smoothstep(0.95, 0.99, abs(sin(vLocalPos.z * 3.8)));
    float seam = 1.0 - max(panelX, panelZ) * 0.09;
    vec3 env = evalSunsetEnv(R, L);
    float coatSpec = pow(max(dot(N, H), 0.0), 68.0) * 0.92;
    float broadSpec = pow(max(dot(N, H), 0.0), 14.0) * 0.24;
    float envAmt = 0.10 + 0.34 * fresnel;
    lit = base * seam * (ambient + sunCol * (NdotL * 1.06 + 0.14))
        + env * envAmt
        + sunCol * (coatSpec + broadSpec);
  } else {
    // Mode 0: Airfield landmarks, runway tarmac & conifer forest
    float spec = pow(max(dot(N, H), 0.0), 32.0) * uSpecular;
    lit = base * (ambient + sunCol * (NdotL * 1.02 + max(dot(N, -L), 0.0) * 0.16)) + sunCol * spec;
    lit = mix(lit, base * 1.35, uEmissive);
  }

  float dist = length(uCamPos - vWorldPos);
  float fogAmt = clamp(1.0 - exp(-pow(dist * 0.00022, 1.55)), 0.0, 0.90);
  float sunAlign = max(dot(-V, L), 0.0);
  vec3 fogCol = mix(vec3(0.46, 0.44, 0.62), vec3(1.00, 0.64, 0.38), pow(sunAlign, 2.0) * 0.86);
  float fogKeep = uMatMode > 2.5 ? 0.35 : (1.0 - uEmissive * 0.6);

  gl_FragColor = vec4(mix(lit, fogCol, fogAmt * fogKeep), uAlpha);
}`;

// --- 4. Animated Sunset Bay & Canyon River Fresnel Water Shader ---
const WATER_VS = `
attribute vec3 aPos;
uniform mat4 uViewProj;
varying vec3 vWorldPos;
void main() {
  vWorldPos = aPos;
  gl_Position = uViewProj * vec4(aPos, 1.0);
}`;

const WATER_FS = `
precision highp float;
varying vec3 vWorldPos;
uniform vec3 uCamPos;
uniform vec3 uSunDir;
uniform float uTime;
${GLSL_NOISE}

void main() {
  vec2 p = vWorldPos.xz;
  // Multi-scale realistic ocean swells + river capillary wave normals
  float w1 = sin(p.x * 0.032 + p.y * 0.018 + uTime * 1.15) * 0.55;
  float w2 = cos(p.x * 0.058 - p.y * 0.044 - uTime * 1.65) * 0.40;
  float n1 = vnoise(p * 0.095 + vec2(uTime * 0.38, -uTime * 0.26)) - 0.5;
  float n2 = vnoise(p * 0.26 + vec2(-uTime * 0.52, uTime * 0.44)) - 0.5;
  vec3 N = normalize(vec3((w1 + n1 * 1.4 + n2 * 0.7) * 0.095, 1.0, (w2 + n1 * 1.1 - n2 * 0.8) * 0.095));

  vec3 V = normalize(uCamPos - vWorldPos);
  vec3 L = normalize(uSunDir);
  vec3 R = reflect(-V, N);

  float NdotV = max(dot(N, V), 0.0);
  float fresnel = 0.04 + 0.96 * pow(1.0 - NdotV, 4.2);

  // Rich coastal teal-blue deep water transitioning into sunset sky reflection
  vec3 deepWater = vec3(0.04, 0.17, 0.27);
  vec3 shallowTeal = vec3(0.09, 0.30, 0.36);
  vec3 waterBase = mix(deepWater, shallowTeal, smoothstep(0.35, 0.75, vnoise(p * 0.0025)));

  float refSun = max(dot(R, L), 0.0);
  vec3 skyReflect = mix(vec3(0.32, 0.38, 0.58), vec3(1.04, 0.64, 0.34), pow(refSun, 1.65) * 0.88 + 0.12);
  vec3 col = mix(waterBase, skyReflect, clamp(0.18 + fresnel * 0.78, 0.0, 0.94));

  // Sparkling golden sunset sun-path across bay & river ripples
  vec3 H = normalize(L + V);
  float NdotH = max(dot(N, H), 0.0);
  float sharpSparkle = pow(NdotH, 240.0) * 2.6;
  float sunPath = pow(NdotH, 28.0) * 0.48;
  col += vec3(1.12, 0.86, 0.52) * (sharpSparkle + sunPath);

  float dist = length(uCamPos - vWorldPos);
  float fogAmt = clamp(1.0 - exp(-pow(dist * 0.00022, 1.55)), 0.0, 0.90);
  float sunAlign = max(dot(-V, L), 0.0);
  vec3 fogCol = mix(vec3(0.46, 0.44, 0.62), vec3(1.00, 0.64, 0.38), pow(sunAlign, 2.0) * 0.86);

  gl_FragColor = vec4(mix(col, fogCol, fogAmt), 0.94);
}`;

// --- 5. Soft Volumetric FBM Billboard Clouds, Valley Cloud-Sea & Wispy Smoke ---
const CLOUD_VS = `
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

const CLOUD_FS = `
precision highp float;
varying vec2 vUv;
varying vec3 vWorldPos;
uniform vec3 uCamPos;
uniform vec3 uSunDir;
uniform float uSeed;
uniform float uOpacity;
uniform float uKind; // 0=sky cloud, 1=valley cloud-sea, 2=wispy tire/damage smoke
uniform vec3 uSmokeColor;
${GLSL_NOISE}

void main() {
  float r = length(vUv * vec2(1.0, uKind > 1.5 ? 1.0 : 1.18));
  if (r >= 1.0) discard;

  float radial = smoothstep(1.0, 0.16, r);
  vec2 nUv = vUv * (uKind > 1.5 ? 2.4 : 2.1) + vec2(uSeed, uSeed * 0.63);
  float n = fbm4(nUv);
  float shape = radial * smoothstep(0.24, 0.78, n + radial * 0.38);
  if (shape < 0.015) discard;

  vec3 V = normalize(uCamPos - vWorldPos);
  vec3 L = normalize(uSunDir);
  float sunAlign = max(dot(-V, L), 0.0);

  vec3 col;
  if (uKind > 1.5) {
    // Soft wispy translucent smoke puff (tire touchdown / engine damage)
    float lit = 0.72 + 0.28 * vUv.y;
    col = uSmokeColor * lit;
  } else if (uKind > 0.5) {
    // Distant alpine valley cloud-sea mist
    col = mix(vec3(0.68, 0.62, 0.78), vec3(1.05, 0.76, 0.56), pow(sunAlign, 1.6) * 0.78 + 0.15);
  } else {
    // Sunlit volumetric alpine cloud with golden top/silver-lining & warm lavender underside
    float topLit = clamp(vUv.y * 0.55 + 0.55 + (n - 0.5) * 0.4, 0.0, 1.0);
    vec3 underside = mix(vec3(0.42, 0.38, 0.54), vec3(0.76, 0.52, 0.48), pow(sunAlign, 1.8));
    vec3 sunlitTop = mix(vec3(1.02, 0.80, 0.66), vec3(1.22, 0.94, 0.68), pow(sunAlign, 2.5));
    col = mix(underside, sunlitTop, topLit);
    col += vec3(1.0, 0.78, 0.48) * pow(sunAlign, 5.0) * (1.0 - shape * 0.4) * 0.45;
  }

  float dist = length(uCamPos - vWorldPos);
  float fogAmt = clamp(1.0 - exp(-pow(dist * 0.00018, 1.5)), 0.0, 0.80);
  vec3 fogCol = mix(vec3(0.52, 0.48, 0.64), vec3(1.00, 0.65, 0.40), pow(sunAlign, 2.0) * 0.85);
  col = mix(col, fogCol, fogAmt * (uKind > 1.5 ? 0.2 : 0.65));

  gl_FragColor = vec4(col, shape * uOpacity);
}`;

// --- 6. Spinning Propeller Motion-Blur Disc Shader ---
const PROP_VS = `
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

const PROP_FS = `
precision highp float;
varying vec2 vUv;
uniform float uAngle;
uniform float uRpmNorm;
void main() {
  float r = length(vUv);
  if (r > 1.0 || r < 0.14) discard;
  float a = atan(vUv.y, vUv.x) + uAngle;
  // 3 swept motion-blur streaks + faint yellow safety tip ring
  float blades = pow(max(0.0, cos(a * 3.0)), 3.0) * 0.58 + 0.18;
  float radialFade = smoothstep(0.14, 0.28, r) * smoothstep(1.0, 0.82, r);
  float tipRing = smoothstep(0.84, 0.91, r) * smoothstep(0.99, 0.93, r);
  vec3 col = mix(vec3(0.28, 0.30, 0.34), vec3(1.0, 0.78, 0.24), tipRing);
  // Subtle sunset glint flashing across upper disc
  col += vec3(1.0, 0.86, 0.65) * max(0.0, vUv.y) * 0.30;
  float alpha = (blades * radialFade * 0.46 + tipRing * 0.42) * clamp(uRpmNorm, 0.15, 1.0);
  gl_FragColor = vec4(col, alpha);
}`;

// --- 7. Additive Radial Light Halo Shader (Nav Lights, PAPI, Runway, Ring Glow) ---
const GLOW_VS = `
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

const GLOW_FS = `
precision highp float;
varying vec2 vUv;
uniform vec3 uColor;
uniform float uIntensity;
void main() {
  float r = length(vUv);
  if (r >= 1.0) discard;
  float core = exp(-r * r * 11.0);
  float halo = pow(1.0 - r, 2.8) * 0.48;
  float a = (core + halo) * uIntensity;
  gl_FragColor = vec4(uColor * (1.0 + core * 0.8), clamp(a, 0.0, 1.0));
}`;

// --- 8. Cinema Post-Processing Shader: Golden Bloom + ACES Filmic Tone Mapping + Vignette ---
const POST_VS = `
attribute vec2 aPos;
varying vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

const POST_FS = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uScene;
uniform vec2 uTexel;

vec3 acesTone(vec3 x) {
  const float a = 2.51;
  const float b = 0.03;
  const float c = 2.43;
  const float d = 0.59;
  const float e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}

vec3 brightPass(vec3 c) {
  float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
  return c * smoothstep(0.68, 1.12, lum);
}

void main() {
  vec3 base = texture2D(uScene, vUv).rgb;

  // Dual-ring soft bloom sampling bright sky sun, target rings, water sparkles & PAPI lamps
  vec3 bloom = vec3(0.0);
  vec2 d1 = uTexel * 3.2;
  vec2 d2 = uTexel * 7.8;
  bloom += brightPass(texture2D(uScene, vUv + vec2( d1.x,  0.0 )).rgb);
  bloom += brightPass(texture2D(uScene, vUv + vec2(-d1.x,  0.0 )).rgb);
  bloom += brightPass(texture2D(uScene, vUv + vec2( 0.0,  d1.y)).rgb);
  bloom += brightPass(texture2D(uScene, vUv + vec2( 0.0, -d1.y)).rgb);
  bloom += brightPass(texture2D(uScene, vUv + vec2( d2.x,  d2.y)).rgb) * 0.75;
  bloom += brightPass(texture2D(uScene, vUv + vec2(-d2.x,  d2.y)).rgb) * 0.75;
  bloom += brightPass(texture2D(uScene, vUv + vec2( d2.x, -d2.y)).rgb) * 0.75;
  bloom += brightPass(texture2D(uScene, vUv + vec2(-d2.x, -d2.y)).rgb) * 0.75;
  bloom /= 7.0;

  vec3 col = base + bloom * 0.34;

  // Cohesive golden-hour cinematic color grading (warm golden highlights, rich twilight shadows)
  col = acesTone(col * 1.12);
  col = pow(col, vec3(0.97, 0.99, 1.02));
  float lum = dot(col, vec3(0.299, 0.587, 0.114));
  col = mix(vec3(lum), col, 1.10);

  // Subtle photographic lens vignette around edges
  vec2 dv = vUv - 0.5;
  float vig = 1.0 - dot(dv, dv) * 0.42;
  col *= clamp(vig, 0.72, 1.0);

  gl_FragColor = vec4(col, 1.0);
}`;

function computeNormalMat3(m) {
  return new Float32Array([m[0], m[1], m[2], m[4], m[5], m[6], m[8], m[9], m[10]]);
}

function buildWaterPlane() {
  const s = WORLD_HALF * 1.35;
  const y = SEA_LEVEL;
  return new Float32Array([-s, y, -s, -s, y, s, s, y, s, -s, y, -s, s, y, s, s, y, -s]);
}

export function createRenderer(canvas) {
  const gl = canvas.getContext('webgl', {
    antialias: true,
    alpha: false,
    preserveDrawingBuffer: true,
  });
  if (!gl) {
    throw new Error('WebGL not available in this browser');
  }
  gl.getExtension('OES_element_index_uint');

  const skyProg = createProgram(gl, SKY_VS, SKY_FS);
  const terrainProg = createProgram(gl, TERRAIN_VS, TERRAIN_FS);
  const litProg = createProgram(gl, LIT_VS, LIT_FS);
  const waterProg = createProgram(gl, WATER_VS, WATER_FS);
  const cloudProg = createProgram(gl, CLOUD_VS, CLOUD_FS);
  const propProg = createProgram(gl, PROP_VS, PROP_FS);
  const glowProg = createProgram(gl, GLOW_VS, GLOW_FS);
  const postProg = createProgram(gl, POST_VS, POST_FS);

  // Fullscreen / billboard quad buffer
  const quadBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);

  const waterBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, waterBuf);
  gl.bufferData(gl.ARRAY_BUFFER, buildWaterPlane(), gl.STATIC_DRAW);

  const dynPosBuf = gl.createBuffer();
  const dynNormBuf = gl.createBuffer();
  const dynColBuf = gl.createBuffer();

  // Offscreen framebuffer for golden bloom & filmic post-processing
  const fbo = gl.createFramebuffer();
  const fboTex = gl.createTexture();
  const fboDepth = gl.createRenderbuffer();
  let fboW = 0;
  let fboH = 0;
  let fboReady = false;

  function ensureFramebuffer(w, h) {
    if (fboW === w && fboH === h) return;
    fboW = w;
    fboH = h;
    gl.bindTexture(gl.TEXTURE_2D, fboTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    gl.bindRenderbuffer(gl.RENDERBUFFER, fboDepth);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, w, h);

    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, fboTex, 0);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, fboDepth);
    fboReady = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  // Static world & aircraft meshes
  const terrainMesh = uploadMesh(gl, buildTerrainMesh(224));
  const landmarksMesh = uploadMesh(gl, buildLandmarksMesh());
  const rawAircraft = buildAircraftMeshes();
  const aircraftMeshes = {
    airframe: uploadMesh(gl, rawAircraft.airframe),
    canopy: uploadMesh(gl, rawAircraft.canopy),
    aileronL: uploadMesh(gl, rawAircraft.aileronL),
    aileronR: uploadMesh(gl, rawAircraft.aileronR),
    elevator: uploadMesh(gl, rawAircraft.elevator),
    rudder: uploadMesh(gl, rawAircraft.rudder),
    spinner: uploadMesh(gl, rawAircraft.spinner),
    propeller: uploadMesh(gl, rawAircraft.propeller),
    gear: uploadMesh(gl, rawAircraft.gear),
  };
  const ringMesh = uploadMesh(gl, buildRingMesh(1.0, 0.082, 32, 10));
  const sphereMesh = uploadMesh(gl, buildSphereMesh(7, 11));
  const cloudPuffs = buildCloudLayers();

  const camera = {
    mode: 'chase',
    pos: [0, 80, 560],
    target: [0, 75, 500],
    up: [0, 1, 0],
    initialized: false,
    locked: false,
    viewProj: mat4Identity(),
  };

  // Soft wispy smoke & spark particles
  const particles = [];

  function spawnParticles(pos, count, opts = {}) {
    for (let i = 0; i < count; i++) {
      const spread = opts.spread ?? 6;
      particles.push({
        pos: [
          pos[0] + (Math.random() - 0.5) * spread * 0.4,
          pos[1] + (Math.random() - 0.5) * spread * 0.3,
          pos[2] + (Math.random() - 0.5) * spread * 0.4,
        ],
        vel: [
          (opts.baseVel?.[0] ?? 0) + (Math.random() - 0.5) * spread,
          (opts.baseVel?.[1] ?? 1.2) + Math.random() * spread * 0.45,
          (opts.baseVel?.[2] ?? 0) + (Math.random() - 0.5) * spread,
        ],
        color: opts.color ?? [0.95, 0.92, 0.88],
        size: (opts.size ?? 1.8) * (0.75 + Math.random() * 0.55),
        life: opts.life ?? 1.1,
        maxLife: opts.life ?? 1.1,
        emissive: opts.emissive ?? 0.3,
        seed: Math.random() * 40,
      });
    }
  }

  function updateParticles(dt) {
    if (dt <= 0) return;
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        particles.splice(i, 1);
        continue;
      }
      p.pos[0] += p.vel[0] * dt;
      p.pos[1] += p.vel[1] * dt;
      p.pos[2] += p.vel[2] * dt;
      p.vel[0] *= 0.96;
      p.vel[1] *= 0.97;
      p.vel[2] *= 0.96;
      p.size += dt * 1.1;
    }
  }

  // Cached uniform/attribute locations
  const tLoc = {
    aPos: gl.getAttribLocation(terrainProg, 'aPos'),
    aNormal: gl.getAttribLocation(terrainProg, 'aNormal'),
    aColor: gl.getAttribLocation(terrainProg, 'aColor'),
    uViewProj: gl.getUniformLocation(terrainProg, 'uViewProj'),
    uCamPos: gl.getUniformLocation(terrainProg, 'uCamPos'),
    uSunDir: gl.getUniformLocation(terrainProg, 'uSunDir'),
  };

  const litLoc = {
    aPos: gl.getAttribLocation(litProg, 'aPos'),
    aNormal: gl.getAttribLocation(litProg, 'aNormal'),
    aColor: gl.getAttribLocation(litProg, 'aColor'),
    uModel: gl.getUniformLocation(litProg, 'uModel'),
    uViewProj: gl.getUniformLocation(litProg, 'uViewProj'),
    uNormalMat: gl.getUniformLocation(litProg, 'uNormalMat'),
    uCamPos: gl.getUniformLocation(litProg, 'uCamPos'),
    uSunDir: gl.getUniformLocation(litProg, 'uSunDir'),
    uTint: gl.getUniformLocation(litProg, 'uTint'),
    uEmissive: gl.getUniformLocation(litProg, 'uEmissive'),
    uAlpha: gl.getUniformLocation(litProg, 'uAlpha'),
    uSpecular: gl.getUniformLocation(litProg, 'uSpecular'),
    uMatMode: gl.getUniformLocation(litProg, 'uMatMode'),
    uTime: gl.getUniformLocation(litProg, 'uTime'),
  };

  const cloudLoc = {
    aCorner: gl.getAttribLocation(cloudProg, 'aCorner'),
    uViewProj: gl.getUniformLocation(cloudProg, 'uViewProj'),
    uCenter: gl.getUniformLocation(cloudProg, 'uCenter'),
    uCamRight: gl.getUniformLocation(cloudProg, 'uCamRight'),
    uCamUp: gl.getUniformLocation(cloudProg, 'uCamUp'),
    uSize: gl.getUniformLocation(cloudProg, 'uSize'),
    uCamPos: gl.getUniformLocation(cloudProg, 'uCamPos'),
    uSunDir: gl.getUniformLocation(cloudProg, 'uSunDir'),
    uSeed: gl.getUniformLocation(cloudProg, 'uSeed'),
    uOpacity: gl.getUniformLocation(cloudProg, 'uOpacity'),
    uKind: gl.getUniformLocation(cloudProg, 'uKind'),
    uSmokeColor: gl.getUniformLocation(cloudProg, 'uSmokeColor'),
  };

  const glowLoc = {
    aCorner: gl.getAttribLocation(glowProg, 'aCorner'),
    uViewProj: gl.getUniformLocation(glowProg, 'uViewProj'),
    uCenter: gl.getUniformLocation(glowProg, 'uCenter'),
    uCamRight: gl.getUniformLocation(glowProg, 'uCamRight'),
    uCamUp: gl.getUniformLocation(glowProg, 'uCamUp'),
    uSize: gl.getUniformLocation(glowProg, 'uSize'),
    uColor: gl.getUniformLocation(glowProg, 'uColor'),
    uIntensity: gl.getUniformLocation(glowProg, 'uIntensity'),
  };

  function drawMesh(mesh, modelMat, opts = {}) {
    gl.bindBuffer(gl.ARRAY_BUFFER, mesh.posBuf);
    gl.enableVertexAttribArray(litLoc.aPos);
    gl.vertexAttribPointer(litLoc.aPos, 3, gl.FLOAT, false, 0, 0);

    gl.bindBuffer(gl.ARRAY_BUFFER, mesh.normBuf);
    gl.enableVertexAttribArray(litLoc.aNormal);
    gl.vertexAttribPointer(litLoc.aNormal, 3, gl.FLOAT, false, 0, 0);

    gl.bindBuffer(gl.ARRAY_BUFFER, mesh.colBuf);
    gl.enableVertexAttribArray(litLoc.aColor);
    gl.vertexAttribPointer(litLoc.aColor, 3, gl.FLOAT, false, 0, 0);

    gl.uniformMatrix4fv(litLoc.uModel, false, modelMat);
    gl.uniformMatrix3fv(litLoc.uNormalMat, false, computeNormalMat3(modelMat));
    const tint = opts.tint ?? [1, 1, 1];
    gl.uniform3f(litLoc.uTint, tint[0], tint[1], tint[2]);
    gl.uniform1f(litLoc.uEmissive, opts.emissive ?? 0.0);
    gl.uniform1f(litLoc.uAlpha, opts.alpha ?? 1.0);
    gl.uniform1f(litLoc.uSpecular, opts.specular ?? 0.14);
    gl.uniform1f(litLoc.uMatMode, opts.matMode ?? 0.0);

    if (mesh.idxBuf) {
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, mesh.idxBuf);
      gl.drawElements(gl.TRIANGLES, mesh.count, mesh.indexType, 0);
    } else {
      gl.drawArrays(gl.TRIANGLES, 0, mesh.count);
    }
  }

  function drawRibbonTrail(points, width, color, alpha, rightVec) {
    if (points.length < 2) return;
    const pos = [];
    const norm = [];
    const col = [];
    for (let i = 0; i < points.length - 1; i++) {
      const p0 = points[i];
      const p1 = points[i + 1];
      const t = i / (points.length - 1);
      const hw = width * (0.10 + 0.90 * t);
      const ox = rightVec[0] * hw;
      const oy = rightVec[1] * hw;
      const oz = rightVec[2] * hw;
      const a = [p0[0] - ox, p0[1] - oy, p0[2] - oz];
      const b = [p0[0] + ox, p0[1] + oy, p0[2] + oz];
      const c = [p1[0] + ox, p1[1] + oy, p1[2] + oz];
      const d = [p1[0] - ox, p1[1] - oy, p1[2] - oz];
      const push = (pt) => {
        pos.push(pt[0], pt[1], pt[2]);
        norm.push(0, 1, 0);
        col.push(color[0], color[1], color[2]);
      };
      push(a); push(b); push(c);
      push(a); push(c); push(d);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, dynPosBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(pos), gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(litLoc.aPos);
    gl.vertexAttribPointer(litLoc.aPos, 3, gl.FLOAT, false, 0, 0);

    gl.bindBuffer(gl.ARRAY_BUFFER, dynNormBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(norm), gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(litLoc.aNormal);
    gl.vertexAttribPointer(litLoc.aNormal, 3, gl.FLOAT, false, 0, 0);

    gl.bindBuffer(gl.ARRAY_BUFFER, dynColBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(col), gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(litLoc.aColor);
    gl.vertexAttribPointer(litLoc.aColor, 3, gl.FLOAT, false, 0, 0);

    const id = mat4Identity();
    gl.uniformMatrix4fv(litLoc.uModel, false, id);
    gl.uniformMatrix3fv(litLoc.uNormalMat, false, computeNormalMat3(id));
    gl.uniform3f(litLoc.uTint, 1, 1, 1);
    gl.uniform1f(litLoc.uEmissive, 0.85);
    gl.uniform1f(litLoc.uAlpha, alpha);
    gl.uniform1f(litLoc.uSpecular, 0.0);
    gl.uniform1f(litLoc.uMatMode, 0.0);
    gl.drawArrays(gl.TRIANGLES, 0, pos.length / 3);
  }

  function snapCamera(ac) {
    camera.initialized = false;
    updateCamera(ac, 0.016);
  }

  function updateCamera(ac, dt) {
    if (camera.locked) return;
    if (camera.mode === 'cockpit') {
      const eye = add3(add3(ac.pos, scale3(ac.up, 1.04)), scale3(ac.forward, 0.65));
      const look = add3(eye, scale3(ac.forward, 120));
      camera.pos = eye;
      camera.target = look;
      camera.up = [...ac.up];
      camera.initialized = true;
      return;
    }

    const chaseDist = 17.0 + clamp((ac.airspeed - 55) * 0.055, -1.5, 3.2);
    const chaseUp = 4.5;
    const worldUpBlend = norm3([
      ac.up[0] * 0.32,
      ac.up[1] * 0.32 + 0.68,
      ac.up[2] * 0.32,
    ]);
    const desiredPos = add3(
      sub3(ac.pos, scale3(ac.forward, chaseDist)),
      scale3(worldUpBlend, chaseUp),
    );
    const desiredTarget = add3(ac.pos, add3(scale3(ac.forward, 26), scale3(worldUpBlend, 1.4)));

    if (!camera.initialized) {
      camera.pos = desiredPos;
      camera.target = desiredTarget;
      camera.up = worldUpBlend;
      camera.initialized = true;
    } else {
      const kPos = 9.5;
      const kTgt = 13.0;
      camera.pos = [
        damp(camera.pos[0], desiredPos[0], kPos, dt),
        damp(camera.pos[1], desiredPos[1], kPos, dt),
        damp(camera.pos[2], desiredPos[2], kPos, dt),
      ];
      camera.target = [
        damp(camera.target[0], desiredTarget[0], kTgt, dt),
        damp(camera.target[1], desiredTarget[1], kTgt, dt),
        damp(camera.target[2], desiredTarget[2], kTgt, dt),
      ];
      camera.up = norm3([
        damp(camera.up[0], worldUpBlend[0], 6.5, dt),
        damp(camera.up[1], worldUpBlend[1], 6.5, dt),
        damp(camera.up[2], worldUpBlend[2], 6.5, dt),
      ]);
    }
  }

  function render(ac, mission, timeSec, dt) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.floor(canvas.clientWidth * dpr));
    const h = Math.max(1, Math.floor(canvas.clientHeight * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    ensureFramebuffer(w, h);

    updateParticles(dt);
    updateCamera(ac, dt);

    if (ac.hull < 45 && ac.status === 'flying' && dt > 0 && Math.random() < 0.35) {
      spawnParticles(sub3(ac.pos, scale3(ac.forward, 2.2)), 1, {
        color: ac.hull < 22 ? [0.22, 0.20, 0.19] : [0.58, 0.56, 0.54],
        size: 1.5,
        spread: 2.0,
        life: 0.9,
        emissive: 0.08,
      });
    }

    // Bind offscreen scene framebuffer when ready (for bloom + ACES filmic grading + vignette)
    gl.bindFramebuffer(gl.FRAMEBUFFER, fboReady ? fbo : null);
    gl.viewport(0, 0, w, h);
    gl.clearColor(0.24, 0.28, 0.42, 1.0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    const aspect = w / h;
    const baseFov = camera.mode === 'cockpit' ? 66 : 58 + clamp((ac.airspeed - 55) * 0.16, -4, 10);
    const fovRad = (baseFov * Math.PI) / 180;
    const proj = mat4Perspective(fovRad, aspect, 0.45, 7600);
    const view = mat4LookAt(camera.pos, camera.target, camera.up);
    const viewProj = mat4Multiply(proj, view);
    camera.viewProj = viewProj;

    const camForward = norm3(sub3(camera.target, camera.pos));
    const camRight = norm3([
      camForward[1] * camera.up[2] - camForward[2] * camera.up[1],
      camForward[2] * camera.up[0] - camForward[0] * camera.up[2],
      camForward[0] * camera.up[1] - camForward[1] * camera.up[0],
    ]);
    const camUp = [
      camRight[1] * camForward[2] - camRight[2] * camForward[1],
      camRight[2] * camForward[0] - camRight[0] * camForward[2],
      camRight[0] * camForward[1] - camRight[1] * camForward[0],
    ];

    // 1. Sunset Sky Dome + Painted Volumetric Cloud Deck
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.useProgram(skyProg);
    const skyPosLoc = gl.getAttribLocation(skyProg, 'aPos');
    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
    gl.enableVertexAttribArray(skyPosLoc);
    gl.vertexAttribPointer(skyPosLoc, 2, gl.FLOAT, false, 0, 0);
    gl.uniform3fv(gl.getUniformLocation(skyProg, 'uCamRight'), camRight);
    gl.uniform3fv(gl.getUniformLocation(skyProg, 'uCamUp'), camUp);
    gl.uniform3fv(gl.getUniformLocation(skyProg, 'uCamForward'), camForward);
    gl.uniform1f(gl.getUniformLocation(skyProg, 'uTanHalfFov'), Math.tan(fovRad * 0.5));
    gl.uniform1f(gl.getUniformLocation(skyProg, 'uAspect'), aspect);
    gl.uniform3fv(gl.getUniformLocation(skyProg, 'uSunDir'), SUN_DIR);
    gl.uniform1f(gl.getUniformLocation(skyProg, 'uTime'), timeSec);
    gl.drawArrays(gl.TRIANGLES, 0, 6);

    // 2. Per-Pixel Bump-Mapped Alpine Terrain
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.useProgram(terrainProg);
    gl.uniformMatrix4fv(tLoc.uViewProj, false, viewProj);
    gl.uniform3fv(tLoc.uCamPos, camera.pos);
    gl.uniform3fv(tLoc.uSunDir, SUN_DIR);

    gl.bindBuffer(gl.ARRAY_BUFFER, terrainMesh.posBuf);
    gl.enableVertexAttribArray(tLoc.aPos);
    gl.vertexAttribPointer(tLoc.aPos, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, terrainMesh.normBuf);
    gl.enableVertexAttribArray(tLoc.aNormal);
    gl.vertexAttribPointer(tLoc.aNormal, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, terrainMesh.colBuf);
    gl.enableVertexAttribArray(tLoc.aColor);
    gl.vertexAttribPointer(tLoc.aColor, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, terrainMesh.idxBuf);
    gl.drawElements(gl.TRIANGLES, terrainMesh.count, terrainMesh.indexType, 0);

    // 3. Airfield Landmarks, Pine Forests & Crestline K-7 Aircraft (PBR Specular + Glass Canopy)
    gl.useProgram(litProg);
    gl.uniformMatrix4fv(litLoc.uViewProj, false, viewProj);
    gl.uniform3fv(litLoc.uCamPos, camera.pos);
    gl.uniform3fv(litLoc.uSunDir, SUN_DIR);
    gl.uniform1f(litLoc.uTime, timeSec);

    const identity = mat4Identity();
    drawMesh(landmarksMesh, identity, { specular: 0.22, matMode: 0.0 });

    // Collect additive light halos for bloom glow pass
    const glowSprites = [];
    const papi = computePapiLights(ac.pos);
    for (let i = 0; i < 4; i++) {
      const px = RUNWAY.papiPos[0] - i * 4.4;
      const py = RUNWAY.papiPos[1] + 0.8;
      const pz = RUNWAY.papiPos[2];
      const col = papi[i] ? [1.0, 0.96, 0.86] : [1.0, 0.18, 0.12];
      const m = mat4Multiply(mat4Translate(px, py, pz), mat4Scale(1.1, 1.1, 1.1));
      drawMesh(sphereMesh, m, { tint: col, emissive: 0.98 });
      glowSprites.push({ pos: [px, py, pz], size: 6.2, color: col, intensity: 0.95 });
    }
    for (const side of [-1, 1]) {
      const ex = side * (RUNWAY.width * 0.5 + 2.2);
      for (let z = RUNWAY.southZ; z >= RUNWAY.northZ; z -= 60) {
        const isThresh = z === RUNWAY.southZ;
        const isEnd = z <= RUNWAY.northZ + 5;
        const col = isThresh ? [0.22, 1.0, 0.54] : isEnd ? [1.0, 0.26, 0.18] : [1.0, 0.90, 0.66];
        const m = mat4Multiply(mat4Translate(ex, RUNWAY.elevation + 0.85, z), mat4Scale(0.85, 0.85, 0.85));
        drawMesh(sphereMesh, m, { tint: col, emissive: 0.95 });
        glowSprites.push({ pos: [ex, RUNWAY.elevation + 0.9, z], size: isThresh ? 5.6 : 4.2, color: col, intensity: 0.72 });
      }
    }
    // Control tower aviation beacon + Beacon Point lighthouse golden lantern glow
    const towerBeacon = [72, RUNWAY.elevation + 33.4, 875];
    glowSprites.push({ pos: towerBeacon, size: 7.5, color: [1.0, 0.24, 0.16], intensity: 0.75 + 0.25 * Math.sin(timeSec * 4.5) });
    const lhGlow = 0.82 + 0.18 * Math.sin(timeSec * 3.2);
    const lhPos = [LIGHTHOUSE_POS[0], LIGHTHOUSE_POS[1] + 35, LIGHTHOUSE_POS[2]];
    drawMesh(sphereMesh, mat4Multiply(mat4Translate(lhPos[0], lhPos[1], lhPos[2]), mat4Scale(3.2 * lhGlow, 3.2 * lhGlow, 3.2 * lhGlow)), {
      tint: [1.0, 0.88, 0.44], emissive: 0.98,
    });
    glowSprites.push({ pos: lhPos, size: 28 * lhGlow, color: [1.0, 0.82, 0.40], intensity: 0.85 });

    // Crestline K-7 Aircraft
    const acModelMat = mat4FromBasis(ac.pos, ac.right, ac.up, ac.forward);
    const localToWorld = (lx, ly, lz) => [
      acModelMat[0] * lx + acModelMat[4] * ly + acModelMat[8] * lz + acModelMat[12],
      acModelMat[1] * lx + acModelMat[5] * ly + acModelMat[9] * lz + acModelMat[13],
      acModelMat[2] * lx + acModelMat[6] * ly + acModelMat[10] * lz + acModelMat[14],
    ];

    if (camera.mode === 'chase') {
      drawMesh(aircraftMeshes.airframe, acModelMat, { matMode: 1.0 });
      drawMesh(aircraftMeshes.canopy, acModelMat, { matMode: 2.0 });

      const aDeflect = ac.controlSurfaces.aileron * 0.42;
      const mAilL = mat4Multiply(acModelMat, mat4Multiply(mat4Translate(-3.3, 0.36, 0.54), mat4RotateX(-aDeflect)));
      const mAilR = mat4Multiply(acModelMat, mat4Multiply(mat4Translate(3.3, 0.36, 0.54), mat4RotateX(aDeflect)));
      drawMesh(aircraftMeshes.aileronL, mAilL, { matMode: 1.0 });
      drawMesh(aircraftMeshes.aileronR, mAilR, { matMode: 1.0 });

      const eDeflect = ac.controlSurfaces.elevator * 0.42;
      const mElev = mat4Multiply(acModelMat, mat4Multiply(mat4Translate(0, 0.32, 3.96), mat4RotateX(-eDeflect)));
      drawMesh(aircraftMeshes.elevator, mElev, { matMode: 1.0 });

      const rDeflect = ac.controlSurfaces.rudder * 0.38;
      const mRud = mat4Multiply(acModelMat, mat4Multiply(mat4Translate(0, 0.42, 3.95), mat4RotateY(rDeflect)));
      drawMesh(aircraftMeshes.rudder, mRud, { matMode: 1.0 });

      if (ac.gear > 0.04) {
        const gLift = (1 - ac.gear) * 0.88;
        const mGear = mat4Multiply(acModelMat, mat4Multiply(mat4Translate(0, gLift, 0), mat4Scale(1, ac.gear, 1)));
        drawMesh(aircraftMeshes.gear, mGear, { matMode: 1.0 });
      }

      // Crisp wingtip nav beacons + tail strobe + engine exhaust glow halos
      const strobe = Math.sin(timeSec * 8.5) > 0.55 ? 1.18 : 0.85;
      const navSpecs = [
        { p: [-5.78, 0.46, -0.35], c: [1.0, 0.18, 0.12], r: 0.15, gSize: 1.05, gi: 0.82 },
        { p: [5.78, 0.46, -0.35], c: [0.16, 1.0, 0.44], r: 0.15, gSize: 1.05, gi: 0.82 },
        { p: [0, 2.20, 4.06], c: [1.0, 0.98, 0.92], r: 0.11 * strobe, gSize: 0.58 * strobe, gi: 0.58 },
      ];
      for (const nl of navSpecs) {
        const mNav = mat4Multiply(acModelMat, mat4Multiply(mat4Translate(nl.p[0], nl.p[1], nl.p[2]), mat4Scale(nl.r, nl.r, nl.r)));
        drawMesh(sphereMesh, mNav, { tint: nl.c, emissive: 0.98 });
        glowSprites.push({ pos: localToWorld(nl.p[0], nl.p[1], nl.p[2]), size: nl.gSize, color: nl.c, intensity: nl.gi });
      }

      if (ac.throttle > 0.45 && ac.fuel > 0) {
        const glow = (ac.throttle - 0.45) / 0.55;
        for (const side of [-1, 1]) {
          glowSprites.push({
            pos: localToWorld(side * 0.46, -0.36, -1.98),
            size: 0.72 + glow * 0.45,
            color: [1.0, 0.58, 0.18],
            intensity: 0.45 + glow * 0.35,
          });
        }
      }
    }

    // Polished Metallic Spinner always visible; solid blades yield smoothly to motion-blur disc above idle RPM
    const rpmNorm = clamp(ac.rpm / 2600, 0, 1);
    const mProp = mat4Multiply(acModelMat, mat4Multiply(mat4Translate(0, 0.02, -4.25), mat4RotateZ(ac.propAngle)));
    drawMesh(aircraftMeshes.spinner, mProp, { matMode: 1.0 });
    if (rpmNorm < 0.38) {
      drawMesh(aircraftMeshes.propeller, mProp, { matMode: 1.0 });
    }

    // 4. Translucent Fresnel Sunset Water Surface
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(waterProg);
    const wPosLoc = gl.getAttribLocation(waterProg, 'aPos');
    gl.bindBuffer(gl.ARRAY_BUFFER, waterBuf);
    gl.enableVertexAttribArray(wPosLoc);
    gl.vertexAttribPointer(wPosLoc, 3, gl.FLOAT, false, 0, 0);
    gl.uniformMatrix4fv(gl.getUniformLocation(waterProg, 'uViewProj'), false, viewProj);
    gl.uniform3fv(gl.getUniformLocation(waterProg, 'uCamPos'), camera.pos);
    gl.uniform3fv(gl.getUniformLocation(waterProg, 'uSunDir'), SUN_DIR);
    gl.uniform1f(gl.getUniformLocation(waterProg, 'uTime'), timeSec);
    gl.drawArrays(gl.TRIANGLES, 0, 6);

    // 5. Glowing 3D Target Rings & Wingtip Trails
    gl.useProgram(litProg);
    gl.uniformMatrix4fv(litLoc.uViewProj, false, viewProj);
    gl.uniform3fv(litLoc.uCamPos, camera.pos);
    gl.uniform3fv(litLoc.uSunDir, SUN_DIR);
    gl.uniform1f(litLoc.uTime, timeSec);

    for (let i = mission.activeIndex; i < mission.rings.length; i++) {
      const ring = mission.rings[i];
      if (ring.passed) continue;
      const isActive = i === mission.activeIndex;
      const isNext = i === mission.activeIndex + 1;
      const isFuel = ring.type === 'fuel';

      const yaw = Math.atan2(ring.dir[0], -ring.dir[2]);
      const pulse = isActive ? 1.0 + 0.04 * Math.sin(timeSec * 5.2) : 1.0;
      const rScale = ring.radius * pulse;
      const rot = mat4RotateY(-yaw);
      const mRing = mat4Multiply(
        mat4Translate(ring.pos[0], ring.pos[1], ring.pos[2]),
        mat4Multiply(rot, mat4Scale(rScale, rScale, rScale)),
      );

      let tint;
      let alpha;
      if (isFuel) {
        tint = isActive ? [0.22, 1.0, 0.66] : [0.24, 0.88, 0.58];
        alpha = isActive ? 0.95 : 0.72;
      } else if (isActive) {
        tint = [0.26, 0.94, 1.0];
        alpha = 0.96;
      } else if (isNext) {
        tint = [1.0, 0.72, 0.24];
        alpha = 0.78;
      } else {
        tint = [0.96, 0.58, 0.26];
        alpha = 0.45;
      }
      drawMesh(ringMesh, mRing, { tint, alpha, matMode: 3.0 });

      if (isActive) {
        const mInner = mat4Multiply(
          mat4Translate(ring.pos[0], ring.pos[1], ring.pos[2]),
          mat4Multiply(rot, mat4Scale(rScale * 0.88, rScale * 0.88, rScale * 0.48)),
        );
        drawMesh(ringMesh, mInner, {
          tint: isFuel ? [0.85, 1.0, 0.92] : [1.0, 0.84, 0.36],
          alpha: 0.82,
          matMode: 3.0,
        });
        // Luminous center-aura halo for active target ring
        glowSprites.push({
          pos: ring.pos,
          size: rScale * 2.15,
          color: isFuel ? [0.22, 1.0, 0.64] : [0.34, 0.92, 1.0],
          intensity: 0.34,
        });
      }
    }

    // Translucent Spinning Propeller Motion-Blur Disc (visible in both Chase & Cockpit views!)
    gl.depthMask(false);
    if (rpmNorm > 0.12) {
      gl.useProgram(propProg);
      const pLoc = gl.getAttribLocation(propProg, 'aCorner');
      gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
      gl.enableVertexAttribArray(pLoc);
      gl.vertexAttribPointer(pLoc, 2, gl.FLOAT, false, 0, 0);
      const mDisc = mat4Multiply(acModelMat, mat4Translate(0, 0.02, -4.28));
      gl.uniformMatrix4fv(gl.getUniformLocation(propProg, 'uModel'), false, mDisc);
      gl.uniformMatrix4fv(gl.getUniformLocation(propProg, 'uViewProj'), false, viewProj);
      gl.uniform1f(gl.getUniformLocation(propProg, 'uRadius'), 1.48);
      gl.uniform1f(gl.getUniformLocation(propProg, 'uAngle'), ac.propAngle * 1.8);
      gl.uniform1f(gl.getUniformLocation(propProg, 'uRpmNorm'), rpmNorm);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    }

    // Crisp Wingtip Condensation Trails
    if (camera.mode === 'chase' && ac.airspeed > 34) {
      gl.useProgram(litProg);
      gl.uniformMatrix4fv(litLoc.uViewProj, false, viewProj);
      gl.uniform3fv(litLoc.uCamPos, camera.pos);
      gl.uniform3fv(litLoc.uSunDir, SUN_DIR);
      const trailAlpha = clamp((ac.airspeed - 34) / 62, 0.10, 0.32) * (1 + Math.max(0, ac.gForce - 1.4) * 0.25);
      drawRibbonTrail(ac.trailLeft, 0.085, [1.0, 0.96, 0.90], clamp(trailAlpha, 0, 0.42), ac.right);
      drawRibbonTrail(ac.trailRight, 0.085, [1.0, 0.96, 0.90], clamp(trailAlpha, 0, 0.42), ac.right);
    }

    // 6. Soft Volumetric FBM 3D Clouds, Distant Valley Cloud-Sea & Wispy Smoke Particles (depth-sorted)
    gl.useProgram(cloudProg);
    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
    gl.enableVertexAttribArray(cloudLoc.aCorner);
    gl.vertexAttribPointer(cloudLoc.aCorner, 2, gl.FLOAT, false, 0, 0);
    gl.uniformMatrix4fv(cloudLoc.uViewProj, false, viewProj);
    gl.uniform3fv(cloudLoc.uCamRight, camRight);
    gl.uniform3fv(cloudLoc.uCamUp, camUp);
    gl.uniform3fv(cloudLoc.uCamPos, camera.pos);
    gl.uniform3fv(cloudLoc.uSunDir, SUN_DIR);

    const billboards = [];
    for (let i = 0; i < cloudPuffs.length; i++) {
      const c = cloudPuffs[i];
      const cx = ((c.pos[0] + timeSec * c.drift + 2700) % 5400) - 2700;
      const pos = [cx, c.pos[1], c.pos[2]];
      billboards.push({
        pos, w: c.w, h: c.h, seed: c.seed, opacity: c.opacity, kind: c.kind,
        color: [1, 1, 1], dist: dist3(camera.pos, pos),
      });
    }
    for (let i = 0; i < particles.length; i++) {
      const p = particles[i];
      const fade = clamp(p.life / p.maxLife, 0, 1);
      billboards.push({
        pos: p.pos, w: p.size * 2.2, h: p.size * 2.2, seed: p.seed,
        opacity: fade * 0.62, kind: 2, color: p.color, dist: dist3(camera.pos, p.pos),
      });
    }
    billboards.sort((a, b) => b.dist - a.dist);
    for (let i = 0; i < billboards.length; i++) {
      const b = billboards[i];
      gl.uniform3fv(cloudLoc.uCenter, b.pos);
      gl.uniform2f(cloudLoc.uSize, b.w * 0.5, b.h * 0.5);
      gl.uniform1f(cloudLoc.uSeed, b.seed);
      gl.uniform1f(cloudLoc.uOpacity, b.opacity);
      gl.uniform1f(cloudLoc.uKind, b.kind);
      gl.uniform3fv(cloudLoc.uSmokeColor, b.color);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    }

    // 7. Additive Radial Light Bloom Halos (Nav Beacons, PAPI, Runway, Lighthouse, Active Ring)
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
    gl.useProgram(glowProg);
    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
    gl.enableVertexAttribArray(glowLoc.aCorner);
    gl.vertexAttribPointer(glowLoc.aCorner, 2, gl.FLOAT, false, 0, 0);
    gl.uniformMatrix4fv(glowLoc.uViewProj, false, viewProj);
    gl.uniform3fv(glowLoc.uCamRight, camRight);
    gl.uniform3fv(glowLoc.uCamUp, camUp);
    for (let i = 0; i < glowSprites.length; i++) {
      const g = glowSprites[i];
      gl.uniform3fv(glowLoc.uCenter, g.pos);
      gl.uniform1f(glowLoc.uSize, g.size);
      gl.uniform3fv(glowLoc.uColor, g.color);
      gl.uniform1f(glowLoc.uIntensity, g.intensity);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    }

    gl.depthMask(true);
    gl.disable(gl.BLEND);

    // 8. Final Cinema Post-Processing Pass (Golden Bloom + ACES Tone Mapping + Subtle Vignette)
    if (fboReady) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, w, h);
      gl.disable(gl.DEPTH_TEST);
      gl.useProgram(postProg);
      const pPos = gl.getAttribLocation(postProg, 'aPos');
      gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
      gl.enableVertexAttribArray(pPos);
      gl.vertexAttribPointer(pPos, 2, gl.FLOAT, false, 0, 0);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, fboTex);
      gl.uniform1i(gl.getUniformLocation(postProg, 'uScene'), 0);
      gl.uniform2f(gl.getUniformLocation(postProg, 'uTexel'), 1.0 / w, 1.0 / h);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    }
  }

  return {
    camera,
    render,
    snapCamera,
    spawnParticles,
    getViewProj: () => camera.viewProj,
    getDistanceTo(pos) {
      return dist3(camera.pos, pos);
    },
  };
}
