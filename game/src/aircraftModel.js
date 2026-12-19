// Procedural 3D aircraft geometry for the Crestline K-7 alpine bush-racer.
// Built as modular sub-meshes so ailerons, elevators, rudder, propeller, and landing gear animate live.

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

  // Lofted fuselage/wing section connecting two 4-corner or N-point rings along Z or X
  function loftRings(ringA, ringB, color, capA = false, capB = false) {
    const n = ringA.length;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      quad(ringA[i], ringA[j], ringB[j], ringB[i], color);
    }
    if (capA) {
      const cA = [0, 0, 0];
      for (const p of ringA) { cA[0] += p[0] / n; cA[1] += p[1] / n; cA[2] += p[2] / n; }
      for (let i = 0; i < n; i++) tri(cA, ringA[(i + 1) % n], ringA[i], color);
    }
    if (capB) {
      const cB = [0, 0, 0];
      for (const p of ringB) { cB[0] += p[0] / n; cB[1] += p[1] / n; cB[2] += p[2] / n; }
      for (let i = 0; i < n; i++) tri(cB, ringB[i], ringB[(i + 1) % n], color);
    }
  }

  function ovalRingZ(z, rx, ry, cy, segs = 10) {
    const pts = [];
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      pts.push([Math.cos(a) * rx, cy + Math.sin(a) * ry, z]);
    }
    return pts;
  }

  function finish() {
    return {
      positions: new Float32Array(pos),
      normals: new Float32Array(norm),
      colors: new Float32Array(col),
    };
  }

  return { tri, quad, box, loftRings, ovalRingZ, finish };
}

