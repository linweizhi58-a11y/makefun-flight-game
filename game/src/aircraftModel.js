// Procedural 3D aircraft geometry for the Crestline K-7 alpine bush-racer.
// Uses smooth radial normals for sculpted fuselage & glossy glass canopy, crisp livery markings,
// animated control surfaces, retractable landing gear, and a motion-blur propeller disc.

import { cross3, norm3, sub3 } from './math.js';

function createBuilder() {
  const pos = [];
  const norm = [];
  const col = [];

  function pushVert(p, n, c) {
    pos.push(p[0], p[1], p[2]);
    norm.push(n[0], n[1], n[2]);
    col.push(c[0], c[1], c[2]);
  }

  function tri(a, b, c, color) {
    const n = norm3(cross3(sub3(b, a), sub3(c, a)));
    pushVert(a, n, color);
    pushVert(b, n, color);
    pushVert(c, n, color);
  }

  function quad(a, b, c, d, color) {
    tri(a, b, c, color);
    tri(a, c, d, color);
  }

  function smoothQuad(a, b, c, d, na, nb, nc, nd, color) {
    pushVert(a, na, color); pushVert(b, nb, color); pushVert(c, nc, color);
    pushVert(a, na, color); pushVert(c, nc, color); pushVert(d, nd, color);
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

  // Smooth-normal lofted section for gleaming curved aluminum fuselage & bubble canopy
  function smoothLoftOval(specA, specB, color, segs = 16, capA = false, capB = false) {
    const ringPts = (s) => {
      const pts = [];
      const nrms = [];
      for (let i = 0; i < segs; i++) {
        const a = (i / segs) * Math.PI * 2;
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        pts.push([ca * s.rx, s.cy + sa * s.ry, s.z]);
        nrms.push(norm3([ca / Math.max(0.08, s.rx), sa / Math.max(0.08, s.ry), s.nz ?? 0]));
      }
      return { pts, nrms };
    };
    const A = ringPts(specA);
    const B = ringPts(specB);
    for (let i = 0; i < segs; i++) {
      const j = (i + 1) % segs;
      smoothQuad(A.pts[i], A.pts[j], B.pts[j], B.pts[i], A.nrms[i], A.nrms[j], B.nrms[j], B.nrms[i], color);
    }
    if (capA) {
      const c = [0, specA.cy, specA.z];
      for (let i = 0; i < segs; i++) tri(c, A.pts[(i + 1) % segs], A.pts[i], color);
    }
    if (capB) {
      const c = [0, specB.cy, specB.z];
      for (let i = 0; i < segs; i++) tri(c, B.pts[i], B.pts[(i + 1) % segs], color);
    }
  }

  function finish() {
    return {
      positions: new Float32Array(pos),
      normals: new Float32Array(norm),
      colors: new Float32Array(col),
    };
  }

  return { tri, quad, box, loftRings, smoothLoftOval, finish };
}

// Local space: -Z is Nose (forward), +Z is Tail (aft), +X is Right wing, +Y is Up.
export function buildAircraftMeshes() {
  const pearl = [0.95, 0.93, 0.89];
  const slate = [0.15, 0.18, 0.23];
  const charcoal = [0.22, 0.25, 0.30];
  const crimson = [0.88, 0.22, 0.13];
  const gold = [0.98, 0.70, 0.20];
  const silver = [0.80, 0.84, 0.88];
  const rubber = [0.09, 0.10, 0.12];
  const canopyTint = [0.14, 0.32, 0.48];

  // 1. Sculpted Smooth-Normal Main Airframe
  const body = createBuilder();

  const stNose = { z: -4.18, rx: 0.24, ry: 0.22, cy: 0.02, nz: -0.55 };
  const stCowl = { z: -3.35, rx: 0.65, ry: 0.59, cy: 0.04, nz: -0.22 };
  const stFront = { z: -1.85, rx: 0.77, ry: 0.73, cy: 0.08, nz: -0.04 };
  const stMid = { z: -0.15, rx: 0.75, ry: 0.71, cy: 0.08, nz: 0.04 };
  const stAft = { z: 2.25, rx: 0.44, ry: 0.48, cy: 0.14, nz: 0.14 };
  const stTail = { z: 4.25, rx: 0.15, ry: 0.26, cy: 0.24, nz: 0.26 };

  body.smoothLoftOval(stNose, stCowl, crimson, 16, true, false);
  body.smoothLoftOval(stCowl, stFront, pearl, 16, false, false);
  body.smoothLoftOval(stFront, stMid, pearl, 16, false, false);
  body.smoothLoftOval(stMid, stAft, pearl, 16, false, false);
  body.smoothLoftOval(stAft, stTail, crimson, 16, false, true);

  // Tapered metallic fuselage livery racing stripes, twin engine air intakes & exhaust nozzles
  for (const side of [-1, 1]) {
    body.box(side * 0.74, 0.08, -0.75, 0.07, 0.20, 3.3, crimson);
    body.box(side * 0.75, -0.06, -0.75, 0.07, 0.08, 3.2, gold);
    body.box(side * 0.58, 0.14, 1.35, 0.07, 0.14, 1.6, crimson);
    body.box(side * 0.59, 0.04, 1.35, 0.07, 0.06, 1.5, gold);
    // Sculpted lateral aerodynamic air intake scoops flanking engine cowling
    body.box(side * 0.72, -0.14, -2.55, 0.28, 0.34, 1.25, pearl, pearl);
    body.box(side * 0.72, -0.14, -3.16, 0.22, 0.24, 0.08, [0.05, 0.07, 0.10]);
    body.box(side * 0.72, 0.04, -2.55, 0.28, 0.05, 1.22, crimson);
    // Twin metallic exhaust tailpipe fairings & recessed heat-shield ducts
    body.box(side * 0.46, -0.36, -2.32, 0.18, 0.18, 1.05, charcoal);
    body.box(side * 0.46, -0.36, -1.78, 0.14, 0.14, 0.22, silver);
    // Aft fuselage twin jet-assist exhaust vents
    body.box(side * 0.28, -0.12, 3.72, 0.18, 0.16, 0.72, charcoal);
  }

  // Dark anti-glare nose cowl deck, chin intake & detailed cockpit interior + pilot helmet silhouette
  body.box(0, 0.63, -2.55, 0.64, 0.12, 1.48, slate);
  body.box(0, -0.54, -3.12, 0.58, 0.24, 0.88, slate);
  body.box(0, -0.54, -3.54, 0.46, 0.16, 0.08, [0.06, 0.08, 0.10]);
  // Ejection-seat headrest, pilot shoulders, aviation helmet & gold-tinted visor visible inside glass canopy!
  body.box(0, 0.76, -0.32, 0.46, 0.48, 0.18, charcoal);
  body.box(0, 0.70, -0.62, 0.50, 0.26, 0.26, slate);
  body.smoothLoftOval(
    { z: -0.52, rx: 0.17, ry: 0.18, cy: 0.94, nz: 0.35 },
    { z: -0.78, rx: 0.15, ry: 0.16, cy: 0.93, nz: -0.45 },
    pearl, 10, true, true,
  );
  body.box(0, 0.94, -0.76, 0.24, 0.10, 0.12, gold); // Reflective pilot helmet visor
  body.box(0, 0.76, -1.35, 0.66, 0.24, 0.45, slate);
  // Canopy structural frame bows & dorsal VHF blade antenna
  body.box(0, 1.15, -0.58, 1.04, 0.09, 0.12, slate);
  body.box(0, 0.84, -1.72, 0.98, 0.09, 0.12, slate);
  body.box(0, 0.86, 1.65, 0.05, 0.48, 0.24, pearl);

  // Swept tapered Main Wings (Left & Right) with racing chevrons & registration markings ("K7")
  for (const side of [-1, 1]) {
    const airfoil = (x, chord, thick, zLead, yOff) => [
      [x, yOff + thick * 0.14, zLead],
      [x, yOff + thick * 0.66, zLead + chord * 0.28],
      [x, yOff + thick * 0.34, zLead + chord * 0.78],
      [x, yOff - thick * 0.05, zLead + chord],
      [x, yOff - thick * 0.32, zLead + chord * 0.34],
    ];
    const root = airfoil(side * 0.68, 2.08, 0.34, -1.36, 0.18);
    const midW = airfoil(side * 3.18, 1.70, 0.25, -1.04, 0.32);
    const tip = airfoil(side * 5.68, 1.10, 0.15, -0.60, 0.48);

    if (side > 0) {
      body.loftRings(root, midW, pearl, false, false);
      body.loftRings(midW, tip, pearl, false, true);
    } else {
      body.loftRings(midW, root, pearl, false, false);
      body.loftRings(tip, midW, pearl, true, false);
    }

    // Crisp upper-wing livery: crimson outer wingtip band + gold sunburst stripe + dark slate code mark
    body.box(side * 4.62, 0.52, -0.16, 1.52, 0.055, 1.16, crimson);
    body.box(side * 3.74, 0.47, -0.22, 0.24, 0.055, 1.38, gold);
    // Stylized geometric registration bars on wing top ("07")
    body.box(side * 2.45, 0.42, -0.34, 0.74, 0.04, 0.14, slate);
    body.box(side * 2.45, 0.42, -0.02, 0.74, 0.04, 0.14, slate);
    body.box(side * 2.74, 0.42, -0.18, 0.14, 0.04, 0.44, slate);

    // Sculpted wingtip canted winglets & aerodynamic tip pods
    body.box(side * 5.75, 0.64, -0.14, 0.13, 0.48, 1.06, crimson);
    body.box(side * 5.75, 0.44, -0.18, 0.24, 0.22, 1.44, silver);
    // Silver flap track fairing & underwing structural strut
    body.box(side * 1.95, 0.24, 0.68, 2.15, 0.09, 0.34, silver);
    body.box(side * 2.05, -0.12, -0.32, 2.38, 0.08, 0.14, charcoal);
  }
  // Pitot tube on port wing leading edge
  body.box(-3.6, 0.32, -1.35, 0.06, 0.06, 0.72, silver);

  // Horizontal Tail Stabilizer with crimson wingtip trim
  for (const side of [-1, 1]) {
    body.box(side * 1.15, 0.32, 3.62, 1.98, 0.11, 0.74, pearl, pearl);
    body.box(side * 1.96, 0.34, 3.64, 0.42, 0.12, 0.76, crimson);
    body.box(side * 1.66, 0.34, 3.64, 0.12, 0.12, 0.75, gold);
  }

  // Swept Vertical Tail Fin with crimson & gold speed flash
  const vBase = [
    [-0.10, 0.35, 2.52], [0.10, 0.35, 2.52],
    [0.10, 0.35, 3.96], [-0.10, 0.35, 3.96],
  ];
  const vTop = [
    [-0.07, 2.16, 3.45], [0.07, 2.16, 3.45],
    [0.07, 2.16, 4.20], [-0.07, 2.16, 4.20],
  ];
  body.loftRings(vBase, vTop, crimson, false, true);
  body.box(0, 1.56, 3.66, 0.19, 0.22, 0.74, gold);
  body.box(0, 1.24, 3.52, 0.19, 0.12, 0.86, pearl);

  // 2. Dedicated Smooth-Normal Glossy Glass Bubble Canopy
  const canopy = createBuilder();
  const c0 = { z: -1.86, rx: 0.54, ry: 0.26, cy: 0.58, nz: -0.45 };
  const c1 = { z: -0.95, rx: 0.61, ry: 0.53, cy: 0.68, nz: -0.12 };
  const c2 = { z: 0.26, rx: 0.57, ry: 0.47, cy: 0.66, nz: 0.15 };
  const c3 = { z: 1.48, rx: 0.30, ry: 0.22, cy: 0.48, nz: 0.45 };
  canopy.smoothLoftOval(c0, c1, canopyTint, 16, true, false);
  canopy.smoothLoftOval(c1, c2, canopyTint, 16, false, false);
  canopy.smoothLoftOval(c2, c3, canopyTint, 16, false, true);

  // 3. Hinged Control Surfaces
  const aileronL = createBuilder();
  aileronL.box(-1.05, 0, 0.20, 2.08, 0.09, 0.40, crimson);
  const aileronR = createBuilder();
  aileronR.box(1.05, 0, 0.20, 2.08, 0.09, 0.40, crimson);

  const elevator = createBuilder();
  elevator.box(0, 0, 0.22, 3.98, 0.09, 0.44, crimson);

  const rudder = createBuilder();
  rudder.box(0, 0.80, 0.26, 0.12, 1.58, 0.52, pearl);

  // 4. Polished Spinner + 3-Blade Propeller (blades visible at idle; high RPM uses motion-blur disc)
  const spinner = createBuilder();
  spinner.smoothLoftOval(
    { z: 0.18, rx: 0.33, ry: 0.33, cy: 0, nz: 0.1 },
    { z: -0.48, rx: 0.05, ry: 0.05, cy: 0, nz: -0.9 },
    silver, 14, true, true,
  );
  const prop = createBuilder();
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const b0 = [ca * 0.22 - sa * 0.07, sa * 0.22 + ca * 0.07, -0.02];
    const b1 = [ca * 0.22 + sa * 0.07, sa * 0.22 - ca * 0.07, -0.05];
    const b2 = [ca * 1.18 + sa * 0.04, sa * 1.18 - ca * 0.04, -0.05];
    const b3 = [ca * 1.18 - sa * 0.04, sa * 1.18 + ca * 0.04, -0.02];
    prop.quad(b0, b1, b2, b3, slate);
    prop.quad(b3, b2, b1, b0, slate);
    const t0 = [ca * 1.18 - sa * 0.04, sa * 1.18 + ca * 0.04, -0.02];
    const t1 = [ca * 1.18 + sa * 0.04, sa * 1.18 - ca * 0.04, -0.05];
    const t2 = [ca * 1.38 + sa * 0.03, sa * 1.38 - ca * 0.03, -0.05];
    const t3 = [ca * 1.38 - sa * 0.03, sa * 1.38 + ca * 0.03, -0.02];
    prop.quad(t0, t1, t2, t3, gold);
    prop.quad(t3, t2, t1, t0, gold);
  }

  // 5. Retractable Tricycle Landing Gear with hinged wheel-well doors, wheel fairings & oleo links
  const gear = createBuilder();
  gear.box(0, -0.52, -2.55, 0.14, 0.88, 0.14, silver);
  gear.box(0, -0.64, -2.42, 0.10, 0.24, 0.22, charcoal);
  gear.box(0, -0.96, -2.55, 0.24, 0.44, 0.44, rubber);
  // Hinged nose wheel-well doors
  for (const side of [-1, 1]) {
    gear.box(side * 0.26, -0.52, -2.55, 0.05, 0.46, 0.64, pearl, crimson);
  }
  for (const side of [-1, 1]) {
    gear.box(side * 1.38, -0.46, -0.18, 0.16, 0.92, 0.18, silver);
    gear.box(side * 1.48, -0.94, -0.18, 0.28, 0.56, 0.56, rubber);
    gear.box(side * 1.48, -0.82, -0.18, 0.34, 0.28, 0.72, crimson);
    // Open underwing main gear bay door
    gear.box(side * 1.06, -0.42, -0.18, 0.05, 0.54, 0.72, pearl, crimson);
  }

  // 6. Volumetric Underwing LED Landing Headlight Cones (illuminates dusk/night approach!)
  const headlight = createBuilder();
  for (const side of [-1, 1]) {
    const cx = side * 2.12;
    const nearR = [];
    const farR = [];
    const segs = 10;
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      nearR.push([cx + Math.cos(a) * 0.14, 0.16 + Math.sin(a) * 0.10, -1.32]);
      farR.push([cx * 1.15 + Math.cos(a) * 3.1, -1.85 + Math.sin(a) * 1.85, -30.0]);
    }
    headlight.loftRings(nearR, farR, [1.0, 0.95, 0.82], false, false);
  }

  // 7. Faceted Airframe Debris Shard (spawned on catastrophic terrain/wingstrike crash)
  const debris = createBuilder();
  debris.box(0, 0, 0, 1.35, 0.12, 0.72, crimson, pearl);
  debris.box(0.2, 0.07, 0.05, 0.65, 0.08, 0.35, gold);

  return {
    airframe: body.finish(),
    canopy: canopy.finish(),
    aileronL: aileronL.finish(),
    aileronR: aileronR.finish(),
    elevator: elevator.finish(),
    rudder: rudder.finish(),
    spinner: spinner.finish(),
    propeller: prop.finish(),
    gear: gear.finish(),
    headlight: headlight.finish(),
    debris: debris.finish(),
  };
}
