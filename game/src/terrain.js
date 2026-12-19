// Procedural alpine-coastal terrain, winding river canyon, runway peninsula, and 3D airfield landmarks.

import { clamp, lerp, smoothstep, norm3, cross3, sub3 } from './math.js';

export const WORLD_HALF = 3400;
export const SEA_LEVEL = 0;

// Coastal Airfield: RWY 36 (heading 000 North, approach from South over the sunset bay)
export const RUNWAY = {
  centerX: 0,
  centerZ: 930,
  southZ: 1230, // Threshold of RWY 36
  northZ: 630,  // Departure end of RWY 36
  width: 38,
  length: 600,
  elevation: 14.0,
  papiPos: [-36, 14.4, 1135],
};

export const LIGHTHOUSE_POS = [-540, 0, 1480];

function hash2(ix, iz) {
  const n = Math.sin(ix * 127.1 + iz * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function valueNoise(x, z) {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz);
  const b = hash2(ix + 1, iz);
  const c = hash2(ix, iz + 1);
  const d = hash2(ix + 1, iz + 1);
  return lerp(lerp(a, b, ux), lerp(c, d, ux), uz);
}

function fbm(x, z, octaves = 5) {
  let sum = 0;
  let amp = 0.5;
  let freq = 1.0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoise(x * freq, z * freq);
    freq *= 2.04;
    amp *= 0.49;
  }
  return sum;
}

function ridgedFbm(x, z, octaves = 4) {
  let sum = 0;
  let amp = 0.52;
  let freq = 1.0;
  let weight = 1.0;
  for (let i = 0; i < octaves; i++) {
    let n = 1.0 - Math.abs(valueNoise(x * freq, z * freq) * 2.0 - 1.0);
    n = n * n * weight;
    weight = clamp(n * 1.4, 0.25, 1.0);
    sum += n * amp;
    freq *= 2.08;
    amp *= 0.5;
  }
  return sum;
}

export function riverCenterX(z) {
  return 260 * Math.sin(z * 0.00145 + 0.35) + 170 * Math.cos(z * 0.00068 - 0.5) + 160;
}

export function riverHalfWidth(z) {
  const mouthFlare = smoothstep(160, 960, z) * 165;
  return 102 + mouthFlare + 20 * Math.sin(z * 0.0028);
}

