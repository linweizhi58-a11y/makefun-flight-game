// High-performance WebGL 3D renderer with adaptive dynamic resolution scaling (60fps governor),
// unified Golden-Hour -> Dusk -> Night Ops lighting, volumetric headlight cones, and 3D crash debris.

import {
  add3, clamp, damp, dist3, mat4FromBasis, mat4Identity, mat4LookAt, mat4Multiply,
  mat4Perspective, mat4RotateX, mat4RotateY, mat4RotateZ, mat4Scale, mat4Translate,
  norm3, scale3, sub3,
} from './math.js';
import {
  LIGHTHOUSE_POS, RUNWAY, SEA_LEVEL, WORLD_HALF, buildLandmarksMesh, buildTerrainMesh,
} from './terrain.js';
import { buildAircraftMeshes } from './aircraftModel.js';
import { buildCockpitMeshes } from './cockpitModel.js';
import { computePapiLights } from './flightModel.js';
import {
  CLOUD_FS, CLOUD_VS, GLOW_FS, GLOW_VS, LIT_FS, LIT_VS, POST_FS, POST_VS,
  PROP_FS, PROP_VS, SKY_FS, SKY_VS, TERRAIN_FS, TERRAIN_VS, WATER_FS, WATER_VS,
  createNoiseTexture,
} from './shaders.js';

export const QUALITY_MODES = ['auto', 'ultra', 'fast'];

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

