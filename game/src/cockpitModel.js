// Procedural 3D interior cockpit geometry for the original Crestline K-7.
// Uses matte anodized carbon-gunmetal tones with beveled 3D instrument bays, HUD glass combiner,
// dual rearview mirrors, animated left throttle lever, and animated right sidestick controller.

import { cross3, norm3, sub3 } from './math.js';

function createBuilder() {
  const pos = [];
  const norm = [];
  const col = [];

  function tri(a, b, c, color) {
    const n = norm3(cross3(sub3(b, a), sub3(c, a)));
    pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    norm.push(n[0], n[1], n[2], n[0], n[1], n[2], n[0], n[1], n[2]);
    col.push(color[0], color[1], color[2], color[0], color[1], color[2], color[0], color[1], color[2]);
  }

  function quad(a, b, c, d, color) {
    tri(a, b, c, color);
    tri(a, c, d, color);
  }

  function box(cx, cy, cz, sx, sy, sz, color, topColor = color) {
    const x0 = cx - sx * 0.5, x1 = cx + sx * 0.5;
    const y0 = cy - sy * 0.5, y1 = cy + sy * 0.5;
    const z0 = cz - sz * 0.5, z1 = cz + sz * 0.5;
    quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], topColor);
    quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], color);
    quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], color);
    quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], color);
    quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], color);
    quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], color);
  }

  function strut(a, b, r, color) {
    const dir = norm3(sub3(b, a));
    const ref = Math.abs(dir[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    const u = norm3(cross3(dir, ref));
    const v = norm3(cross3(dir, u));
    const ring = (p) => [
      [p[0] + (u[0] + v[0]) * r, p[1] + (u[1] + v[1]) * r, p[2] + (u[2] + v[2]) * r],
      [p[0] + (u[0] - v[0]) * r, p[1] + (u[1] - v[1]) * r, p[2] + (u[2] - v[2]) * r],
      [p[0] + (-u[0] - v[0]) * r, p[1] + (-u[1] - v[1]) * r, p[2] + (-u[2] - v[2]) * r],
      [p[0] + (-u[0] + v[0]) * r, p[1] + (-u[1] + v[1]) * r, p[2] + (-u[2] + v[2]) * r],
    ];
    const rA = ring(a);
    const rB = ring(b);
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      quad(rA[i], rA[j], rB[j], rB[i], color);
    }
  }

  function finish() {
    return {
      positions: new Float32Array(pos),
      normals: new Float32Array(norm),
      colors: new Float32Array(col),
    };
  }

  return { tri, quad, box, strut, finish };
}