export function sampleTerrainHeight(x, z) {
  // Coastline runs roughly east-west around z = 840..1250 with scenic bays and headlands
  const coastCurve = 940 + 190 * Math.sin(x * 0.00115 + 0.4) - 110 * Math.cos(x * 0.0021);
  const landMask = smoothstep(coastCurve + 260, coastCurve - 260, z);

  // Alpine mountain ranges rising further north and flanking the central river valley
  const northFactor = smoothstep(750, -2100, z);
  const ridgeBase = ridgedFbm(x * 0.00072 + 4.2, z * 0.00072 - 2.1, 4);
  const rolling = fbm(x * 0.0014 - 1.7, z * 0.0014 + 3.5, 4);
  const detail = fbm(x * 0.0048 + 9.1, z * 0.0048 - 6.4, 3);

  // Twin dramatic massifs + distant high alpine crown for 3-layer mountain horizon depth
  const westPeak = Math.exp(-((x + 1140) ** 2 + (z + 760) ** 2) / (1080 ** 2)) * 450;
  const eastPeak = Math.exp(-((x - 1180) ** 2 + (z + 600) ** 2) / (980 ** 2)) * 410;
  const northSpire = Math.exp(-((x - 140) ** 2 + (z + 1950) ** 2) / (1120 ** 2)) * 510;
  const farCrown = Math.exp(-((z + 2780) ** 2) / (760 ** 2)) * (360 + 260 * ridgeBase);
  const midRidge = Math.exp(-((x + 620) ** 2 + (z + 40) ** 2) / (640 ** 2)) * 215;

  let h = -22 + landMask * (32 + rolling * 112 + ridgeBase * (162 + northFactor * 265) + (detail - 0.5) * 26);
  h += (westPeak + eastPeak + northSpire + midRidge) * (0.44 + 0.68 * ridgeBase) + farCrown;

  // Carve natural hydraulic-erosion gullies into upper alpine slopes
  if (h > 65) {
    const g1 = 1.0 - Math.abs(valueNoise(x * 0.0062 + detail * 0.5, z * 0.0062 - detail * 0.4) * 2.0 - 1.0);
    const g2 = 1.0 - Math.abs(valueNoise(x * 0.013 - 3.1, z * 0.013 + 2.4) * 2.0 - 1.0);
    const gully = (g1 * g1 * 0.65 + g2 * g2 * 0.35) * smoothstep(65, 260, h);
    h -= (1.0 - gully) * 26 * smoothstep(75, 320, h);
  }

  // Carve scenic broad alpine river valley flowing from northern peaks into the southern bay
  const rx = riverCenterX(z);
  const rDist = Math.abs(x - rx);
  const rWidth = riverHalfWidth(z);
  const riverActive = smoothstep(-2450, -1800, z) * smoothstep(1450, 950, z);
  if (riverActive > 0.001) {
    const channelFactor = 1.0 - smoothstep(rWidth * 0.72, rWidth * 2.15, rDist);
    const valleySlope = 1.0 - smoothstep(rWidth * 1.65, rWidth * 4.8, rDist);
    const riverBed = -5.0 + smoothstep(700, -2100, z) * 1.8;
    h = lerp(h, Math.min(h, 48 + rolling * 55), valleySlope * riverActive * 0.72);
    h = lerp(h, riverBed, channelFactor * riverActive);
  }

  // Beacon Point Lighthouse Island offshore to the southwest
  const lhDx = x - LIGHTHOUSE_POS[0];
  const lhDz = z - LIGHTHOUSE_POS[2];
  const lhDist = Math.hypot(lhDx, lhDz);
  if (lhDist < 260) {
    const island = smoothstep(240, 38, lhDist);
    const islandH = 34 * island + (detail - 0.5) * 9 * island;
    h = Math.max(h, islandH - 6);
  }

  // Secondary rocky sea stack off the southeast bay for coastal visual richness
  const stackDist = Math.hypot(x - 760, z - 1560);
  if (stackDist < 210) {
    const s = smoothstep(190, 20, stackDist);
    h = Math.max(h, -8 + s * 68 * (0.7 + 0.4 * ridgeBase));
  }

  // Sculpt the flat Coastal Airfield Peninsula for RWY 36
  const dxRwy = Math.abs(x - RUNWAY.centerX);
  const dzRwy = Math.abs(z - RUNWAY.centerZ);
  const padX = 115;
  const padZ = 345;
  const distPad = Math.hypot(Math.max(0, dxRwy - padX), Math.max(0, dzRwy - padZ));
  if (distPad < 220) {
    const flatBlend = 1.0 - smoothstep(18, 205, distPad);
    h = lerp(h, RUNWAY.elevation, flatBlend);
  }

  return h;
}

export function sampleTerrainNormal(x, z) {
  const e = 8.0;
  const hL = sampleTerrainHeight(x - e, z);
  const hR = sampleTerrainHeight(x + e, z);
  const hD = sampleTerrainHeight(x, z - e);
  const hU = sampleTerrainHeight(x, z + e);
  return norm3([hL - hR, 2 * e, hD - hU]);
}

function pushTriangle(outPos, outNorm, outCol, a, b, c, color) {
  const n = norm3(cross3(sub3(b, a), sub3(c, a)));
  outPos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  outNorm.push(n[0], n[1], n[2], n[0], n[1], n[2], n[0], n[1], n[2]);
  outCol.push(
    color[0], color[1], color[2],
    color[0], color[1], color[2],
    color[0], color[1], color[2],
  );
}

function pushQuad(outPos, outNorm, outCol, a, b, c, d, color) {
  pushTriangle(outPos, outNorm, outCol, a, b, c, color);
  pushTriangle(outPos, outNorm, outCol, a, c, d, color);
}

function pushBox(outPos, outNorm, outCol, cx, cy, cz, sx, sy, sz, color, topColor = color) {
  const x0 = cx - sx * 0.5, x1 = cx + sx * 0.5;
  const y0 = cy - sy * 0.5, y1 = cy + sy * 0.5;
  const z0 = cz - sz * 0.5, z1 = cz + sz * 0.5;
  // Top
  pushQuad(outPos, outNorm, outCol, [x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], topColor);
  // Bottom
  pushQuad(outPos, outNorm, outCol, [x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], color);
  // South (+Z)
  pushQuad(outPos, outNorm, outCol, [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], color);
  // North (-Z)
  pushQuad(outPos, outNorm, outCol, [x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], color);
  // East (+X)
  pushQuad(outPos, outNorm, outCol, [x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], color);
  // West (-X)
  pushQuad(outPos, outNorm, outCol, [x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], color);
}

