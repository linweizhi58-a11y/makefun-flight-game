// Custom zero-dependency WebGL 3D renderer: sunset sky dome, alpine terrain, Fresnel river/bay water,
// layered volumetric clouds, Crestline K-7 aircraft with moving control surfaces, glowing rings & particles.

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

// Warm golden-hour sunset sun direction (low in West-Northwest)
const SUN_DIR = norm3([-0.74, 0.21, -0.64]);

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

function buildRingMesh(majorR = 1.0, tubeR = 0.082, segs = 28, sides = 8) {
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
      const stripe = i % 2 === 0 ? [1.0, 1.0, 1.0] : [0.82, 0.90, 1.0];

      const push = (p, n) => {
        pos.push(p[0], p[1], p[2]);
        norm.push(n[0], n[1], n[2]);
        col.push(stripe[0], stripe[1], stripe[2]);
      };
      push(p00, n00); push(p10, n10); push(p11, n11);
      push(p00, n00); push(p11, n11); push(p01, n01);
    }
  }
  return {
    positions: new Float32Array(pos),
    normals: new Float32Array(norm),
    colors: new Float32Array(col),
  };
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
      const push = (pt) => {
        pos.push(pt[0], pt[1], pt[2]);
        norm.push(pt[0], pt[1], pt[2]);
        col.push(1, 1, 1);
      };
      push(a); push(b); push(c);
      push(a); push(c); push(d);
    }
  }
  return {
    positions: new Float32Array(pos),
    normals: new Float32Array(norm),
    colors: new Float32Array(col),
  };
}

function buildCloudBank() {
  const clouds = [];
  let seed = 4242;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < 44; i++) {
    const cx = (rand() - 0.5) * 5200;
    const cz = -2600 + rand() * 4400;
    const cy = 430 + rand() * 310;
    const puffs = 3 + Math.floor(rand() * 3);
    for (let p = 0; p < puffs; p++) {
      clouds.push({
        pos: [cx + (rand() - 0.5) * 165, cy + (rand() - 0.5) * 32, cz + (rand() - 0.5) * 125],
        scale: [70 + rand() * 88, 22 + rand() * 24, 58 + rand() * 72],
        drift: 4.5 + rand() * 4.0,
      });
    }
  }
  return clouds;
}

// --- GLSL Shaders ---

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

void main() {
  vec3 dir = normalize(
    uCamForward
    + uCamRight * (vUv.x * uAspect * uTanHalfFov)
    + uCamUp * (vUv.y * uTanHalfFov)
  );

  float h = clamp(dir.y, -0.25, 1.0);
  // Sunset atmospheric palette: deep twilight zenith -> dusty rose-gold midsky -> luminous amber horizon
  vec3 zenith = vec3(0.09, 0.16, 0.34);
  vec3 midSky = vec3(0.32, 0.36, 0.52);
  vec3 horizon = vec3(0.95, 0.56, 0.32);
  vec3 nadir = vec3(0.24, 0.27, 0.35);

  vec3 col;
  if (h >= 0.0) {
    float t1 = smoothstep(0.0, 0.24, h);
    float t2 = smoothstep(0.18, 0.78, h);
    col = mix(horizon, midSky, t1);
    col = mix(col, zenith, t2);
  } else {
    col = mix(horizon * 0.86, nadir, smoothstep(0.0, -0.22, h));
  }

  float sunDot = max(dot(dir, uSunDir), 0.0);
  // Warm golden Mie scattering around the low sunset sun
  col += vec3(1.0, 0.55, 0.22) * pow(sunDot, 5.0) * 0.42;
  col += vec3(1.0, 0.80, 0.46) * pow(sunDot, 36.0) * 0.65;
  // Crisp solar disc
  float disc = smoothstep(0.9986, 0.99945, sunDot);
  col = mix(col, vec3(1.0, 0.96, 0.82), disc);

  // Subtle horizon golden band glow
  float hBand = exp(-abs(dir.y) * 14.0);
  col += vec3(0.98, 0.62, 0.34) * hBand * (0.16 + 0.25 * pow(sunDot, 2.0));

  gl_FragColor = vec4(col, 1.0);
}`;

const LIT_VS = `
attribute vec3 aPos;
attribute vec3 aNormal;
attribute vec3 aColor;
uniform mat4 uModel;
uniform mat4 uViewProj;
uniform mat3 uNormalMat;
varying vec3 vWorldPos;
varying vec3 vNormal;
varying vec3 vColor;