// Cockpit eye sits at local [0, 1.13, -0.54] looking slightly down over the 3D glare shield & 3 MFD bays.
export function buildCockpitMeshes() {
  const carbon = [0.06, 0.08, 0.11];
  const gunmetal = [0.10, 0.13, 0.17];
  const bezel = [0.16, 0.20, 0.25];
  const grip = [0.05, 0.06, 0.08];
  const crimson = [0.80, 0.20, 0.13];
  const amber = [0.95, 0.66, 0.18];
  const pearl = [0.86, 0.84, 0.79];
  const screenWell = [0.03, 0.07, 0.10];

  // 1. Main 3D Cockpit Interior (Glare Shield, Sloped Instrument Deck, Side Consoles, Canopy Bow & Nose Hood)
  const tub = createBuilder();

  // Exterior anti-glare nose cowl & wing roots visible through windshield
  tub.box(0, 0.62, -2.55, 0.88, 0.20, 2.20, carbon, [0.10, 0.12, 0.16]);
  tub.box(0, 0.73, -3.48, 0.48, 0.07, 0.58, crimson, crimson);
  for (const side of [-1, 1]) {
    tub.box(side * 2.15, 0.30, -1.05, 2.7, 0.14, 1.4, pearl, pearl);
    tub.box(side * 3.12, 0.38, -0.95, 0.62, 0.04, 1.2, crimson, crimson);
  }

  // Thick Sculpted 3D Glare Shield Coaming (matte carbon-titanium catching warm sunset rim!)
  tub.box(0, 0.86, -1.42, 1.38, 0.065, 0.42, carbon, gunmetal);
  tub.box(0, 0.895, -1.23, 1.22, 0.035, 0.08, grip, bezel);
  // Raised center HUD combiner pedestal + subtle standby compass cap
  tub.box(0, 0.91, -1.35, 0.32, 0.05, 0.24, carbon, bezel);

  // Angled Main Instrument Panel Bulkhead recessed cleanly beneath glare shield
  tub.quad([-0.68, 0.46, -1.20], [0.68, 0.46, -1.20], [0.68, 0.84, -1.31], [-0.68, 0.84, -1.31], carbon);

  // 3D Beveled MFD Screen Frames (Left Nav Radar, Center PFD, Right Engine/Annunciators)
  const bays = [
    { cx: -0.37, w: 0.275, h: 0.225 },
    { cx: 0.0, w: 0.315, h: 0.255 },
    { cx: 0.37, w: 0.275, h: 0.225 },
  ];
  for (const b of bays) {
    const cy = 0.695;
    const cz = -1.26;
    tub.box(b.cx, cy, cz - 0.015, b.w + 0.034, b.h + 0.034, 0.03, bezel, [0.22, 0.26, 0.32]);
    tub.box(b.cx, cy, cz + 0.002, b.w, b.h, 0.01, screenWell);
    for (let k = -1; k <= 1; k++) {
      tub.box(b.cx + k * (b.w * 0.28), cy - b.h * 0.5 - 0.01, cz + 0.008, 0.026, 0.013, 0.014, gunmetal);
    }
  }

  // Sloped Left & Right 3D Side Consoles + Canopy Sill Rails + Switches
  for (const side of [-1, 1]) {
    tub.box(side * 0.64, 0.58, -0.84, 0.28, 0.24, 1.05, carbon, gunmetal);
    tub.box(side * 0.72, 0.76, -0.86, 0.10, 0.06, 1.15, gunmetal, bezel);
    for (let k = 0; k < 4; k++) {
      const sz = -1.12 + k * 0.11;
      tub.box(side * 0.58, 0.71, sz, 0.055, 0.022, 0.04, k === 0 ? amber : bezel);
    }
    // Ejection-seat headrest peripheral bolsters
    tub.box(side * 0.55, 1.12, -0.30, 0.14, 0.34, 0.14, [0.14, 0.11, 0.10], [0.20, 0.15, 0.13]);
  }

  // Left Throttle Quadrant Track Rail + Right Sidestick Mounting Pod (both clearly visible in cockpit!)
  tub.box(-0.56, 0.72, -1.00, 0.095, 0.036, 0.30, grip, bezel);
  tub.box(-0.56, 0.742, -1.00, 0.020, 0.010, 0.24, amber);
  tub.box(0.56, 0.71, -0.99, 0.11, 0.045, 0.14, grip, bezel);

  // Sleek Matte-Carbon 3D Canopy Arch Bow & Angled Windshield Pillars
  const archPts = [
    [-0.76, 0.78, -1.10],
    [-0.68, 1.18, -1.24],
    [-0.44, 1.46, -1.28],
    [0.0, 1.54, -1.30],
    [0.44, 1.46, -1.28],
    [0.68, 1.18, -1.24],
    [0.76, 0.78, -1.10],
  ];
  for (let i = 0; i < archPts.length - 1; i++) {
    tub.strut(archPts[i], archPts[i + 1], 0.022, carbon);
  }
  tub.strut([-0.68, 1.18, -1.24], [-0.78, 0.80, -0.54], 0.016, gunmetal);
  tub.strut([0.68, 1.18, -1.24], [0.78, 0.80, -0.54], 0.016, gunmetal);

  // Sleek Dark-Titanium HUD Combiner Side Arms framing the central HUD projection
  tub.strut([-0.19, 0.92, -1.34], [-0.20, 1.24, -1.29], 0.0065, gunmetal);
  tub.strut([0.19, 0.92, -1.34], [0.20, 1.24, -1.29], 0.0065, gunmetal);
  tub.strut([-0.20, 1.24, -1.29], [0.20, 1.24, -1.29], 0.0055, gunmetal);

  // Dual Compact Matte-Carbon Canopy Rearview Mirror Housings
  for (const side of [-1, 1]) {
    tub.box(side * 0.36, 1.42, -1.25, 0.135, 0.048, 0.030, carbon, gunmetal);
    tub.strut([side * 0.36, 1.46, -1.27], [side * 0.36, 1.44, -1.25], 0.006, gunmetal);
  }

  // 2. Reflective Glass Elements (Translucent Emerald-Tinted HUD Combiner + Sky-Reflecting Rearview Mirrors)
  const glass = createBuilder();
  glass.quad(
    [-0.19, 0.93, -1.34], [0.19, 0.93, -1.34],
    [0.19, 1.23, -1.29], [-0.19, 1.23, -1.29],
    [0.12, 0.56, 0.38],
  );
  for (const side of [-1, 1]) {
    const mx = side * 0.36;
    glass.quad(
      [mx - 0.058, 1.402, -1.233], [mx + 0.058, 1.402, -1.233],
      [mx + 0.058, 1.438, -1.233], [mx - 0.058, 1.438, -1.233],
      [0.24, 0.38, 0.54],
    );
  }

  // 3. Animated 3D Right Sidestick Controller (pivoted at origin, placed on right console at [0.56, 0.72, -0.99])
  const stick = createBuilder();
  stick.box(0, 0.025, 0, 0.075, 0.05, 0.075, grip);
  stick.strut([0, 0.03, 0], [0, 0.16, 0.015], 0.013, bezel);
  stick.box(0, 0.18, 0.02, 0.042, 0.095, 0.048, grip, gunmetal);
  stick.box(0, 0.228, 0.014, 0.052, 0.022, 0.052, bezel);
  stick.box(0, 0.20, -0.012, 0.015, 0.032, 0.022, crimson);
  stick.box(-0.012, 0.238, 0.018, 0.016, 0.016, 0.016, amber);

  // 4. Animated 3D Left Throttle Lever (pivoted at origin, slides along left console at [-0.56, 0.73, -1.00])
  const throttle = createBuilder();
  throttle.strut([0, 0, 0], [0, 0.12, 0], 0.012, bezel);
  throttle.box(0.02, 0.135, 0, 0.115, 0.040, 0.056, grip, gunmetal);
  throttle.box(0.058, 0.146, -0.012, 0.022, 0.016, 0.016, crimson);
  throttle.box(-0.02, 0.146, 0.012, 0.020, 0.015, 0.015, amber);

  return {
    tub: tub.finish(),
    glass: glass.finish(),
    stick: stick.finish(),
    throttle: throttle.finish(),
  };
}