function pushCylinder(outPos, outNorm, outCol, cx, y0, y1, cz, rBottom, rTop, segs, color) {
  for (let i = 0; i < segs; i++) {
    const a0 = (i / segs) * Math.PI * 2;
    const a1 = ((i + 1) / segs) * Math.PI * 2;
    const p0 = [cx + Math.cos(a0) * rBottom, y0, cz + Math.sin(a0) * rBottom];
    const p1 = [cx + Math.cos(a1) * rBottom, y0, cz + Math.sin(a1) * rBottom];
    const p2 = [cx + Math.cos(a1) * rTop, y1, cz + Math.sin(a1) * rTop];
    const p3 = [cx + Math.cos(a0) * rTop, y1, cz + Math.sin(a0) * rTop];
    pushQuad(outPos, outNorm, outCol, p0, p1, p2, p3, color);
    if (rTop > 0.05) {
      pushTriangle(outPos, outNorm, outCol, [cx, y1, cz], p3, p2, color);
    }
  }
}

export function buildTerrainMesh(gridN = 176) {
  const verts = (gridN + 1) * (gridN + 1);
  const positions = new Float32Array(verts * 3);
  const normals = new Float32Array(verts * 3);
  const colors = new Float32Array(verts * 3);

  const step = (WORLD_HALF * 2) / gridN;
  const heights = new Float32Array(verts);

  for (let gz = 0; gz <= gridN; gz++) {
    const z = -WORLD_HALF + gz * step;
    for (let gx = 0; gx <= gridN; gx++) {
      const x = -WORLD_HALF + gx * step;
      const idx = gz * (gridN + 1) + gx;
      const h = sampleTerrainHeight(x, z);
      heights[idx] = h;
      positions[idx * 3] = x;
      positions[idx * 3 + 1] = h;
      positions[idx * 3 + 2] = z;
    }
  }

  for (let gz = 0; gz <= gridN; gz++) {
    for (let gx = 0; gx <= gridN; gx++) {
      const idx = gz * (gridN + 1) + gx;
      const xL = Math.max(0, gx - 1);
      const xR = Math.min(gridN, gx + 1);
      const zD = Math.max(0, gz - 1);
      const zU = Math.min(gridN, gz + 1);
      const hL = heights[gz * (gridN + 1) + xL];
      const hR = heights[gz * (gridN + 1) + xR];
      const hD = heights[zD * (gridN + 1) + gx];
      const hU = heights[zU * (gridN + 1) + gx];
      const n = norm3([hL - hR, 2 * step, hD - hU]);
      normals[idx * 3] = n[0];
      normals[idx * 3 + 1] = n[1];
      normals[idx * 3 + 2] = n[2];

      const h = heights[idx];
      const slope = 1.0 - n[1];
      const x = positions[idx * 3];
      const z = positions[idx * 3 + 2];
      const noiseTint = (fbm(x * 0.005, z * 0.005, 2) - 0.5) * 0.08;

      // Biome palette tuned for warm sunset cohesion
      let r, g, b;
      if (h < 1.2) {
        // Seabed & wet coastal sand
        r = 0.64; g = 0.54; b = 0.39;
      } else if (h < 7.5) {
        // Golden beach & gravel shoreline
        const t = smoothstep(1.2, 7.5, h);
        r = lerp(0.74, 0.42, t);
        g = lerp(0.64, 0.49, t);
        b = lerp(0.46, 0.28, t);
      } else if (h < 155) {
        // Sunlit coastal meadow -> deep alpine pine forest
        const t = smoothstep(7.5, 155, h);
        r = lerp(0.30, 0.16, t);
        g = lerp(0.45, 0.29, t);
        b = lerp(0.22, 0.17, t);
      } else if (h < 305) {
        // Subalpine scree & granite ridges
        const t = smoothstep(155, 305, h);
        r = lerp(0.24, 0.46, t);
        g = lerp(0.30, 0.42, t);
        b = lerp(0.22, 0.40, t);
      } else {
        // Snow-dusted alpine summits catching sunset rose-gold
        const t = smoothstep(305, 395, h);
        r = lerp(0.52, 0.94, t);
        g = lerp(0.48, 0.91, t);
        b = lerp(0.46, 0.93, t);
      }

      // Steep cliff faces expose warm striated granite rock
      const cliffBlend = smoothstep(0.18, 0.44, slope);
      if (cliffBlend > 0.01) {
        const rockR = h > 290 ? 0.50 : 0.42;
        const rockG = h > 290 ? 0.45 : 0.36;
        const rockB = h > 290 ? 0.44 : 0.33;
        r = lerp(r, rockR, cliffBlend * 0.85);
        g = lerp(g, rockG, cliffBlend * 0.85);
        b = lerp(b, rockB, cliffBlend * 0.85);
      }

      // Airfield mowed grass apron around RWY 36
      const rwyDist = Math.hypot(Math.max(0, Math.abs(x) - 52), Math.max(0, Math.abs(z - RUNWAY.centerZ) - 325));
      if (rwyDist < 75) {
        const gBlend = 1.0 - smoothstep(12, 75, rwyDist);
        r = lerp(r, 0.28, gBlend);
        g = lerp(g, 0.42, gBlend);
        b = lerp(b, 0.21, gBlend);
      }

      colors[idx * 3] = clamp(r + noiseTint, 0.05, 0.98);
      colors[idx * 3 + 1] = clamp(g + noiseTint, 0.05, 0.98);
      colors[idx * 3 + 2] = clamp(b + noiseTint * 0.7, 0.05, 0.98);
    }
  }

  const indices = new Uint32Array(gridN * gridN * 6);
  let ptr = 0;
  for (let gz = 0; gz < gridN; gz++) {
    for (let gx = 0; gx < gridN; gx++) {
      const i0 = gz * (gridN + 1) + gx;
      const i1 = i0 + 1;
      const i2 = i0 + (gridN + 1);
      const i3 = i2 + 1;
      indices[ptr++] = i0;
      indices[ptr++] = i2;
      indices[ptr++] = i1;
      indices[ptr++] = i1;
      indices[ptr++] = i2;
      indices[ptr++] = i3;
    }
  }

  return { positions, normals, colors, indices };
}