void main() {
  vec4 wp = uModel * vec4(aPos, 1.0);
  vWorldPos = wp.xyz;
  vNormal = normalize(uNormalMat * aNormal);
  vColor = aColor;
  gl_Position = uViewProj * wp;
}`;

const LIT_FS = `
precision highp float;
varying vec3 vWorldPos;
varying vec3 vNormal;
varying vec3 vColor;
uniform vec3 uCamPos;
uniform vec3 uSunDir;
uniform vec3 uTint;
uniform float uEmissive;
uniform float uAlpha;
uniform float uSpecular;
uniform float uTerrainDetail;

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

void main() {
  vec3 N = normalize(vNormal);
  vec3 V = normalize(uCamPos - vWorldPos);
  vec3 L = normalize(uSunDir);

  vec3 base = vColor * uTint;
  if (uTerrainDetail > 0.5) {
    // Procedural alpine rock strata, pine canopy grain, and sunlit snow sparkle
    float n1 = vnoise(vWorldPos.xz * 0.032);
    float n2 = vnoise(vWorldPos.xz * 0.14);
    float strata = sin(vWorldPos.y * 0.28 + n1 * 4.2) * 0.5 + 0.5;
    float slope = 1.0 - N.y;
    float rockMask = smoothstep(0.16, 0.42, slope);
    float snowMask = smoothstep(265.0, 355.0, vWorldPos.y) * (1.0 - rockMask * 0.65);

    base *= 0.88 + 0.24 * (n1 * 0.65 + n2 * 0.35);
    base = mix(base, base * (0.82 + 0.32 * strata), rockMask * 0.72);
    base = mix(base, vec3(0.95, 0.91, 0.92), snowMask * 0.85);
    // Subtle shoreline wet-sand band right above sea level
    float shore = 1.0 - smoothstep(0.0, 4.5, abs(vWorldPos.y - 1.4));
    base = mix(base, vec3(0.76, 0.65, 0.46), shore * 0.42);
  }

  float NdotL = max(dot(N, L), 0.0);
  float backLight = max(dot(N, -L), 0.0) * 0.18;

  // Sunset warm sun + cool twilight sky ambient + warm ground bounce
  vec3 sunCol = vec3(1.12, 0.80, 0.52);
  vec3 skyAmb = vec3(0.32, 0.40, 0.58);
  vec3 groundAmb = vec3(0.38, 0.25, 0.20);
  float hemi = N.y * 0.5 + 0.5;
  vec3 ambient = mix(groundAmb, skyAmb, hemi) * 0.82;

  vec3 H = normalize(L + V);
  float spec = pow(max(dot(N, H), 0.0), 34.0) * uSpecular;

  vec3 lit = base * (ambient + sunCol * (NdotL * 1.02 + backLight)) + sunCol * spec;
  lit = mix(lit, base * 1.20, uEmissive);

  // Atmospheric golden-rose horizon fog
  float dist = length(uCamPos - vWorldPos);
  float fogAmt = 1.0 - exp(-pow(dist * 0.000215, 1.55));
  fogAmt = clamp(fogAmt, 0.0, 0.90);
  float sunAlign = max(dot(-V, L), 0.0);
  vec3 fogCol = mix(vec3(0.56, 0.50, 0.60), vec3(0.97, 0.64, 0.39), pow(sunAlign, 2.2) * 0.84);

  vec3 finalCol = mix(lit, fogCol, fogAmt * (1.0 - uEmissive * 0.58));
  gl_FragColor = vec4(finalCol, uAlpha);
}`;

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

void main() {
  vec2 p = vWorldPos.xz;
  // Multi-directional animated capillary ripples
  float w1 = sin(p.x * 0.055 + uTime * 1.45) * cos(p.y * 0.048 - uTime * 1.12);
  float w2 = sin((p.x + p.y) * 0.095 - uTime * 2.15) * 0.55;
  float w3 = cos((p.x * 0.14 - p.y * 0.11) + uTime * 1.75) * 0.35;
  vec3 N = normalize(vec3((w1 + w2) * 0.075, 1.0, (w2 - w3) * 0.075));

  vec3 V = normalize(uCamPos - vWorldPos);
  vec3 L = normalize(uSunDir);

  float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.4);
  vec3 deepWater = vec3(0.06, 0.18, 0.29);
  vec3 skyReflect = mix(vec3(0.45, 0.42, 0.56), vec3(0.98, 0.62, 0.34), clamp(max(dot(reflect(-V, N), L), 0.0), 0.0, 1.0));
  vec3 col = mix(deepWater, skyReflect, clamp(0.22 + fresnel * 0.72, 0.0, 0.92));

  // Sparkling sunset sun-path shimmer across the water
  vec3 H = normalize(L + V);
  float glint = pow(max(dot(N, H), 0.0), 140.0) * 1.45;
  float sheen = pow(max(dot(N, H), 0.0), 22.0) * 0.34;
  col += vec3(1.0, 0.84, 0.52) * (glint + sheen);

  float dist = length(uCamPos - vWorldPos);
  float fogAmt = clamp(1.0 - exp(-pow(dist * 0.000235, 1.55)), 0.0, 0.92);
  float sunAlign = max(dot(-V, L), 0.0);
  vec3 fogCol = mix(vec3(0.56, 0.50, 0.58), vec3(0.96, 0.62, 0.38), pow(sunAlign, 2.2) * 0.82);

  gl_FragColor = vec4(mix(col, fogCol, fogAmt), 0.93);
}`;