// Local space: -Z is Nose (forward), +Z is Tail (aft), +X is Right wing, +Y is Up.
// Wingspan ~ 11.4 m, Length ~ 8.6 m (slightly heroic proportions for crisp readability in chase view).
export function buildAircraftMeshes() {
  const ivory = [0.94, 0.92, 0.87];
  const slate = [0.17, 0.20, 0.25];
  const crimson = [0.89, 0.25, 0.14];
  const amber = [0.97, 0.68, 0.18];
  const silver = [0.74, 0.78, 0.82];
  const canopyGlass = [0.16, 0.36, 0.52];
  const rubber = [0.10, 0.11, 0.13];

  // 1. Main Airframe
  const body = createBuilder();

  // Sculpted fuselage stations from nose (-Z) to tail (+Z)
  const rNose = body.ovalRingZ(-4.15, 0.22, 0.20, 0.02, 10);
  const rCowl = body.ovalRingZ(-3.35, 0.64, 0.58, 0.04, 10);
  const rFront = body.ovalRingZ(-1.85, 0.76, 0.72, 0.08, 10);
  const rMid = body.ovalRingZ(-0.15, 0.74, 0.70, 0.08, 10);
  const rAft = body.ovalRingZ(2.25, 0.44, 0.48, 0.14, 10);
  const rTail = body.ovalRingZ(4.25, 0.14, 0.26, 0.24, 10);

  body.loftRings(rNose, rCowl, crimson, true, false);
  body.loftRings(rCowl, rFront, ivory, false, false);
  body.loftRings(rFront, rMid, ivory, false, false);
  body.loftRings(rMid, rAft, ivory, false, false);
  body.loftRings(rAft, rTail, crimson, false, true);

  // Side racing livery accent stripes along fuselage flanks
  for (const side of [-1, 1]) {
    body.box(side * 0.74, 0.06, -0.8, 0.08, 0.22, 3.2, crimson);
    body.box(side * 0.75, -0.09, -0.8, 0.08, 0.09, 3.1, amber);
  }

  // Dark anti-glare nose cowl deck & engine intake scoop
  body.box(0, 0.62, -2.55, 0.66, 0.14, 1.45, slate);
  body.box(0, -0.52, -3.15, 0.56, 0.24, 0.85, slate);

  // Bubble canopy glass + canopy spine arch + cockpit coaming
  const c0 = body.ovalRingZ(-1.85, 0.54, 0.26, 0.58, 8);
  const c1 = body.ovalRingZ(-0.95, 0.60, 0.52, 0.68, 8);
  const c2 = body.ovalRingZ(0.25, 0.56, 0.46, 0.66, 8);
  const c3 = body.ovalRingZ(1.45, 0.30, 0.22, 0.48, 8);
  body.loftRings(c0, c1, canopyGlass, true, false);
  body.loftRings(c1, c2, canopyGlass, false, false);
  body.loftRings(c2, c3, canopyGlass, false, true);
  // Canopy structural bow frame
  body.box(0, 1.15, -0.55, 1.02, 0.09, 0.12, slate);
  body.box(0, 0.84, -1.70, 0.96, 0.09, 0.12, slate);

  // Swept tapered Main Wings (Left & Right) with airfoil cross-section
  for (const side of [-1, 1]) {
    const airfoil = (x, chord, thick, zLead, yOff) => [
      [x, yOff + thick * 0.15, zLead],
      [x, yOff + thick * 0.65, zLead + chord * 0.30],
      [x, yOff + thick * 0.30, zLead + chord * 0.82],
      [x, yOff - thick * 0.05, zLead + chord],
      [x, yOff - thick * 0.32, zLead + chord * 0.35],
    ];
    const root = airfoil(side * 0.68, 2.05, 0.34, -1.35, 0.18);
    const midW = airfoil(side * 3.15, 1.68, 0.25, -1.05, 0.32);
    const tip = airfoil(side * 5.65, 1.08, 0.15, -0.62, 0.48);

    if (side > 0) {
      body.loftRings(root, midW, ivory, false, false);
      body.loftRings(midW, tip, ivory, false, true);
    } else {
      body.loftRings(midW, root, ivory, false, false);
      body.loftRings(tip, midW, ivory, true, false);
    }

    // Crimson racing wingtip chevrons & wingtip winglets/pods
    body.box(side * 4.55, 0.52, -0.18, 1.45, 0.06, 1.12, crimson);
    body.box(side * 5.72, 0.62, -0.15, 0.14, 0.44, 1.05, crimson);
    // Wingtip fairing pod
    body.box(side * 5.72, 0.44, -0.18, 0.22, 0.20, 1.38, slate);
    // Flaps inner trailing visual trim
    body.box(side * 1.95, 0.24, 0.68, 2.15, 0.09, 0.34, silver);
    // Underwing aerodynamic strut
    body.box(side * 2.05, -0.12, -0.32, 2.35, 0.08, 0.14, slate);
  }

  // Horizontal Tail Stabilizer (fixed front part)
  for (const side of [-1, 1]) {
    body.box(side * 1.15, 0.32, 3.62, 1.95, 0.11, 0.72, ivory, ivory);
    body.box(side * 1.95, 0.34, 3.65, 0.38, 0.12, 0.74, crimson);
  }

  // Vertical Tail Fin (swept crimson & ivory crest)
  const vBase = [
    [-0.10, 0.35, 2.55], [0.10, 0.35, 2.55],
    [0.10, 0.35, 3.95], [-0.10, 0.35, 3.95],
  ];
  const vTop = [
    [-0.07, 2.12, 3.45], [0.07, 2.12, 3.45],
    [0.07, 2.12, 4.18], [-0.07, 2.12, 4.18],
  ];
  body.loftRings(vBase, vTop, crimson, false, true);
  // Amber tail stripe
  body.box(0, 1.55, 3.65, 0.19, 0.24, 0.72, amber);

  // Exhaust pipes & glowing engine thruster ring
  for (const side of [-1, 1]) {
    body.box(side * 0.45, -0.35, -2.55, 0.16, 0.16, 0.95, slate);
  }

  // 2. Animated Ailerons (pivoted around local origin [0, 0, 0], placed at hinge point in renderer)
  const aileronL = createBuilder();
  aileronL.box(-1.05, 0, 0.20, 2.05, 0.09, 0.40, crimson);
  const aileronR = createBuilder();
  aileronR.box(1.05, 0, 0.20, 2.05, 0.09, 0.40, crimson);

  // 3. Animated Elevator
  const elevator = createBuilder();
  elevator.box(0, 0, 0.22, 3.95, 0.09, 0.44, crimson);

  // 4. Animated Rudder
  const rudder = createBuilder();
  rudder.box(0, 0.78, 0.26, 0.12, 1.56, 0.52, ivory);

  // 5. Spinning Propeller & Metallic Spinner (pivoted at nose [0, 0.02, -4.25])
  const prop = createBuilder();
  const sp0 = prop.ovalRingZ(0.18, 0.32, 0.32, 0, 10);
  const sp1 = prop.ovalRingZ(-0.46, 0.04, 0.04, 0, 10);
  prop.loftRings(sp0, sp1, silver, true, true);
  // Three swept blades with yellow warning tips
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const b0 = [ca * 0.22 - sa * 0.08, sa * 0.22 + ca * 0.08, -0.02];
    const b1 = [ca * 0.22 + sa * 0.08, sa * 0.22 - ca * 0.08, -0.05];
    const b2 = [ca * 1.18 + sa * 0.05, sa * 1.18 - ca * 0.05, -0.05];
    const b3 = [ca * 1.18 - sa * 0.05, sa * 1.18 + ca * 0.05, -0.02];
    prop.quad(b0, b1, b2, b3, slate);
    prop.quad(b3, b2, b1, b0, slate);
    // Yellow blade tip
    const t0 = [ca * 1.18 - sa * 0.05, sa * 1.18 + ca * 0.05, -0.02];
    const t1 = [ca * 1.18 + sa * 0.05, sa * 1.18 - ca * 0.05, -0.05];
    const t2 = [ca * 1.38 + sa * 0.03, sa * 1.38 - ca * 0.03, -0.05];
    const t3 = [ca * 1.38 - sa * 0.03, sa * 1.38 + ca * 0.03, -0.02];
    prop.quad(t0, t1, t2, t3, amber);
    prop.quad(t3, t2, t1, t0, amber);
  }

  // 6. Retractable Tricycle Landing Gear (pivoted under belly)
  const gear = createBuilder();
  // Nose gear strut + wheel
  gear.box(0, -0.52, -2.55, 0.14, 0.88, 0.14, silver);
  gear.box(0, -0.96, -2.55, 0.24, 0.44, 0.44, rubber);
  // Main left & right gear struts + fairings + wheels
  for (const side of [-1, 1]) {
    gear.box(side * 1.38, -0.46, -0.18, 0.16, 0.92, 0.18, silver);
    gear.box(side * 1.48, -0.94, -0.18, 0.28, 0.56, 0.56, rubber);
    gear.box(side * 1.48, -0.82, -0.18, 0.32, 0.26, 0.68, crimson);
  }

  return {
    airframe: body.finish(),
    aileronL: aileronL.finish(),
    aileronR: aileronR.finish(),
    elevator: elevator.finish(),
    rudder: rudder.finish(),
    propeller: prop.finish(),
    gear: gear.finish(),
  };
}
