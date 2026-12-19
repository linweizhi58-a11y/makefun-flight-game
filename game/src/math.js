// Vector, matrix, quaternion, and flight-angle utilities for Cloudridge Run.

export const DEG2RAD = Math.PI / 180;
export const RAD2DEG = 180 / Math.PI;
export const MPS_TO_KT = 1.943844;
export const M_TO_FT = 3.28084;
export const MPS_TO_FPM = 196.8504;

export function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

export function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

export function damp(current, target, lambda, dt) {
  return lerp(current, target, 1 - Math.exp(-lambda * dt));
}

export function vec3(x = 0, y = 0, z = 0) {
  return [x, y, z];
}

export function add3(a, b) {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

export function sub3(a, b) {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

export function scale3(a, s) {
  return [a[0] * s, a[1] * s, a[2] * s];
}

export function dot3(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

export function cross3(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

export function len3(a) {
  return Math.hypot(a[0], a[1], a[2]);
}

export function dist3(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

export function norm3(a) {
  const l = Math.hypot(a[0], a[1], a[2]);
  if (l < 1e-8) return [0, 0, -1];
  return [a[0] / l, a[1] / l, a[2] / l];
}

export function rotateAroundAxis(v, axis, angle) {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const d = dot3(axis, v);
  const cr = cross3(axis, v);
  return [
    v[0] * c + cr[0] * s + axis[0] * d * (1 - c),
    v[1] * c + cr[1] * s + axis[1] * d * (1 - c),
    v[2] * c + cr[2] * s + axis[2] * d * (1 - c),
  ];
}

export function orthonormalizeBasis(right, up, forward) {
  const f = norm3(forward);
  const r = norm3(cross3(f, up));
  const u = norm3(cross3(r, f));
  return { right: r, up: u, forward: f };
}

export function basisFromEuler(headingDeg, pitchDeg, rollDeg) {
  const h = headingDeg * DEG2RAD;
  const p = pitchDeg * DEG2RAD;
  const r = rollDeg * DEG2RAD;

  // Heading 0 = North (-Z), 90 = East (+X), 180 = South (+Z), 270 = West (-X)
  let forward = [Math.sin(h), 0, -Math.cos(h)];
  let up = [0, 1, 0];
  let right = norm3(cross3(forward, up));

  if (Math.abs(p) > 1e-6) {
    forward = rotateAroundAxis(forward, right, p);
    up = rotateAroundAxis(up, right, p);
  }
  if (Math.abs(r) > 1e-6) {
    // Positive roll = bank right (right wing drops)
    right = rotateAroundAxis(right, forward, -r);
    up = rotateAroundAxis(up, forward, -r);
  }
  return orthonormalizeBasis(right, up, forward);
}

export function extractFlightAngles(right, up, forward) {
  // Heading in [0, 360), 0 = North (-Z), 90 = East (+X)
  let heading = Math.atan2(forward[0], -forward[2]) * RAD2DEG;
  if (heading < 0) heading += 360;

  // Pitch in [-90, 90], positive = nose up
  const pitch = Math.asin(clamp(forward[1], -1, 1)) * RAD2DEG;

  // Bank/Roll in [-180, 180], positive = right wing down
  const horizRight = norm3(cross3(forward, [0, 1, 0]));
  const horizUp = cross3(horizRight, forward);
  const roll = Math.atan2(-dot3(right, horizUp), dot3(right, horizRight)) * RAD2DEG;

  return { heading, pitch, roll };
}

export function wrapAngleDelta(targetDeg, currentDeg) {
  let d = (targetDeg - currentDeg + 540) % 360 - 180;
  if (d < -180) d += 360;
  return d;
}

export function mat4Identity() {
  return new Float32Array([
    1, 0, 0, 0,
    0, 1, 0, 0,
    0, 0, 1, 0,
    0, 0, 0, 1,
  ]);
}

export function mat4Perspective(fovRad, aspect, near, far) {
  const f = 1 / Math.tan(fovRad * 0.5);
  const nf = 1 / (near - far);
  const m = new Float32Array(16);
  m[0] = f / aspect;
  m[5] = f;
  m[10] = (far + near) * nf;
  m[11] = -1;
  m[14] = 2 * far * near * nf;
  return m;
}

export function mat4LookAt(eye, target, up) {
  const z = norm3(sub3(eye, target));
  const x = norm3(cross3(up, z));
  const y = cross3(z, x);

  const m = new Float32Array(16);
  m[0] = x[0]; m[1] = y[0]; m[2] = z[0]; m[3] = 0;
  m[4] = x[1]; m[5] = y[1]; m[6] = z[1]; m[7] = 0;
  m[8] = x[2]; m[9] = y[2]; m[10] = z[2]; m[11] = 0;
  m[12] = -dot3(x, eye);
  m[13] = -dot3(y, eye);
  m[14] = -dot3(z, eye);
  m[15] = 1;
  return m;
}

export function mat4FromBasis(pos, right, up, forward) {
  // Local aircraft space: +X = right, +Y = up, -Z = forward (so +Z = tail/aft)
  return new Float32Array([
    right[0], right[1], right[2], 0,
    up[0], up[1], up[2], 0,
    -forward[0], -forward[1], -forward[2], 0,
    pos[0], pos[1], pos[2], 1,
  ]);
}

export function mat4Multiply(a, b) {
  const out = new Float32Array(16);
  for (let col = 0; col < 4; col++) {
    const b0 = b[col * 4];
    const b1 = b[col * 4 + 1];
    const b2 = b[col * 4 + 2];
    const b3 = b[col * 4 + 3];
    out[col * 4] = a[0] * b0 + a[4] * b1 + a[8] * b2 + a[12] * b3;
    out[col * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9] * b2 + a[13] * b3;
    out[col * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
    out[col * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
  }
  return out;
}

export function mat4Translate(x, y, z) {
  const m = mat4Identity();
  m[12] = x; m[13] = y; m[14] = z;
  return m;
}

export function mat4RotateX(rad) {
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return new Float32Array([
    1, 0, 0, 0,
    0, c, s, 0,
    0, -s, c, 0,
    0, 0, 0, 1,
  ]);
}

export function mat4RotateY(rad) {
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return new Float32Array([
    c, 0, -s, 0,
    0, 1, 0, 0,
    s, 0, c, 0,
    0, 0, 0, 1,
  ]);
}

export function mat4RotateZ(rad) {
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return new Float32Array([
    c, s, 0, 0,
    -s, c, 0, 0,
    0, 0, 1, 0,
    0, 0, 0, 1,
  ]);
}

export function mat4Scale(sx, sy, sz) {
  return new Float32Array([
    sx, 0, 0, 0,
    0, sy, 0, 0,
    0, 0, sz, 0,
    0, 0, 0, 1,
  ]);
}

export function projectPoint(worldPos, viewProj, width, height) {
  const x = worldPos[0];
  const y = worldPos[1];
  const z = worldPos[2];
  const cx = viewProj[0] * x + viewProj[4] * y + viewProj[8] * z + viewProj[12];
  const cy = viewProj[1] * x + viewProj[5] * y + viewProj[9] * z + viewProj[13];
  const cz = viewProj[2] * x + viewProj[6] * y + viewProj[10] * z + viewProj[14];
  const cw = viewProj[3] * x + viewProj[7] * y + viewProj[11] * z + viewProj[15];
  if (cw <= 0.05) {
    return { visible: false, behind: true, x: 0, y: 0, ndcX: cx / (cw || -1), ndcY: cy / (cw || -1) };
  }
  const ndcX = cx / cw;
  const ndcY = cy / cw;
  const ndcZ = cz / cw;
  return {
    visible: ndcX >= -1 && ndcX <= 1 && ndcY >= -1 && ndcY <= 1 && ndcZ >= -1 && ndcZ <= 1,
    behind: false,
    x: (ndcX * 0.5 + 0.5) * width,
    y: (0.5 - ndcY * 0.5) * height,
    ndcX,
    ndcY,
    depth: cw,
  };
}