function computeNormalMat3(m) {
  // Upper 3x3 inverse-transpose (for uniform scale / rigid transforms, upper 3x3 works cleanly)
  return new Float32Array([
    m[0], m[1], m[2],
    m[4], m[5], m[6],
    m[8], m[9], m[10],
  ]);
}

function buildWaterPlane() {
  const s = WORLD_HALF * 1.35;
  const y = SEA_LEVEL;
  return new Float32Array([
    -s, y, -s,
    -s, y, s,
    s, y, s,
    -s, y, -s,
    s, y, s,
    s, y, -s,
  ]);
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
  const litProg = createProgram(gl, LIT_VS, LIT_FS);
  const waterProg = createProgram(gl, WATER_VS, WATER_FS);

  // Fullscreen quad for sky
  const skyQuad = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, skyQuad);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);

  // Water plane
  const waterBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, waterBuf);
  gl.bufferData(gl.ARRAY_BUFFER, buildWaterPlane(), gl.STATIC_DRAW);

  // Dynamic trail / particle buffer
  const dynPosBuf = gl.createBuffer();
  const dynNormBuf = gl.createBuffer();
  const dynColBuf = gl.createBuffer();

  // Static world & aircraft meshes (higher 220x220 terrain grid for razor-clean riverbanks & peaks)
  const terrainMesh = uploadMesh(gl, buildTerrainMesh(220));
  const landmarksMesh = uploadMesh(gl, buildLandmarksMesh());
  const rawAircraft = buildAircraftMeshes();
  const aircraftMeshes = {
    airframe: uploadMesh(gl, rawAircraft.airframe),
    aileronL: uploadMesh(gl, rawAircraft.aileronL),
    aileronR: uploadMesh(gl, rawAircraft.aileronR),
    elevator: uploadMesh(gl, rawAircraft.elevator),
    rudder: uploadMesh(gl, rawAircraft.rudder),
    propeller: uploadMesh(gl, rawAircraft.propeller),
    gear: uploadMesh(gl, rawAircraft.gear),
  };
  const ringMesh = uploadMesh(gl, buildRingMesh(1.0, 0.085, 28, 8));
  const sphereMesh = uploadMesh(gl, buildSphereMesh(7, 11));
  const clouds = buildCloudBank();

  // Smooth spring-damped camera state
  const camera = {
    mode: 'chase', // 'chase' | 'cockpit'
    pos: [0, 80, 560],
    target: [0, 75, 500],
    up: [0, 1, 0],
    initialized: false,
    viewProj: mat4Identity(),
  };

  // Particle system for touchdown tire smoke, ring bursts, and damage smoke/sparks
  const particles = [];

  function spawnParticles(pos, count, opts = {}) {
    for (let i = 0; i < count; i++) {
      const spread = opts.spread ?? 6;
      particles.push({
        pos: [
          pos[0] + (Math.random() - 0.5) * spread * 0.4,
          pos[1] + (Math.random() - 0.5) * spread * 0.4,
          pos[2] + (Math.random() - 0.5) * spread * 0.4,
        ],
        vel: [
          (opts.baseVel?.[0] ?? 0) + (Math.random() - 0.5) * spread,
          (opts.baseVel?.[1] ?? 1.5) + Math.random() * spread * 0.6,
          (opts.baseVel?.[2] ?? 0) + (Math.random() - 0.5) * spread,
        ],
        color: opts.color ?? [0.95, 0.92, 0.88],
        size: (opts.size ?? 1.8) * (0.7 + Math.random() * 0.7),
        life: opts.life ?? 1.1,
        maxLife: opts.life ?? 1.1,
        emissive: opts.emissive ?? 0.3,
      });
    }
  }

  function updateParticles(dt) {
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
      p.size += dt * 1.4;
    }
  }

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
    uTerrainDetail: gl.getUniformLocation(litProg, 'uTerrainDetail'),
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
    gl.uniform1f(litLoc.uTerrainDetail, opts.terrainDetail ? 1.0 : 0.0);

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
      const hw = width * (0.12 + 0.88 * t);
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
    gl.uniform1f(litLoc.uEmissive, 0.78);
    gl.uniform1f(litLoc.uAlpha, alpha);
    gl.uniform1f(litLoc.uSpecular, 0.0);
    gl.uniform1f(litLoc.uTerrainDetail, 0.0);
    gl.drawArrays(gl.TRIANGLES, 0, pos.length / 3);
  }

  function snapCamera(ac) {
    camera.initialized = false;
    updateCamera(ac, 0.016);
  }

  function updateCamera(ac, dt) {
    if (camera.locked) return;
    if (camera.mode === 'cockpit') {
      // Eye inside bubble canopy looking over the nose cowl and spinning propeller
      const eye = add3(add3(ac.pos, scale3(ac.up, 1.04)), scale3(ac.forward, 0.65));
      const look = add3(eye, scale3(ac.forward, 120));
      camera.pos = eye;
      camera.target = look;
      camera.up = [...ac.up];
      camera.initialized = true;
      return;
    }

    // Smooth Chase Camera positioned behind & slightly above the Crestline K-7:
    // blends gently with horizon-up so banking looks dramatic yet the camera never fights the pilot
    const chaseDist = 17.5 + clamp((ac.airspeed - 55) * 0.06, -1.5, 3.5);
    const chaseUp = 4.6;
    const worldUpBlend = norm3([
      ac.up[0] * 0.32,
      ac.up[1] * 0.32 + 0.68,
      ac.up[2] * 0.32,
    ]);
    const desiredPos = add3(
      sub3(ac.pos, scale3(ac.forward, chaseDist)),
      scale3(worldUpBlend, chaseUp),
    );
    // Keep chase camera comfortably above terrain/water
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

    updateParticles(dt);
    updateCamera(ac, dt);

    // Emit damage smoke if hull is critically low
    if (ac.hull < 45 && ac.status === 'flying' && Math.random() < 0.35) {
      spawnParticles(sub3(ac.pos, scale3(ac.forward, 2.2)), 1, {
        color: ac.hull < 22 ? [0.22, 0.20, 0.19] : [0.58, 0.56, 0.54],
        size: 1.5,
        spread: 2.2,
        life: 0.9,
        emissive: 0.08,
      });
    }

    gl.viewport(0, 0, w, h);
    gl.clearColor(0.24, 0.28, 0.42, 1.0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    const aspect = w / h;
    const baseFov = camera.mode === 'cockpit' ? 66 : 58 + clamp((ac.airspeed - 55) * 0.16, -4, 10);
    const fovRad = (baseFov * Math.PI) / 180;
    const proj = mat4Perspective(fovRad, aspect, 0.45, 7200);
    const view = mat4LookAt(camera.pos, camera.target, camera.up);
    const viewProj = mat4Multiply(proj, view);
    camera.viewProj = viewProj;

    // Derive camera basis for sky dome shader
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

    // 1. Sky Dome (depth test off)
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.useProgram(skyProg);
    const skyPosLoc = gl.getAttribLocation(skyProg, 'aPos');
    gl.bindBuffer(gl.ARRAY_BUFFER, skyQuad);
    gl.enableVertexAttribArray(skyPosLoc);
    gl.vertexAttribPointer(skyPosLoc, 2, gl.FLOAT, false, 0, 0);
    gl.uniform3fv(gl.getUniformLocation(skyProg, 'uCamRight'), camRight);
    gl.uniform3fv(gl.getUniformLocation(skyProg, 'uCamUp'), camUp);
    gl.uniform3fv(gl.getUniformLocation(skyProg, 'uCamForward'), camForward);
    gl.uniform1f(gl.getUniformLocation(skyProg, 'uTanHalfFov'), Math.tan(fovRad * 0.5));
    gl.uniform1f(gl.getUniformLocation(skyProg, 'uAspect'), aspect);
    gl.uniform3fv(gl.getUniformLocation(skyProg, 'uSunDir'), SUN_DIR);
    gl.drawArrays(gl.TRIANGLES, 0, 6);

    // 2. Opaque 3D World (Terrain + Airfield Landmarks + Aircraft)
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.useProgram(litProg);
    gl.uniformMatrix4fv(litLoc.uViewProj, false, viewProj);
    gl.uniform3fv(litLoc.uCamPos, camera.pos);
    gl.uniform3fv(litLoc.uSunDir, SUN_DIR);

    const identity = mat4Identity();
    drawMesh(terrainMesh, identity, { specular: 0.10, terrainDetail: true });
    drawMesh(landmarksMesh, identity, { specular: 0.18 });

    // Glowing Airfield Runway Lights, PAPI Glideslope Lamps & Lighthouse Beacon
    const papi = computePapiLights(ac.pos);
    for (let i = 0; i < 4; i++) {
      const px = RUNWAY.papiPos[0] - i * 4.4;
      const py = RUNWAY.papiPos[1] + 0.8;
      const pz = RUNWAY.papiPos[2];
      const m = mat4Multiply(mat4Translate(px, py, pz), mat4Scale(1.25, 1.25, 1.25));
      drawMesh(sphereMesh, m, {
        tint: papi[i] ? [1.0, 0.98, 0.90] : [1.0, 0.20, 0.14],
        emissive: 0.96,
      });
    }
    // Runway threshold green/red & edge white beacons
    for (const side of [-1, 1]) {
      const ex = side * (RUNWAY.width * 0.5 + 2.2);
      for (let z = RUNWAY.southZ; z >= RUNWAY.northZ; z -= 60) {
        const isThresh = z === RUNWAY.southZ;
        const isEnd = z <= RUNWAY.northZ + 5;
        const col = isThresh ? [0.22, 1.0, 0.52] : isEnd ? [1.0, 0.26, 0.20] : [1.0, 0.92, 0.72];
        const m = mat4Multiply(mat4Translate(ex, RUNWAY.elevation + 0.85, z), mat4Scale(0.95, 0.95, 0.95));
        drawMesh(sphereMesh, m, { tint: col, emissive: 0.92 });
      }
    }
    // Lighthouse rotating warm beacon glow
    const lhGlow = 0.75 + 0.25 * Math.sin(timeSec * 3.2);
    const lhM = mat4Multiply(
      mat4Translate(LIGHTHOUSE_POS[0], LIGHTHOUSE_POS[1] + 35, LIGHTHOUSE_POS[2]),
      mat4Scale(3.6 * lhGlow, 3.6 * lhGlow, 3.6 * lhGlow),
    );
    drawMesh(sphereMesh, lhM, { tint: [1.0, 0.86, 0.42], emissive: 0.98 });

    // 3. Crestline K-7 Aircraft (drawn in Chase View; nose & prop also subtly visible in Cockpit View!)
    const acModelMat = mat4FromBasis(ac.pos, ac.right, ac.up, ac.forward);
    if (camera.mode === 'chase') {
      drawMesh(aircraftMeshes.airframe, acModelMat, { specular: 0.42 });

      // Hinged Ailerons
      const aDeflect = ac.controlSurfaces.aileron * 0.42;
      const mAilL = mat4Multiply(acModelMat, mat4Multiply(mat4Translate(-3.3, 0.36, 0.54), mat4RotateX(-aDeflect)));
      const mAilR = mat4Multiply(acModelMat, mat4Multiply(mat4Translate(3.3, 0.36, 0.54), mat4RotateX(aDeflect)));
      drawMesh(aircraftMeshes.aileronL, mAilL, { specular: 0.32 });
      drawMesh(aircraftMeshes.aileronR, mAilR, { specular: 0.32 });

      // Hinged Elevator & Rudder
      const eDeflect = ac.controlSurfaces.elevator * 0.42;
      const mElev = mat4Multiply(acModelMat, mat4Multiply(mat4Translate(0, 0.32, 3.96), mat4RotateX(-eDeflect)));
      drawMesh(aircraftMeshes.elevator, mElev, { specular: 0.32 });

      const rDeflect = ac.controlSurfaces.rudder * 0.38;
      const mRud = mat4Multiply(acModelMat, mat4Multiply(mat4Translate(0, 0.42, 3.95), mat4RotateY(rDeflect)));
      drawMesh(aircraftMeshes.rudder, mRud, { specular: 0.32 });

      // Retractable Landing Gear
      if (ac.gear > 0.04) {
        const gLift = (1 - ac.gear) * 0.88;
        const mGear = mat4Multiply(acModelMat, mat4Multiply(mat4Translate(0, gLift, 0), mat4Scale(1, ac.gear, 1)));
        drawMesh(aircraftMeshes.gear, mGear, { specular: 0.25 });
      }

      // Wingtip Navigation Lights & Strobe (lit aircraft instruments/beacons!)
      const strobe = Math.sin(timeSec * 8.5) > 0.65 ? 1.5 : 0.8;
      const navPoints = [
        { p: [-5.74, 0.46, -0.35], c: [1.0, 0.16, 0.12], s: 0.22 }, // Port Red
        { p: [5.74, 0.46, -0.35], c: [0.16, 1.0, 0.36], s: 0.22 },  // Starboard Green
        { p: [0, 2.18, 4.05], c: [1.0, 0.98, 0.92], s: 0.18 * strobe }, // Tail White Strobe
      ];
      for (const nl of navPoints) {
        const mNav = mat4Multiply(acModelMat, mat4Multiply(mat4Translate(nl.p[0], nl.p[1], nl.p[2]), mat4Scale(nl.s, nl.s, nl.s)));
        drawMesh(sphereMesh, mNav, { tint: nl.c, emissive: 0.98 });
      }

      // Engine exhaust warm glow when throttle > 0.55
      if (ac.throttle > 0.55 && ac.fuel > 0) {
        const glow = (ac.throttle - 0.55) / 0.45;
        for (const side of [-1, 1]) {
          const mEx = mat4Multiply(
            acModelMat,
            mat4Multiply(mat4Translate(side * 0.45, -0.36, -1.96), mat4Scale(0.14 + glow * 0.12, 0.14 + glow * 0.12, 0.35 + glow * 0.55)),
          );
          drawMesh(sphereMesh, mEx, { tint: [1.0, 0.58, 0.18], emissive: 0.98 });
        }
      }
    }

    // Spinning Propeller (drawn in both Chase and Cockpit views!)
    const mProp = mat4Multiply(acModelMat, mat4Multiply(mat4Translate(0, 0.02, -4.25), mat4RotateZ(ac.propAngle)));
    drawMesh(aircraftMeshes.propeller, mProp, { specular: 0.55 });

    // 4. Translucent Sunset Water Surface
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

    // 5. Layered Sunset Clouds, Glowing 3D Target Rings, Trails & Particles
    gl.useProgram(litProg);
    gl.uniformMatrix4fv(litLoc.uViewProj, false, viewProj);
    gl.uniform3fv(litLoc.uCamPos, camera.pos);
    gl.uniform3fv(litLoc.uSunDir, SUN_DIR);

    // Softly lit drifting 3D clouds
    gl.depthMask(false);
    for (let i = 0; i < clouds.length; i++) {
      const c = clouds[i];
      const cx = ((c.pos[0] + timeSec * c.drift + 2600) % 5200) - 2600;
      const mC = mat4Multiply(mat4Translate(cx, c.pos[1], c.pos[2]), mat4Scale(c.scale[0], c.scale[1], c.scale[2]));
      drawMesh(sphereMesh, mC, { tint: [1.0, 0.87, 0.78], emissive: 0.25, alpha: 0.62, specular: 0.0 });
    }
    gl.depthMask(true);

    // 3D Mission Target Rings (Active Ring pulses bright cyan-gold; upcoming rings glow amber/emerald)
    for (let i = mission.activeIndex; i < mission.rings.length; i++) {
      const ring = mission.rings[i];
      if (ring.passed) continue;
      const isActive = i === mission.activeIndex;
      const isNext = i === mission.activeIndex + 1;
      const isFuel = ring.type === 'fuel';

      const yaw = Math.atan2(ring.dir[0], -ring.dir[2]);
      const pulse = isActive ? 1.0 + 0.045 * Math.sin(timeSec * 5.2) : 1.0;
      const rScale = ring.radius * pulse;
      const rot = mat4RotateY(-yaw);
      const mRing = mat4Multiply(
        mat4Translate(ring.pos[0], ring.pos[1], ring.pos[2]),
        mat4Multiply(rot, mat4Scale(rScale, rScale, rScale)),
      );

      let tint;
      let alpha;
      let emissive;
      if (isFuel) {
        tint = isActive ? [0.22, 1.0, 0.62] : [0.24, 0.86, 0.56];
        alpha = isActive ? 0.96 : 0.72;
        emissive = isActive ? 0.88 : 0.68;
      } else if (isActive) {
        tint = [0.24, 0.94, 1.0];
        alpha = 0.96;
        emissive = 0.88;
      } else if (isNext) {
        tint = [1.0, 0.72, 0.24];
        alpha = 0.74;
        emissive = 0.70;
      } else {
        tint = [0.95, 0.58, 0.26];
        alpha = 0.42;
        emissive = 0.55;
      }
      drawMesh(ringMesh, mRing, { tint, emissive, alpha, specular: 0.4 });

      // Inner glowing accent ring on active gate for instant visual lock
      if (isActive) {
        const mInner = mat4Multiply(
          mat4Translate(ring.pos[0], ring.pos[1], ring.pos[2]),
          mat4Multiply(rot, mat4Scale(rScale * 0.86, rScale * 0.86, rScale * 0.5)),
        );
        drawMesh(ringMesh, mInner, {
          tint: isFuel ? [0.85, 1.0, 0.90] : [1.0, 0.84, 0.34],
          emissive: 0.95,
          alpha: 0.78,
        });
      }
    }

    // Wingtip Trails (crisp aerodynamic condensation ribbons in chase view)
    gl.depthMask(false);
    if (camera.mode === 'chase' && ac.airspeed > 34) {
      const trailAlpha = clamp((ac.airspeed - 34) / 60, 0.12, 0.36) * (1 + Math.max(0, ac.gForce - 1.4) * 0.25);
      drawRibbonTrail(ac.trailLeft, 0.095, [0.99, 0.96, 0.92], clamp(trailAlpha, 0, 0.44), ac.right);
      drawRibbonTrail(ac.trailRight, 0.095, [0.99, 0.96, 0.92], clamp(trailAlpha, 0, 0.44), ac.right);
    }

    // 3D Particles (tire smoke, ring sparks, damage smoke)
    for (const p of particles) {
      const fade = clamp(p.life / p.maxLife, 0, 1);
      const mP = mat4Multiply(mat4Translate(p.pos[0], p.pos[1], p.pos[2]), mat4Scale(p.size, p.size, p.size));
      drawMesh(sphereMesh, mP, { tint: p.color, emissive: p.emissive, alpha: fade * 0.78, specular: 0.0 });
    }
    gl.depthMask(true);
    gl.disable(gl.BLEND);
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