export function buildLandmarksMesh() {
  const pos = [];
  const norm = [];
  const col = [];

  const yR = RUNWAY.elevation + 0.16;
  const hw = RUNWAY.width * 0.5;
  const zS = RUNWAY.southZ;
  const zN = RUNWAY.northZ;

  // Main asphalt runway slab & shoulders
  pushQuad(pos, norm, col,
    [-hw - 5, yR - 0.04, zS + 14], [hw + 5, yR - 0.04, zS + 14],
    [hw + 5, yR - 0.04, zN - 14], [-hw - 5, yR - 0.04, zN - 14],
    [0.24, 0.25, 0.27]);
  pushQuad(pos, norm, col,
    [-hw, yR, zS], [hw, yR, zS],
    [hw, yR, zN], [-hw, yR, zN],
    [0.14, 0.15, 0.17]);

  // Crisp white runway edge lines
  const stripeW = 1.0;
  const white = [0.94, 0.93, 0.89];
  const amber = [0.98, 0.72, 0.22];
  for (const side of [-1, 1]) {
    const sx = side * (hw - 1.5);
    pushQuad(pos, norm, col,
      [sx - stripeW * 0.5, yR + 0.04, zS - 4], [sx + stripeW * 0.5, yR + 0.04, zS - 4],
      [sx + stripeW * 0.5, yR + 0.04, zN + 4], [sx - stripeW * 0.5, yR + 0.04, zN + 4],
      white);
  }

  // Threshold piano-key bars at both ends (RWY 36 South & RWY 18 North)
  for (const endZ of [zS - 18, zN + 18]) {
    for (let k = -3; k <= 3; k++) {
      if (k === 0) continue;
      const bx = k * 4.4;
      pushQuad(pos, norm, col,
        [bx - 1.1, yR + 0.05, endZ + 11], [bx + 1.1, yR + 0.05, endZ + 11],
        [bx + 1.1, yR + 0.05, endZ - 11], [bx - 1.1, yR + 0.05, endZ - 11],
        white);
    }
  }

  // Painted runway designation "36" near RWY 36 South threshold
  const nZ = zS - 44;
  const bar = (x0, x1, z0, z1) => pushQuad(pos, norm, col, [x0, yR + 0.06, z0], [x1, yR + 0.06, z0], [x1, yR + 0.06, z1], [x0, yR + 0.06, z1], white);
  // Digit "3" (left of center: x = -7.5 .. -1.8)
  bar(-7.5, -1.8, nZ - 9.0, nZ - 11.2);
  bar(-7.0, -1.8, nZ - 3.6, nZ - 5.6);
  bar(-7.5, -1.8, nZ + 1.8, nZ - 0.4);
  bar(-3.7, -1.8, nZ + 1.8, nZ - 11.2);
  // Digit "6" (right of center: x = 1.8 .. 7.5)
  bar(1.8, 7.5, nZ - 9.0, nZ - 11.2);
  bar(1.8, 7.5, nZ - 3.6, nZ - 5.6);
  bar(1.8, 7.5, nZ + 1.8, nZ - 0.4);
  bar(1.8, 3.7, nZ + 1.8, nZ - 11.2);
  bar(5.6, 7.5, nZ + 1.8, nZ - 5.6);

  // Subtle dark rubber tire-skid streaks in the touchdown zone
  for (let i = -2; i <= 2; i++) {
    const sx = i * 2.8;
    pushQuad(pos, norm, col,
      [sx - 0.85, yR + 0.03, zS - 66], [sx + 0.85, yR + 0.03, zS - 66],
      [sx + 0.65, yR + 0.03, zS - 134], [sx - 0.65, yR + 0.03, zS - 134],
      [0.09, 0.10, 0.11]);
  }

  // Aim-point touchdown blocks near RWY 36 threshold
  for (const side of [-1, 1]) {
    const bx = side * 9.2;
    pushQuad(pos, norm, col,
      [bx - 2.4, yR + 0.05, zS - 76], [bx + 2.4, yR + 0.05, zS - 76],
      [bx + 2.4, yR + 0.05, zS - 108], [bx - 2.4, yR + 0.05, zS - 108],
      white);
  }

  // Dashed centerline stripes
  for (let z = zS - 64; z > zN + 48; z -= 34) {
    pushQuad(pos, norm, col,
      [-0.75, yR + 0.05, z], [0.75, yR + 0.05, z],
      [0.75, yR + 0.05, z - 17], [-0.75, yR + 0.05, z - 17],
      white);
  }

  // Taxiway & Hangar Apron on the East (+X) side
  pushQuad(pos, norm, col,
    [hw, yR - 0.02, 1025], [hw + 82, yR - 0.02, 1025],
    [hw + 82, yR - 0.02, 820], [hw, yR - 0.02, 820],
    [0.20, 0.21, 0.23]);
  // Yellow taxiway centerline & hold-short bars
  pushQuad(pos, norm, col,
    [hw + 2, yR + 0.03, 926], [hw + 70, yR + 0.03, 926],
    [hw + 70, yR + 0.03, 924.2], [hw + 2, yR + 0.03, 924.2],
    amber);
  pushQuad(pos, norm, col,
    [hw + 8, yR + 0.04, 940], [hw + 9.4, yR + 0.04, 940],
    [hw + 9.4, yR + 0.04, 910], [hw + 8, yR + 0.04, 910],
    amber);

  // Airfield Control Tower (East side of midfield, architectural multi-tier design)
  const tx = 72;
  const tz = 875;
  const base = RUNWAY.elevation;
  pushBox(pos, norm, col, tx, base + 2.2, tz, 15, 4.4, 15, [0.56, 0.55, 0.52], [0.64, 0.62, 0.59]);
  pushBox(pos, norm, col, tx, base + 10.5, tz, 10.5, 16, 10.5, [0.87, 0.84, 0.78], [0.78, 0.76, 0.72]);
  // Observation walkway collar & angled tinted glass cab with warm interior console glow
  pushBox(pos, norm, col, tx, base + 18.8, tz, 16.4, 1.2, 16.4, [0.42, 0.45, 0.48]);
  pushBox(pos, norm, col, tx, base + 21.8, tz, 14.2, 4.8, 14.2, [0.16, 0.36, 0.48], [0.22, 0.42, 0.52]);
  pushBox(pos, norm, col, tx, base + 21.0, tz, 14.5, 1.1, 14.5, [0.95, 0.74, 0.34]);
  pushBox(pos, norm, col, tx, base + 25.0, tz, 16.8, 1.8, 16.8, [0.86, 0.24, 0.16], [0.90, 0.30, 0.20]);
  pushCylinder(pos, norm, col, tx, base + 25.9, base + 33.0, tz, 0.55, 0.18, 6, [0.92, 0.92, 0.90]);
  pushBox(pos, norm, col, tx, base + 28.6, tz, 5.2, 1.0, 1.0, [0.94, 0.92, 0.88]);

  // Twin Hangars with crisp ribbed roofs, structural pilasters & warm lit bay interiors
  for (const hz of [945, 995]) {
    pushBox(pos, norm, col, 78, base + 6.5, hz, 30, 13, 26, [0.78, 0.75, 0.70], [0.34, 0.38, 0.44]);
    pushBox(pos, norm, col, 78, base + 14.0, hz, 32.5, 2.2, 28.5, [0.82, 0.27, 0.18], [0.86, 0.32, 0.22]);
    pushBox(pos, norm, col, 78, base + 15.5, hz, 24, 1.4, 24, [0.32, 0.36, 0.42], [0.38, 0.42, 0.48]);
    // Recessed hangar door frame + warm sodium work light strip above door
    pushBox(pos, norm, col, 62.8, base + 5.0, hz, 0.9, 9.8, 18.4, [0.10, 0.12, 0.16]);
    pushBox(pos, norm, col, 62.6, base + 10.6, hz, 0.8, 0.8, 16.0, [1.0, 0.82, 0.44]);
  }

  // Windsock pole near RWY 36 threshold (West side)
  pushCylinder(pos, norm, col, -34, base, base + 10.5, 1190, 0.28, 0.18, 6, [0.88, 0.88, 0.88]);
  pushBox(pos, norm, col, -31.5, base + 9.8, 1190, 4.4, 1.3, 1.3, [0.96, 0.36, 0.12]);

  // Beacon Point Lighthouse on the offshore headland
  const lhX = LIGHTHOUSE_POS[0];
  const lhZ = LIGHTHOUSE_POS[2];
  const lhY = sampleTerrainHeight(lhX, lhZ);
  LIGHTHOUSE_POS[1] = lhY;
  pushCylinder(pos, norm, col, lhX, lhY - 1, lhY + 12, lhZ, 6.2, 5.2, 10, [0.94, 0.93, 0.90]);
  pushCylinder(pos, norm, col, lhX, lhY + 12, lhY + 23, lhZ, 5.2, 4.4, 10, [0.84, 0.20, 0.16]);
  pushCylinder(pos, norm, col, lhX, lhY + 23, lhY + 32, lhZ, 4.4, 3.8, 10, [0.94, 0.93, 0.90]);
  pushCylinder(pos, norm, col, lhX, lhY + 32, lhY + 37, lhZ, 4.2, 4.2, 10, [1.0, 0.86, 0.45]);
  pushCylinder(pos, norm, col, lhX, lhY + 37, lhY + 42, lhZ, 4.8, 0.2, 10, [0.76, 0.18, 0.15]);

  // Sculpted faceted granite rock outcrops along coastal cliffs & mountain ridges (replaces cheap green cone trees!)
  let seed = 1337;
  const nextRand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const rockPalette = [
    [0.34, 0.31, 0.30],
    [0.40, 0.36, 0.33],
    [0.27, 0.27, 0.31],
  ];
  for (let i = 0; i < 110; i++) {
    const rxPos = (nextRand() - 0.5) * 3400;
    const rzPos = -1800 + nextRand() * 3200;
    if (Math.abs(rxPos) < 160 && rzPos > 480 && rzPos < 1360) continue;
    const h = sampleTerrainHeight(rxPos, rzPos);
    if (h < 0.5 || h > 9.5) continue; // Place coastal sea-rocks strictly along rocky waterlines

    const w = 4.5 + nextRand() * 8.5;
    const tall = 2.0 + nextRand() * 4.2;
    const rc = rockPalette[i % rockPalette.length];
    pushCylinder(pos, norm, col, rxPos, h - 1.5, h + tall, rzPos, w, w * (0.42 + nextRand() * 0.22), 6, rc);
  }

  // Dense, dark blue-spruce windbreak grove tucked compactly behind the airfield hangars only
  const sprucePalette = [
    [0.06, 0.14, 0.12],
    [0.08, 0.17, 0.13],
    [0.05, 0.12, 0.11],
  ];
  for (let i = 0; i < 64; i++) {
    const txPos = 122 + nextRand() * 75;
    const tzPos = 815 + nextRand() * 230;
    const h = sampleTerrainHeight(txPos, tzPos);
    if (h < 8) continue;
    const s = 0.65 + nextRand() * 0.55;
    const sc = sprucePalette[i % sprucePalette.length];
    for (let tier = 0; tier < 4; tier++) {
      const y0 = h + tier * 2.7 * s;
      const y1 = y0 + 5.2 * s;
      const r0 = (4.6 - tier * 0.85) * s;
      pushCylinder(pos, norm, col, txPos, y0, y1, tzPos, r0, 0.18 * s, 7, sc);
    }
  }

  return {
    positions: new Float32Array(pos),
    normals: new Float32Array(norm),
    colors: new Float32Array(col),
  };
}