function buildSphereMesh(latBands = 7, lonBands = 10) {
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

function buildCloudBillboards() {
  const puffs = [];
  let seed = 4242;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  // 26 hero mid-altitude volumetric clouds (low overdraw, soft mipmapped FBM edges)
  for (let i = 0; i < 26; i++) {
    puffs.push({
      pos: [(rand() - 0.5) * 4800, 440 + rand() * 310, -2400 + rand() * 4100],
      w: 240 + rand() * 230,
      h: 74 + rand() * 64,
      drift: 3.5 + rand() * 4.0,
      seed: rand() * 50,
      opacity: 0.54 + rand() * 0.22,
      kind: 0,
    });
  }
  // 14 subtle hovering cloud-sea crest wisps in alpine passes
  for (let i = 0; i < 14; i++) {
    puffs.push({
      pos: [(rand() - 0.5) * 3400, 128 + rand() * 48, -2100 + rand() * 2200],
      w: 360 + rand() * 280,
      h: 64 + rand() * 44,
      drift: 1.5 + rand() * 2.0,
      seed: rand() * 90,
      opacity: 0.32 + rand() * 0.16,
      kind: 1,
    });
  }
  return puffs;
}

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
    powerPreference: 'high-performance',
  });
  if (!gl) {
    throw new Error('WebGL not available in this browser');
  }
  gl.getExtension('OES_element_index_uint');

  const noiseTex = createNoiseTexture(gl, 256);
  const skyProg = createProgram(gl, SKY_VS, SKY_FS);
  const terrainProg = createProgram(gl, TERRAIN_VS, TERRAIN_FS);
  const litProg = createProgram(gl, LIT_VS, LIT_FS);
  const waterProg = createProgram(gl, WATER_VS, WATER_FS);
  const cloudProg = createProgram(gl, CLOUD_VS, CLOUD_FS);
  const propProg = createProgram(gl, PROP_VS, PROP_FS);
  const glowProg = createProgram(gl, GLOW_VS, GLOW_FS);
  const postProg = createProgram(gl, POST_VS, POST_FS);

  const quadBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);

  const waterBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, waterBuf);
  gl.bufferData(gl.ARRAY_BUFFER, buildWaterPlane(), gl.STATIC_DRAW);

  const dynPosBuf = gl.createBuffer();
  const dynNormBuf = gl.createBuffer();
  const dynColBuf = gl.createBuffer();

  const fbo = gl.createFramebuffer();
  const fboTex = gl.createTexture();
  const fboDepth = gl.createRenderbuffer();
  let fboW = 0;
  let fboH = 0;
  let fboReady = false;

  // Adaptive FPS & Dynamic Resolution state
  const perf = {
    mode: 'auto', // 'auto' | 'ultra' | 'fast'
    scale: 1.0,
    emaDt: 0.0166,
    fps: 60,
    postEnabled: true,
    cloudBudget: 40,
  };

  function cycleQualityMode() {
    const idx = QUALITY_MODES.indexOf(perf.mode);
    perf.mode = QUALITY_MODES[(idx + 1) % QUALITY_MODES.length];
    if (perf.mode === 'ultra') {
      perf.scale = 1.0;
      perf.postEnabled = true;
      perf.cloudBudget = 40;
    } else if (perf.mode === 'fast') {
      perf.scale = 0.70;
      perf.postEnabled = false;
      perf.cloudBudget = 16;
    }
    return perf.mode;
  }

  function updatePerfGovernor(dt, forceUltra) {
    if (forceUltra) {
      perf.scale = 1.0;
      perf.postEnabled = true;
      perf.cloudBudget = 40;
      perf.fps = 60;
      return;
    }
    if (dt > 0.001 && dt < 0.25) {
      perf.emaDt = perf.emaDt * 0.92 + dt * 0.08;
      perf.fps = Math.round(clamp(1 / perf.emaDt, 15, 144));
    }
    if (perf.mode !== 'auto') return;

    // Smoothly lower render scale if below ~52 fps; restore gently above ~58 fps
    if (perf.emaDt > 0.0195 && perf.scale > 0.64) {
      perf.scale = Math.max(0.64, perf.scale - 0.015);
    } else if (perf.emaDt < 0.0152 && perf.scale < 1.0) {
      perf.scale = Math.min(1.0, perf.scale + 0.008);
    }
    perf.postEnabled = perf.scale > 0.68;
    perf.cloudBudget = Math.round(16 + (perf.scale - 0.64) / 0.36 * 24);
  }

  function ensureFramebuffer(w, h) {
    if (!perf.postEnabled) {
      fboReady = false;
      return;
    }
    if (fboW === w && fboH === h && fboReady) return;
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

  // Optimized 196x196 terrain grid (paired with mipmapped per-pixel erosion texture!)
  const terrainMesh = uploadMesh(gl, buildTerrainMesh(196));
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
    headlight: uploadMesh(gl, rawAircraft.headlight),
    debris: uploadMesh(gl, rawAircraft.debris),
  };
  const rawCockpit = buildCockpitMeshes();
  const cockpitMeshes = {
    tub: uploadMesh(gl, rawCockpit.tub),
    glass: uploadMesh(gl, rawCockpit.glass),
    stick: uploadMesh(gl, rawCockpit.stick),
    throttle: uploadMesh(gl, rawCockpit.throttle),
  };
  const ringMesh = uploadMesh(gl, buildRingMesh(1.0, 0.082, 32, 10));
  const sphereMesh = uploadMesh(gl, buildSphereMesh(6, 10));
  const cloudPuffs = buildCloudBillboards();

  const camera = {
    mode: 'chase',
    pos: [0, 80, 560],
    target: [0, 75, 500],
    up: [0, 1, 0],
    fovOverride: null,
    initialized: false,
    locked: false,
    viewProj: mat4Identity(),
    acModelMat: mat4Identity(),
  };

  const particles = [];
  const debrisChunks = [];

  function clearEffects() {
    particles.length = 0;
    debrisChunks.length = 0;
  }

  function spawnParticles(pos, count, opts = {}) {
    const cap = perf.mode === 'fast' ? 40 : 95;
    for (let i = 0; i < count && particles.length < cap; i++) {
      const spread = opts.spread ?? 6;
      particles.push({
        pos: [
          pos[0] + (Math.random() - 0.5) * spread * 0.4,
          pos[1] + (Math.random() - 0.5) * spread * 0.3,
          pos[2] + (Math.random() - 0.5) * spread * 0.4,
        ],
        vel: [
          (opts.baseVel?.[0] ?? 0) + (Math.random() - 0.5) * spread,
          (opts.baseVel?.[1] ?? 1.4) + Math.random() * spread * 0.5,
          (opts.baseVel?.[2] ?? 0) + (Math.random() - 0.5) * spread,
        ],
        color: opts.color ?? [0.95, 0.92, 0.88],
        size: (opts.size ?? 1.8) * (0.75 + Math.random() * 0.55),
        life: opts.life ?? 1.1,
        maxLife: opts.life ?? 1.1,
        seed: Math.random() * 40,
      });
    }
  }

  function spawnCrashDebris(pos, baseVel) {
    debrisChunks.length = 0;
    for (let i = 0; i < 12; i++) {
      const ang = (i / 12) * Math.PI * 2 + Math.random() * 0.4;
      const spd = 8 + Math.random() * 18;
      debrisChunks.push({
        pos: [pos[0] + Math.cos(ang) * 1.5, pos[1] + 0.6 + Math.random() * 1.4, pos[2] + Math.sin(ang) * 1.5],
        vel: [
          (baseVel?.[0] ?? 0) * 0.25 + Math.cos(ang) * spd,
          6 + Math.random() * 14,
          (baseVel?.[2] ?? 0) * 0.25 + Math.sin(ang) * spd,
        ],
        rot: [Math.random() * 6, Math.random() * 6, Math.random() * 6],
        spin: [(Math.random() - 0.5) * 9, (Math.random() - 0.5) * 9, (Math.random() - 0.5) * 9],
        scale: 0.55 + Math.random() * 0.85,
        groundY: pos[1] - 0.9,
      });
    }
  }

  function updateEffects(dt) {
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
    for (let i = 0; i < debrisChunks.length; i++) {
      const d = debrisChunks[i];
      if (d.pos[1] > d.groundY) {
        d.vel[1] -= 18.0 * dt;
        d.pos[0] += d.vel[0] * dt;
        d.pos[1] += d.vel[1] * dt;
        d.pos[2] += d.vel[2] * dt;
        d.rot[0] += d.spin[0] * dt;
        d.rot[1] += d.spin[1] * dt;
        d.rot[2] += d.spin[2] * dt;
        if (d.pos[1] <= d.groundY) {
          d.pos[1] = d.groundY;
          d.vel[0] *= 0.3;
          d.vel[2] *= 0.3;
        }
      }
    }
  }

  const tLoc = {
    aPos: gl.getAttribLocation(terrainProg, 'aPos'),
    aNormal: gl.getAttribLocation(terrainProg, 'aNormal'),
    uViewProj: gl.getUniformLocation(terrainProg, 'uViewProj'),
    uCamPos: gl.getUniformLocation(terrainProg, 'uCamPos'),
    uSunDir: gl.getUniformLocation(terrainProg, 'uSunDir'),
    uSunCol: gl.getUniformLocation(terrainProg, 'uSunCol'),
    uAmbSky: gl.getUniformLocation(terrainProg, 'uAmbSky'),
    uAmbGround: gl.getUniformLocation(terrainProg, 'uAmbGround'),
    uFogWarm: gl.getUniformLocation(terrainProg, 'uFogWarm'),
    uFogCool: gl.getUniformLocation(terrainProg, 'uFogCool'),
    uCloudSeaAlt: gl.getUniformLocation(terrainProg, 'uCloudSeaAlt'),
    uCloudSeaDensity: gl.getUniformLocation(terrainProg, 'uCloudSeaDensity'),
    uTime: gl.getUniformLocation(terrainProg, 'uTime'),
    uNoise: gl.getUniformLocation(terrainProg, 'uNoise'),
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
    uSunCol: gl.getUniformLocation(litProg, 'uSunCol'),
    uAmbSky: gl.getUniformLocation(litProg, 'uAmbSky'),
    uAmbGround: gl.getUniformLocation(litProg, 'uAmbGround'),
    uFogWarm: gl.getUniformLocation(litProg, 'uFogWarm'),
    uFogCool: gl.getUniformLocation(litProg, 'uFogCool'),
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
    uSunCol: gl.getUniformLocation(cloudProg, 'uSunCol'),
    uFogWarm: gl.getUniformLocation(cloudProg, 'uFogWarm'),
    uFogCool: gl.getUniformLocation(cloudProg, 'uFogCool'),
    uSeed: gl.getUniformLocation(cloudProg, 'uSeed'),
    uOpacity: gl.getUniformLocation(cloudProg, 'uOpacity'),
    uKind: gl.getUniformLocation(cloudProg, 'uKind'),
    uSmokeColor: gl.getUniformLocation(cloudProg, 'uSmokeColor'),
    uNoise: gl.getUniformLocation(cloudProg, 'uNoise'),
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
      const ox = rightVec[0] * hw, oy = rightVec[1] * hw, oz = rightVec[2] * hw;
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
    gl.uniform1f(litLoc.uEmissive, 0.88);
    gl.uniform1f(litLoc.uAlpha, alpha);
    gl.uniform1f(litLoc.uSpecular, 0.0);
    gl.uniform1f(litLoc.uMatMode, 0.0);
    gl.drawArrays(gl.TRIANGLES, 0, pos.length / 3);
  }

  function snapCamera(ac) {
    camera.initialized = false;
    camera.fovOverride = null;
    updateCamera(ac, 0.016, 0);
  }

  function updateCamera(ac, dt, timeSec = 0) {
    if (camera.locked) return;

    if (ac.status === 'crashed') {
      // Dramatic slow orbit around crash site showing rising smoke & scattered debris
      const orbitA = timeSec * 0.35;
      camera.pos = [ac.pos[0] + Math.cos(orbitA) * 24, ac.pos[1] + 9.5, ac.pos[2] + Math.sin(orbitA) * 24];
      camera.target = [ac.pos[0], ac.pos[1] + 1.5, ac.pos[2]];
      camera.up = [0, 1, 0];
      return;
    }

    if (camera.mode === 'cockpit') {
      // Pilot eye inside 3D cockpit tub framing HUD combiner, all 3 backlit MFDs, left throttle & right sidestick
      const eye = add3(add3(ac.pos, scale3(ac.up, 1.13)), scale3(ac.forward, 0.54));
      const look = add3(add3(eye, scale3(ac.forward, 120)), scale3(ac.up, -14.8));
      camera.pos = eye;
      camera.target = look;
      camera.up = [...ac.up];
      camera.initialized = true;
      return;
    }

    const chaseDist = 15.8 + clamp((ac.airspeed - 55) * 0.055, -1.5, 3.0);
    const chaseUp = 4.2;
    const worldUpBlend = norm3([
      ac.up[0] * 0.32,
      ac.up[1] * 0.32 + 0.68,
      ac.up[2] * 0.32,
    ]);
    const desiredPos = add3(sub3(ac.pos, scale3(ac.forward, chaseDist)), scale3(worldUpBlend, chaseUp));
    const desiredTarget = add3(ac.pos, add3(scale3(ac.forward, 26), scale3(worldUpBlend, 1.3)));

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

  function render(ac, mission, weather, timeSec, dt, isShowcase = false) {
    updatePerfGovernor(dt, isShowcase);

    // Cap internal pixel density intelligently (max 1080p height) for butter-smooth 60fps on any display
    const cssW = Math.max(1, canvas.clientWidth || window.innerWidth);
    const cssH = Math.max(1, canvas.clientHeight || window.innerHeight);
    const maxDpr = isShowcase ? Math.min(window.devicePixelRatio || 1, 2) : Math.min(window.devicePixelRatio || 1, 1.35);
    const heightCapScale = cssH * maxDpr > 1080 && !isShowcase ? 1080 / (cssH * maxDpr) : 1.0;
    const effScale = maxDpr * heightCapScale * perf.scale;
    const w = Math.max(320, Math.floor(cssW * effScale));
    const h = Math.max(200, Math.floor(cssH * effScale));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    ensureFramebuffer(w, h);

    updateEffects(dt);
    updateCamera(ac, dt, timeSec);

    if (ac.status === 'crashed' && dt > 0 && Math.random() < 0.55) {
      spawnParticles([ac.pos[0], ac.pos[1] + 1.0, ac.pos[2]], 1, {
        color: [0.16, 0.15, 0.16],
        size: 2.2,
        spread: 3.5,
        baseVel: [weather.windVec[0] * 0.4, 4.2, weather.windVec[2] * 0.4],
        life: 1.9,
      });
    } else if (ac.hull < 45 && ac.status === 'flying' && dt > 0 && Math.random() < 0.35) {
      spawnParticles(sub3(ac.pos, scale3(ac.forward, 2.2)), 1, {
        color: ac.hull < 22 ? [0.22, 0.20, 0.19] : [0.58, 0.56, 0.54],
        size: 1.4,
        spread: 1.8,
        life: 0.9,
      });
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, fboReady ? fbo : null);
    gl.viewport(0, 0, w, h);
    gl.clearColor(weather.skyZenith[0], weather.skyZenith[1], weather.skyZenith[2], 1.0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    const aspect = w / h;
    const baseFov = camera.fovOverride ?? (camera.mode === 'cockpit' ? 68 : 56 + clamp((ac.airspeed - 55) * 0.15, -4, 9));
    const fovRad = (baseFov * Math.PI) / 180;
    const nearClip = camera.mode === 'cockpit' ? 0.10 : 0.45;
    const proj = mat4Perspective(fovRad, aspect, nearClip, 7600);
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

    // Bind shared procedural mipmapped noise texture to unit 1
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, noiseTex);

    // 1. Sky Dome + Stars + Painted Cloud Deck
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
    gl.uniform3fv(gl.getUniformLocation(skyProg, 'uSunDir'), weather.sunDir);
    gl.uniform3fv(gl.getUniformLocation(skyProg, 'uSunCol'), weather.sunColor);
    gl.uniform3fv(gl.getUniformLocation(skyProg, 'uZenith'), weather.skyZenith);
    gl.uniform3fv(gl.getUniformLocation(skyProg, 'uSkyMid'), weather.skyMid);
    gl.uniform3fv(gl.getUniformLocation(skyProg, 'uHorWarm'), weather.horizonWarm);
    gl.uniform3fv(gl.getUniformLocation(skyProg, 'uHorCool'), weather.horizonCool);
    gl.uniform1f(gl.getUniformLocation(skyProg, 'uStarAmt'), weather.starIntensity);
    gl.uniform1f(gl.getUniformLocation(skyProg, 'uTime'), timeSec);
    gl.uniform1i(gl.getUniformLocation(skyProg, 'uNoise'), 1);
    gl.drawArrays(gl.TRIANGLES, 0, 6);

    // 2. Eroded Bump-Mapped Alpine Terrain + Integrated Billowing Sea-of-Clouds
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.useProgram(terrainProg);
    gl.uniformMatrix4fv(tLoc.uViewProj, false, viewProj);
    gl.uniform3fv(tLoc.uCamPos, camera.pos);
    gl.uniform3fv(tLoc.uSunDir, weather.sunDir);
    gl.uniform3fv(tLoc.uSunCol, weather.sunColor);
    gl.uniform3fv(tLoc.uAmbSky, weather.ambientSky);
    gl.uniform3fv(tLoc.uAmbGround, weather.ambientGround);
    gl.uniform3fv(tLoc.uFogWarm, weather.fogWarm);
    gl.uniform3fv(tLoc.uFogCool, weather.fogCool);
    gl.uniform1f(tLoc.uCloudSeaAlt, weather.cloudSeaAlt);
    gl.uniform1f(tLoc.uCloudSeaDensity, weather.cloudSeaDensity);
    gl.uniform1f(tLoc.uTime, timeSec);
    gl.uniform1i(tLoc.uNoise, 1);

    gl.bindBuffer(gl.ARRAY_BUFFER, terrainMesh.posBuf);
    gl.enableVertexAttribArray(tLoc.aPos);
    gl.vertexAttribPointer(tLoc.aPos, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, terrainMesh.normBuf);
    gl.enableVertexAttribArray(tLoc.aNormal);
    gl.vertexAttribPointer(tLoc.aNormal, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, terrainMesh.idxBuf);
    gl.drawElements(gl.TRIANGLES, terrainMesh.count, terrainMesh.indexType, 0);

    // 3. Landmarks, Airfield Lighting & Crestline K-7 Aircraft
    gl.useProgram(litProg);
    gl.uniformMatrix4fv(litLoc.uViewProj, false, viewProj);
    gl.uniform3fv(litLoc.uCamPos, camera.pos);
    gl.uniform3fv(litLoc.uSunDir, weather.sunDir);
    gl.uniform3fv(litLoc.uSunCol, weather.sunColor);
    gl.uniform3fv(litLoc.uAmbSky, weather.ambientSky);
    gl.uniform3fv(litLoc.uAmbGround, weather.ambientGround);
    gl.uniform3fv(litLoc.uFogWarm, weather.fogWarm);
    gl.uniform3fv(litLoc.uFogCool, weather.fogCool);
    gl.uniform1f(litLoc.uTime, timeSec);

    drawMesh(landmarksMesh, mat4Identity(), { specular: 0.22, matMode: 0.0 });

    const glowSprites = [];
    const bBoost = weather.beaconBoost;
    const papi = computePapiLights(ac.pos);
    for (let i = 0; i < 4; i++) {
      const px = RUNWAY.papiPos[0] - i * 4.4;
      const py = RUNWAY.papiPos[1] + 0.8;
      const pz = RUNWAY.papiPos[2];
      const col = papi[i] ? [1.0, 0.96, 0.86] : [1.0, 0.18, 0.12];
      drawMesh(sphereMesh, mat4Multiply(mat4Translate(px, py, pz), mat4Scale(1.05, 1.05, 1.05)), { tint: col, emissive: 0.98 });
      glowSprites.push({ pos: [px, py, pz], size: 5.8 * Math.min(1.4, bBoost), color: col, intensity: Math.min(1.0, 0.88 * bBoost) });
    }
    for (const side of [-1, 1]) {
      const ex = side * (RUNWAY.width * 0.5 + 2.2);
      for (let z = RUNWAY.southZ; z >= RUNWAY.northZ; z -= 50) {
        const isThresh = z === RUNWAY.southZ;
        const isEnd = z <= RUNWAY.northZ + 10;
        const col = isThresh ? [0.20, 1.0, 0.54] : isEnd ? [1.0, 0.24, 0.18] : [1.0, 0.88, 0.62];
        drawMesh(sphereMesh, mat4Multiply(mat4Translate(ex, RUNWAY.elevation + 0.8, z), mat4Scale(0.75, 0.75, 0.75)), { tint: col, emissive: 0.95 });
        glowSprites.push({ pos: [ex, RUNWAY.elevation + 0.9, z], size: (isThresh ? 5.2 : 3.8) * Math.min(1.35, bBoost), color: col, intensity: Math.min(0.95, 0.64 * bBoost) });
      }
    }
    // Dusk/Night illuminated runway centerline & approach lead-in rabbit lights!
    if (weather.nightFactor > 0.24) {
      const nightGlow = clamp((weather.nightFactor - 0.24) / 0.5, 0.2, 1.0);
      for (let z = RUNWAY.southZ - 30; z >= RUNWAY.northZ + 30; z -= 68) {
        glowSprites.push({ pos: [0, RUNWAY.elevation + 0.45, z], size: 2.8, color: [0.85, 0.96, 1.0], intensity: 0.55 * nightGlow });
      }
      for (let k = 1; k <= 4; k++) {
        glowSprites.push({ pos: [0, RUNWAY.elevation - k * 1.5, RUNWAY.southZ + k * 36], size: 4.5, color: [0.38, 0.94, 1.0], intensity: 0.68 * nightGlow });
      }
      // Warm hangar apron floodlight halos
      for (const hz of [945, 995]) {
        glowSprites.push({ pos: [61.5, RUNWAY.elevation + 10.6, hz], size: 14.0, color: [1.0, 0.76, 0.36], intensity: 0.58 * nightGlow });
      }
    }

    glowSprites.push({ pos: [72, RUNWAY.elevation + 33.4, 875], size: 7.5, color: [1.0, 0.22, 0.14], intensity: 0.75 + 0.25 * Math.sin(timeSec * 4.5) });
    const lhGlow = 0.82 + 0.18 * Math.sin(timeSec * 3.2);
    const lhPos = [LIGHTHOUSE_POS[0], LIGHTHOUSE_POS[1] + 35, LIGHTHOUSE_POS[2]];
    drawMesh(sphereMesh, mat4Multiply(mat4Translate(lhPos[0], lhPos[1], lhPos[2]), mat4Scale(3.0, 3.0, 3.0)), { tint: [1.0, 0.88, 0.44], emissive: 0.98 });
    glowSprites.push({ pos: lhPos, size: 26 * lhGlow * Math.min(1.4, bBoost), color: [1.0, 0.82, 0.40], intensity: 0.88 });

    // Crestline K-7 Aircraft (or scattered tumbling crash debris if destroyed!)
    const acModelMat = mat4FromBasis(ac.pos, ac.right, ac.up, ac.forward);
    camera.acModelMat = acModelMat;
    const localToWorld = (lx, ly, lz) => [
      acModelMat[0] * lx + acModelMat[4] * ly + acModelMat[8] * lz + acModelMat[12],
      acModelMat[1] * lx + acModelMat[5] * ly + acModelMat[9] * lz + acModelMat[13],
      acModelMat[2] * lx + acModelMat[6] * ly + acModelMat[10] * lz + acModelMat[14],
    ];

    if (ac.status === 'crashed' && debrisChunks.length > 0) {
      for (let i = 0; i < debrisChunks.length; i++) {
        const d = debrisChunks[i];
        let mD = mat4Translate(d.pos[0], d.pos[1], d.pos[2]);
        mD = mat4Multiply(mD, mat4RotateY(d.rot[1]));
        mD = mat4Multiply(mD, mat4RotateX(d.rot[0]));
        mD = mat4Multiply(mD, mat4Scale(d.scale, d.scale, d.scale));
        drawMesh(aircraftMeshes.debris, mD, { matMode: 1.0 });
      }
    } else if (camera.mode === 'chase') {
      drawMesh(aircraftMeshes.airframe, acModelMat, { matMode: 1.0 });
      // Semi-translucent sky-reflecting bubble canopy reveals sculpted pilot helmet & visor inside
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      drawMesh(aircraftMeshes.canopy, acModelMat, { matMode: 2.0, alpha: 0.72 });
      gl.disable(gl.BLEND);

      const aDeflect = ac.controlSurfaces.aileron * 0.42;
      drawMesh(aircraftMeshes.aileronL, mat4Multiply(acModelMat, mat4Multiply(mat4Translate(-3.3, 0.36, 0.54), mat4RotateX(-aDeflect))), { matMode: 1.0 });
      drawMesh(aircraftMeshes.aileronR, mat4Multiply(acModelMat, mat4Multiply(mat4Translate(3.3, 0.36, 0.54), mat4RotateX(aDeflect))), { matMode: 1.0 });

      const eDeflect = ac.controlSurfaces.elevator * 0.42;
      drawMesh(aircraftMeshes.elevator, mat4Multiply(acModelMat, mat4Multiply(mat4Translate(0, 0.32, 3.96), mat4RotateX(-eDeflect))), { matMode: 1.0 });

      const rDeflect = ac.controlSurfaces.rudder * 0.38;
      drawMesh(aircraftMeshes.rudder, mat4Multiply(acModelMat, mat4Multiply(mat4Translate(0, 0.42, 3.95), mat4RotateY(rDeflect))), { matMode: 1.0 });

      if (ac.gear > 0.04) {
        const gLift = (1 - ac.gear) * 0.88;
        drawMesh(aircraftMeshes.gear, mat4Multiply(acModelMat, mat4Multiply(mat4Translate(0, gLift, 0), mat4Scale(1, ac.gear, 1))), { matMode: 1.0 });
      }

      const strobe = Math.sin(timeSec * 8.5) > 0.55 ? 1.18 : 0.85;
      const navSpecs = [
        { p: [-5.78, 0.46, -0.35], c: [1.0, 0.18, 0.12], r: 0.14, gSize: 0.95 * Math.min(1.3, bBoost), gi: 0.82 },
        { p: [5.78, 0.46, -0.35], c: [0.16, 1.0, 0.44], r: 0.14, gSize: 0.95 * Math.min(1.3, bBoost), gi: 0.82 },
        { p: [0, 2.20, 4.06], c: [1.0, 0.98, 0.92], r: 0.10 * strobe, gSize: 0.55 * strobe, gi: 0.56 },
      ];
      for (const nl of navSpecs) {
        drawMesh(sphereMesh, mat4Multiply(acModelMat, mat4Multiply(mat4Translate(nl.p[0], nl.p[1], nl.p[2]), mat4Scale(nl.r, nl.r, nl.r))), { tint: nl.c, emissive: 0.98 });
        glowSprites.push({ pos: localToWorld(nl.p[0], nl.p[1], nl.p[2]), size: nl.gSize, color: nl.c, intensity: nl.gi });
      }

      if (weather.landingLightOn) {
        for (const side of [-1, 1]) {
          glowSprites.push({ pos: localToWorld(side * 2.12, 0.16, -1.36), size: 1.15, color: [1.0, 0.96, 0.82], intensity: 0.92 });
        }
      }

      if (ac.throttle > 0.45 && ac.fuel > 0) {
        const glow = (ac.throttle - 0.45) / 0.55;
        for (const side of [-1, 1]) {
          glowSprites.push({
            pos: localToWorld(side * 0.46, -0.36, -1.98),
            size: 0.68 + glow * 0.42,
            color: [1.0, 0.58, 0.18],
            intensity: 0.45 + glow * 0.35,
          });
        }
      }
    } else if (camera.mode === 'cockpit') {
      // Render matte anodized 3D cockpit tub, animated right sidestick & left throttle lever in live world lighting
      drawMesh(cockpitMeshes.tub, acModelMat, { matMode: 0.0, specular: 0.24 });
      const stickPitch = ac.controlSurfaces.elevator * 0.34;
      const stickRoll = -ac.controlSurfaces.aileron * 0.34;
      const mStick = mat4Multiply(
        acModelMat,
        mat4Multiply(mat4Translate(0.56, 0.72, -0.99), mat4Multiply(mat4RotateZ(stickRoll), mat4RotateX(stickPitch))),
      );
      drawMesh(cockpitMeshes.stick, mStick, { matMode: 0.0, specular: 0.30 });

      const thrZ = -0.89 - ac.throttle * 0.22;
      const thrTilt = (ac.throttle - 0.5) * 0.42;
      const mThr = mat4Multiply(acModelMat, mat4Multiply(mat4Translate(-0.56, 0.73, thrZ), mat4RotateX(-thrTilt)));
      drawMesh(cockpitMeshes.throttle, mThr, { matMode: 0.0, specular: 0.30 });
    }

    const rpmNorm = clamp(ac.rpm / 2600, 0, 1);
    if (ac.status !== 'crashed') {
      const mProp = mat4Multiply(acModelMat, mat4Multiply(mat4Translate(0, 0.02, -4.25), mat4RotateZ(ac.propAngle)));
      drawMesh(aircraftMeshes.spinner, mProp, { matMode: 1.0 });
      if (rpmNorm < 0.38) {
        drawMesh(aircraftMeshes.propeller, mProp, { matMode: 1.0 });
      }
    }

    // 4. Fresnel Sunset / Dusk Water Surface
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(waterProg);
    const wPosLoc = gl.getAttribLocation(waterProg, 'aPos');
    gl.bindBuffer(gl.ARRAY_BUFFER, waterBuf);
    gl.enableVertexAttribArray(wPosLoc);
    gl.vertexAttribPointer(wPosLoc, 3, gl.FLOAT, false, 0, 0);
    gl.uniformMatrix4fv(gl.getUniformLocation(waterProg, 'uViewProj'), false, viewProj);
    gl.uniform3fv(gl.getUniformLocation(waterProg, 'uCamPos'), camera.pos);
    gl.uniform3fv(gl.getUniformLocation(waterProg, 'uSunDir'), weather.sunDir);
    gl.uniform3fv(gl.getUniformLocation(waterProg, 'uSunCol'), weather.sunColor);
    gl.uniform3fv(gl.getUniformLocation(waterProg, 'uFogWarm'), weather.fogWarm);
    gl.uniform3fv(gl.getUniformLocation(waterProg, 'uFogCool'), weather.fogCool);
    gl.uniform1f(gl.getUniformLocation(waterProg, 'uTime'), timeSec);
    gl.uniform1i(gl.getUniformLocation(waterProg, 'uNoise'), 1);
    gl.drawArrays(gl.TRIANGLES, 0, 6);

    // 5. Holographic Target Rings, Wingtip Trails & Volumetric Headlight Cones
    gl.useProgram(litProg);
    gl.uniformMatrix4fv(litLoc.uViewProj, false, viewProj);
    gl.uniform3fv(litLoc.uCamPos, camera.pos);
    gl.uniform3fv(litLoc.uSunDir, weather.sunDir);
    gl.uniform3fv(litLoc.uSunCol, weather.sunColor);
    gl.uniform3fv(litLoc.uAmbSky, weather.ambientSky);
    gl.uniform3fv(litLoc.uAmbGround, weather.ambientGround);
    gl.uniform3fv(litLoc.uFogWarm, weather.fogWarm);
    gl.uniform3fv(litLoc.uFogCool, weather.fogCool);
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
      const mRing = mat4Multiply(mat4Translate(ring.pos[0], ring.pos[1], ring.pos[2]), mat4Multiply(rot, mat4Scale(rScale, rScale, rScale)));

      const tint = isFuel
        ? (isActive ? [0.22, 1.0, 0.66] : [0.24, 0.88, 0.58])
        : isActive ? [0.26, 0.94, 1.0] : isNext ? [1.0, 0.72, 0.24] : [0.96, 0.58, 0.26];
      const alpha = isActive ? 0.96 : isNext ? 0.78 : 0.45;
      drawMesh(ringMesh, mRing, { tint, alpha, matMode: 3.0 });

      if (isActive) {
        const mInner = mat4Multiply(
          mat4Translate(ring.pos[0], ring.pos[1], ring.pos[2]),
          mat4Multiply(rot, mat4Scale(rScale * 0.88, rScale * 0.88, rScale * 0.48)),
        );
        drawMesh(ringMesh, mInner, { tint: isFuel ? [0.85, 1.0, 0.92] : [1.0, 0.84, 0.36], alpha: 0.84, matMode: 3.0 });
        glowSprites.push({
          pos: ring.pos,
          size: rScale * 2.1,
          color: isFuel ? [0.22, 1.0, 0.64] : [0.34, 0.92, 1.0],
          intensity: 0.34 * Math.min(1.3, bBoost),
        });
      }
    }

    gl.depthMask(false);
    // Spinning Propeller Motion-Blur Disc
    if (ac.status !== 'crashed' && rpmNorm > 0.12) {
      gl.useProgram(propProg);
      const pLoc = gl.getAttribLocation(propProg, 'aCorner');
      gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
      gl.enableVertexAttribArray(pLoc);
      gl.vertexAttribPointer(pLoc, 2, gl.FLOAT, false, 0, 0);
      gl.uniformMatrix4fv(gl.getUniformLocation(propProg, 'uModel'), false, mat4Multiply(acModelMat, mat4Translate(0, 0.02, -4.28)));
      gl.uniformMatrix4fv(gl.getUniformLocation(propProg, 'uViewProj'), false, viewProj);
      gl.uniform1f(gl.getUniformLocation(propProg, 'uRadius'), 1.48);
      gl.uniform1f(gl.getUniformLocation(propProg, 'uAngle'), ac.propAngle * 1.8);
      gl.uniform1f(gl.getUniformLocation(propProg, 'uRpmNorm'), rpmNorm);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    }

    // Wingtip Condensation Ribbons (warm-tinted by golden sunset key light)
    if (camera.mode === 'chase' && ac.status !== 'crashed' && ac.airspeed > 34) {
      gl.useProgram(litProg);
      gl.uniformMatrix4fv(litLoc.uViewProj, false, viewProj);
      const trailAlpha = clamp((ac.airspeed - 34) / 60, 0.12, 0.36) * (1 + Math.max(0, ac.gForce - 1.4) * 0.25);
      const trailTint = [
        clamp(0.75 + weather.sunColor[0] * 0.22, 0.65, 1.0),
        clamp(0.76 + weather.sunColor[1] * 0.22, 0.68, 0.98),
        clamp(0.80 + weather.sunColor[2] * 0.20, 0.75, 0.98),
      ];
      drawRibbonTrail(ac.trailLeft, 0.088, trailTint, clamp(trailAlpha, 0, 0.45), ac.right);
      drawRibbonTrail(ac.trailRight, 0.088, trailTint, clamp(trailAlpha, 0, 0.45), ac.right);
    }

    // 6. Soft Mipmapped-FBM Volumetric 3D Clouds & Wispy Smoke
    gl.useProgram(cloudProg);
    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
    gl.enableVertexAttribArray(cloudLoc.aCorner);
    gl.vertexAttribPointer(cloudLoc.aCorner, 2, gl.FLOAT, false, 0, 0);
    gl.uniformMatrix4fv(cloudLoc.uViewProj, false, viewProj);
    gl.uniform3fv(cloudLoc.uCamRight, camRight);
    gl.uniform3fv(cloudLoc.uCamUp, camUp);
    gl.uniform3fv(cloudLoc.uCamPos, camera.pos);
    gl.uniform3fv(cloudLoc.uSunDir, weather.sunDir);
    gl.uniform3fv(cloudLoc.uSunCol, weather.sunColor);
    gl.uniform3fv(cloudLoc.uFogWarm, weather.fogWarm);
    gl.uniform3fv(cloudLoc.uFogCool, weather.fogCool);
    gl.uniform1i(cloudLoc.uNoise, 1);

    const billboards = [];
    const cloudCount = Math.min(cloudPuffs.length, perf.cloudBudget);
    for (let i = 0; i < cloudCount; i++) {
      const c = cloudPuffs[i];
      const cx = ((c.pos[0] + timeSec * c.drift + 2400) % 4800) - 2400;
      const pos = [cx, c.pos[1], c.pos[2]];
      const d = dist3(camera.pos, pos);
      if (d < 95) continue; // Avoid close camera overdraw spikes
      billboards.push({
        pos, w: c.w, h: c.h, seed: c.seed, opacity: c.opacity, kind: c.kind,
        color: [1, 1, 1], dist: d,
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

    // 7. Additive Light Halos + Volumetric Underwing Landing Headlight Beams
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
    if (camera.mode === 'chase' && ac.status !== 'crashed' && weather.landingLightOn) {
      gl.useProgram(litProg);
      gl.uniformMatrix4fv(litLoc.uViewProj, false, viewProj);
      gl.uniform3fv(litLoc.uCamPos, camera.pos);
      const beamAlpha = clamp(0.14 + weather.nightFactor * 0.34, 0.14, 0.44);
      drawMesh(aircraftMeshes.headlight, acModelMat, { alpha: beamAlpha, matMode: 4.0 });
    }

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

    // Translucent 3D Cockpit HUD Combiner Glass & Dual Sky-Reflecting Rearview Mirrors
    if (camera.mode === 'cockpit' && ac.status !== 'crashed') {
      gl.useProgram(litProg);
      gl.uniformMatrix4fv(litLoc.uViewProj, false, viewProj);
      gl.uniform3fv(litLoc.uCamPos, camera.pos);
      gl.uniform3fv(litLoc.uSunDir, weather.sunDir);
      gl.uniform3fv(litLoc.uSunCol, weather.sunColor);
      gl.uniform3fv(litLoc.uAmbSky, weather.ambientSky);
      gl.uniform3fv(litLoc.uAmbGround, weather.ambientGround);
      gl.uniform3fv(litLoc.uFogWarm, weather.fogWarm);
      gl.uniform3fv(litLoc.uFogCool, weather.fogCool);
      drawMesh(cockpitMeshes.glass, acModelMat, { matMode: 2.0, alpha: 0.34 });
    }

    gl.depthMask(true);
    gl.disable(gl.BLEND);

    // 8. Final Cinema Post-FX Pass (Bloom + ACES Tone Mapping + Unified Color Grading + Vignette)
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
    perf,
    render,
    snapCamera,
    clearEffects,
    spawnParticles,
    spawnCrashDebris,
    cycleQualityMode,
    getViewProj: () => camera.viewProj,
    getAircraftModelMat: () => camera.acModelMat,
    getDistanceTo: (pos) => dist3(camera.pos, pos),
  };
}
