// Professional avionics Canvas 2D HUD renderer:
// - Phosphor-green & tactical-amber flight symbology (FPM, AoA bracket, G-load, rolling tapes, target cues)
// - Pixel-exact 3D-projected backlit cockpit MFDs (Left Radar, Center PFD, Right Engine/Annunciators)
//   aligned seamlessly inside the real 3D WebGL cockpit instrument bezels!

import { clamp, dist3, projectPoint, wrapAngleDelta } from './math.js';
import { computePapiLights } from './flightModel.js';
import { getActiveObjective } from './missions.js';
import { RUNWAY, SEA_LEVEL, sampleTerrainHeight } from './terrain.js';
import { describeLighting } from './weather.js';

const FONT_MONO = 'ui-monospace, "Cascadia Mono", "Consolas", monospace';
const FONT_SANS = 'system-ui, -apple-system, "Segoe UI", sans-serif';
const HUD_GREEN = '#52ffa8';
const HUD_GREEN_SOFT = 'rgba(82, 255, 168, 0.56)';
const HUD_AMBER = '#ffbe44';
const HUD_CYAN = '#4ee8ff';

function buildRadarBackdrop(size = 152) {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  const span = 5200;
  for (let py = 0; py < size; py++) {
    const wz = ((py / size) - 0.5) * span - 250;
    for (let px = 0; px < size; px++) {
      const wx = ((px / size) - 0.5) * span;
      const h = sampleTerrainHeight(wx, wz);
      const idx = (py * size + px) * 4;
      let r, g, b;
      if (h < SEA_LEVEL) { r = 8; g = 26; b = 38; }
      else if (h < 48) { r = 18; g = 52; b = 40; }
      else if (h < 185) { r = 26; g = 68; b = 48; }
      else if (h < 310) { r = 64; g = 72; b = 62; }
      else { r = 138; g = 148; b = 146; }
      if (h > 4 && Math.abs(h % 80) < 5.5) { r += 14; g += 26; b += 16; }
      img.data[idx] = clamp(r, 0, 255);
      img.data[idx + 1] = clamp(g, 0, 255);
      img.data[idx + 2] = clamp(b, 0, 255);
      img.data[idx + 3] = 230;
    }
  }
  ctx.putImageData(img, 0, 0);
  return { canvas: c, span, zOffset: -250 };
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function pad3(n) {
  return String(((Math.round(n) % 360) + 360) % 360).padStart(3, '0');
}

function formatClock(sec) {
  const s = Math.max(0, Math.floor(sec));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

function localToWorldMat(m, x, y, z) {
  return [
    m[0] * x + m[4] * y + m[8] * z + m[12],
    m[1] * x + m[5] * y + m[9] * z + m[13],
    m[2] * x + m[6] * y + m[10] * z + m[14],
  ];
}

function projectCockpitRect(acMat, viewProj, w, h, cx, cy, cz, bw, bh) {
  const tl = projectPoint(localToWorldMat(acMat, cx - bw * 0.5, cy + bh * 0.5, cz), viewProj, w, h);
  const br = projectPoint(localToWorldMat(acMat, cx + bw * 0.5, cy - bh * 0.5, cz), viewProj, w, h);
  if (tl.behind || br.behind) return null;
  const x = Math.min(tl.x, br.x);
  const y = Math.min(tl.y, br.y);
  const rw = Math.abs(br.x - tl.x);
  const rh = Math.abs(br.y - tl.y);
  if (rw < 30 || rh < 24) return null;
  return { x, y, w: rw, h: rh };
}

function drawGlassSheen(ctx, x, y, w, h) {
  ctx.save();
  const g = ctx.createLinearGradient(x, y, x + w, y + h);
  g.addColorStop(0, 'rgba(255, 224, 170, 0.14)');
  g.addColorStop(0.32, 'rgba(255, 255, 255, 0.03)');
  g.addColorStop(0.55, 'rgba(82, 255, 168, 0.0)');
  g.addColorStop(1, 'rgba(92, 232, 255, 0.09)');
  ctx.fillStyle = g;
  ctx.fillRect(x, y, w, h);
  ctx.restore();
}

function drawGyroBall(ctx, cx, cy, r, pitchDeg, rollDeg) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.clip();
  ctx.translate(cx, cy);
  ctx.rotate((-rollDeg * Math.PI) / 180);
  const pitchPx = clamp(pitchDeg, -45, 45) * (r / 34);

  const skyG = ctx.createLinearGradient(0, -r * 1.4 + pitchPx, 0, pitchPx);
  skyG.addColorStop(0, '#0e3c66');
  skyG.addColorStop(1, '#2296c8');
  ctx.fillStyle = skyG;
  ctx.fillRect(-r * 1.6, -r * 2 + pitchPx, r * 3.2, r * 2);

  const gndG = ctx.createLinearGradient(0, pitchPx, 0, r * 1.4 + pitchPx);
  gndG.addColorStop(0, '#844b20');
  gndG.addColorStop(1, '#311b0d');
  ctx.fillStyle = gndG;
  ctx.fillRect(-r * 1.6, pitchPx, r * 3.2, r * 2);

  ctx.strokeStyle = 'rgba(255,255,255,0.92)';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(-r * 1.3, pitchPx); ctx.lineTo(r * 1.3, pitchPx);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(255,255,255,0.74)';
  ctx.lineWidth = 1.1;
  for (const deg of [-20, -10, 10, 20]) {
    const y = pitchPx - deg * (r / 34);
    const hw = Math.abs(deg) === 10 ? r * 0.24 : r * 0.36;
    ctx.beginPath();
    ctx.moveTo(-hw, y); ctx.lineTo(hw, y);
    ctx.stroke();
  }
  ctx.restore();

  ctx.save();
  for (const deg of [-45, -30, -15, 0, 15, 30, 45]) {
    const a = -Math.PI * 0.5 + (deg * Math.PI) / 180;
    ctx.strokeStyle = deg === 0 ? HUD_AMBER : 'rgba(180,255,220,0.78)';
    ctx.lineWidth = deg === 0 ? 2 : 1.2;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * (r - 5), cy + Math.sin(a) * (r - 5));
    ctx.lineTo(cx + Math.cos(a) * (r - 1), cy + Math.sin(a) * (r - 1));
    ctx.stroke();
  }
  ctx.strokeStyle = HUD_AMBER;
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(cx - r * 0.42, cy); ctx.lineTo(cx - r * 0.14, cy); ctx.lineTo(cx - r * 0.14, cy + 4);
  ctx.moveTo(cx + r * 0.42, cy); ctx.lineTo(cx + r * 0.14, cy); ctx.lineTo(cx + r * 0.14, cy + 4);
  ctx.stroke();
  ctx.fillStyle = HUD_AMBER;
  ctx.beginPath(); ctx.arc(cx, cy, 2.3, 0, Math.PI * 2); ctx.fill();

  ctx.strokeStyle = 'rgba(82, 255, 168, 0.58)';
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
  ctx.restore();
}

function drawAnalogDial(ctx, cx, cy, r, label, valueText, norm, opts = {}) {
  ctx.save();
  const bg = ctx.createRadialGradient(cx, cy - r * 0.25, r * 0.1, cx, cy, r);
  bg.addColorStop(0, '#13262e');
  bg.addColorStop(1, '#060d12');
  ctx.fillStyle = bg;
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();

  ctx.strokeStyle = opts.alert ? '#ff5247' : 'rgba(82, 255, 168, 0.50)';
  ctx.lineWidth = 1.8;
  ctx.stroke();

  const startA = Math.PI * 0.75;
  const sweep = Math.PI * 1.5;
  ctx.strokeStyle = 'rgba(255,255,255,0.12)';
  ctx.lineWidth = Math.max(3, r * 0.12);
  ctx.beginPath(); ctx.arc(cx, cy, r - 7, startA, startA + sweep); ctx.stroke();

  const clamped = clamp(norm, 0, 1);
  ctx.strokeStyle = opts.alert ? '#ff584d' : (opts.color ?? HUD_GREEN);
  ctx.beginPath(); ctx.arc(cx, cy, r - 7, startA, startA + sweep * clamped); ctx.stroke();

  const ticks = opts.ticks ?? 8;
  for (let i = 0; i <= ticks; i++) {
    const a = startA + (i / ticks) * sweep;
    const inner = i % 2 === 0 ? r - 12 : r - 9;
    ctx.strokeStyle = i % 2 === 0 ? 'rgba(220,255,235,0.78)' : 'rgba(150,220,195,0.40)';
    ctx.lineWidth = i % 2 === 0 ? 1.3 : 0.9;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * inner, cy + Math.sin(a) * inner);
    ctx.lineTo(cx + Math.cos(a) * (r - 4), cy + Math.sin(a) * (r - 4));
    ctx.stroke();
  }

  const needleA = startA + sweep * clamped;
  ctx.strokeStyle = opts.alert ? '#ff6454' : HUD_AMBER;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(cx - Math.cos(needleA) * 4, cy - Math.sin(needleA) * 4);
  ctx.lineTo(cx + Math.cos(needleA) * (r - 10), cy + Math.sin(needleA) * (r - 10));
  ctx.stroke();
  ctx.fillStyle = '#e0f5ec';
  ctx.beginPath(); ctx.arc(cx, cy, 2.8, 0, Math.PI * 2); ctx.fill();

  ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(170, 232, 206, 0.90)';
  ctx.font = `700 ${Math.max(7, Math.round(r * 0.21))}px ${FONT_SANS}`;
  ctx.fillText(label, cx, cy - r * 0.14);

  ctx.fillStyle = opts.alert ? '#ff7c6e' : '#f4fff8';
  ctx.font = `700 ${Math.max(9, Math.round(r * 0.29))}px ${FONT_MONO}`;
  ctx.fillText(valueText, cx, cy + r * 0.62);
  ctx.restore();
}

export function createHudRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  const radar = buildRadarBackdrop(152);

  function drawRadarInside(rx, ry, rw, rh, ac, mission) {
    ctx.save();
    roundRect(ctx, rx, ry, rw, rh, 6);
    ctx.clip();
    ctx.drawImage(radar.canvas, rx, ry, rw, rh);

    // Subtle radar range rings
    ctx.strokeStyle = 'rgba(82, 255, 168, 0.22)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(rx + rw * 0.5, ry + rh * 0.5, Math.min(rw, rh) * 0.28, 0, Math.PI * 2);
    ctx.arc(rx + rw * 0.5, ry + rh * 0.5, Math.min(rw, rh) * 0.45, 0, Math.PI * 2);
    ctx.stroke();

    const toRadar = (wx, wz) => [
      rx + ((wx / radar.span) + 0.5) * rw,
      ry + (((wz - radar.zOffset) / radar.span) + 0.5) * rh,
    ];

    const [rsx, rsy] = toRadar(RUNWAY.centerX, RUNWAY.southZ);
    const [rnx, rny] = toRadar(RUNWAY.centerX, RUNWAY.northZ);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2.8;
    ctx.beginPath(); ctx.moveTo(rsx, rsy); ctx.lineTo(rnx, rny); ctx.stroke();

    ctx.strokeStyle = 'rgba(255, 198, 86, 0.50)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    for (let i = mission.activeIndex; i < mission.rings.length; i++) {
      const [px, py] = toRadar(mission.rings[i].pos[0], mission.rings[i].pos[2]);
      if (i === mission.activeIndex) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.stroke();

    for (let i = mission.activeIndex; i < mission.rings.length; i++) {
      const ring = mission.rings[i];
      const [px, py] = toRadar(ring.pos[0], ring.pos[2]);
      const active = i === mission.activeIndex;
      ctx.fillStyle = ring.type === 'fuel' ? HUD_GREEN : active ? HUD_CYAN : HUD_AMBER;
      ctx.beginPath(); ctx.arc(px, py, active ? 4.2 : 2.5, 0, Math.PI * 2); ctx.fill();
      if (active) { ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 1.2; ctx.stroke(); }
    }

    const [ax, ay] = toRadar(ac.pos[0], ac.pos[2]);
    ctx.save();
    ctx.translate(ax, ay);
    ctx.rotate((ac.heading * Math.PI) / 180);
    ctx.fillStyle = 'rgba(82, 255, 168, 0.22)';
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(-9, -22); ctx.lineTo(9, -22); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#ff5738';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.1;
    ctx.beginPath(); ctx.moveTo(0, -6); ctx.lineTo(5, 4.5); ctx.lineTo(0, 2); ctx.lineTo(-5, 4.5); ctx.closePath();
    ctx.fill(); ctx.stroke();
    ctx.restore();
    ctx.restore();
  }

  function drawHeadingTape(w, heading, targetBearing, windVec) {
    const tapeW = Math.min(410, w * 0.38);
    const x0 = (w - tapeW) * 0.5;
    const y0 = 14;
    const h = 36;

    ctx.save();
    roundRect(ctx, x0, y0, tapeW, h, 7);
    ctx.fillStyle = 'rgba(6, 15, 20, 0.52)';
    ctx.fill();
    ctx.strokeStyle = HUD_GREEN_SOFT;
    ctx.lineWidth = 1.1;
    ctx.stroke();

    ctx.save();
    roundRect(ctx, x0 + 4, y0 + 2, tapeW - 8, h - 4, 5);
    ctx.clip();
    const pxPerDeg = tapeW / 96;
    const cx = w * 0.5;
    ctx.textAlign = 'center';
    ctx.font = `700 11px ${FONT_MONO}`;
    for (let deg = Math.floor((heading - 54) / 5) * 5; deg <= Math.ceil((heading + 54) / 5) * 5; deg += 5) {
      const x = cx + (deg - heading) * pxPerDeg;
      const wrapped = ((deg % 360) + 360) % 360;
      const major = wrapped % 15 === 0;
      ctx.strokeStyle = major ? 'rgba(130, 255, 194, 0.88)' : 'rgba(82, 255, 168, 0.36)';
      ctx.lineWidth = major ? 1.4 : 1;
      ctx.beginPath(); ctx.moveTo(x, y0 + h - 3); ctx.lineTo(x, y0 + h - (major ? 12 : 7)); ctx.stroke();
      if (wrapped % 30 === 0) {
        const card = wrapped === 0 ? 'N' : wrapped === 90 ? 'E' : wrapped === 180 ? 'S' : wrapped === 270 ? 'W' : pad3(wrapped);
        ctx.fillStyle = wrapped % 90 === 0 ? HUD_AMBER : '#ccffe6';
        ctx.fillText(card, x, y0 + 16);
      }
    }
    const delta = wrapAngleDelta(targetBearing, heading);
    const caretX = clamp(cx + delta * pxPerDeg, x0 + 14, x0 + tapeW - 14);
    ctx.fillStyle = HUD_AMBER;
    ctx.beginPath(); ctx.moveTo(caretX, y0 + h - 2); ctx.lineTo(caretX - 6, y0 + h - 10); ctx.lineTo(caretX + 6, y0 + h - 10); ctx.closePath();
    ctx.fill();
    ctx.restore();

    // Bold high-contrast HDG digital box
    roundRect(ctx, w * 0.5 - 38, y0 + h - 2, 76, 25, 5);
    ctx.fillStyle = 'rgba(5, 14, 18, 0.90)';
    ctx.fill();
    ctx.strokeStyle = HUD_GREEN;
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.font = `800 15px ${FONT_MONO}`;
    ctx.fillText(`${pad3(heading)}°`, w * 0.5, y0 + h + 15);

    const wx = windVec ? windVec[0] : 0;
    if (Math.abs(wx) > 1.2) {
      ctx.fillStyle = HUD_AMBER;
      ctx.font = `700 10px ${FONT_MONO}`;
      ctx.textAlign = 'left';
      ctx.fillText(`WIND ${wx > 0 ? '→' : '←'}${Math.abs(wx * 1.94).toFixed(0)}KT`, x0 + tapeW + 10, y0 + 22);
    }
    ctx.restore();
  }

  function drawSpeedAndAltitudeTapes(w, h, ac, cameraMode) {
    const isCockpit = cameraMode === 'cockpit';
    const cy = isCockpit ? h * 0.34 : h * 0.45;
    const tapeH = isCockpit ? Math.min(162, h * 0.24) : Math.min(220, h * 0.32);
    const yTop = cy - tapeH * 0.5;
    const tapeW = 74;
    const leftX = isCockpit ? Math.max(26, w * 0.5 - 245) : 24;
    const rightX = isCockpit ? Math.min(w - 100, w * 0.5 + 171) : w - tapeW - 24;

    // --- Left Airspeed Tape (KT) + AoA & G-Load Readout ---
    ctx.save();
    roundRect(ctx, leftX, yTop, tapeW, tapeH, 7);
    ctx.fillStyle = 'rgba(6, 15, 20, 0.44)';
    ctx.fill();
    ctx.strokeStyle = ac.stalling ? 'rgba(255, 84, 72, 0.94)' : HUD_GREEN_SOFT;
    ctx.lineWidth = 1.1;
    ctx.stroke();

    ctx.save();
    roundRect(ctx, leftX + 2, yTop + 2, tapeW - 4, tapeH - 4, 5);
    ctx.clip();
    const kt = ac.airspeedKt;
    const pxPerKt = 2.2;
    const stallKt = ac.flaps > 0.5 ? 36 : 45;
    ctx.fillStyle = 'rgba(255, 68, 56, 0.36)';
    ctx.fillRect(leftX + tapeW - 8, cy + (kt - stallKt) * pxPerKt, 6, tapeH);

    ctx.font = `700 11px ${FONT_MONO}`;
    ctx.textAlign = 'right';
    for (let v = Math.max(0, Math.floor((kt - 55) / 10) * 10); v <= Math.ceil((kt + 55) / 10) * 10; v += 10) {
      const y = cy - (v - kt) * pxPerKt;
      const major = v % 20 === 0;
      ctx.strokeStyle = v <= stallKt ? '#ff695c' : 'rgba(110, 255, 185, 0.72)';
      ctx.lineWidth = major ? 1.4 : 1;
      ctx.beginPath(); ctx.moveTo(leftX + tapeW - 2, y); ctx.lineTo(leftX + tapeW - (major ? 14 : 8), y); ctx.stroke();
      if (major) {
        ctx.fillStyle = v <= stallKt ? '#ff9389' : '#d2ffe9';
        ctx.fillText(String(v), leftX + tapeW - 18, y + 4);
      }
    }
    ctx.restore();

    // Oversized high-contrast IAS digital box
    roundRect(ctx, leftX - 4, cy - 17, tapeW + 14, 34, 6);
    ctx.fillStyle = ac.stalling ? '#5c1414' : 'rgba(5, 14, 18, 0.92)';
    ctx.fill();
    ctx.strokeStyle = ac.stalling ? '#ff5c4d' : HUD_GREEN;
    ctx.lineWidth = 1.7;
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'right';
    ctx.font = `800 18px ${FONT_MONO}`;
    ctx.fillText(String(Math.round(kt)), leftX + tapeW - 14, cy + 6);
    ctx.fillStyle = HUD_GREEN;
    ctx.font = `700 9.5px ${FONT_SANS}`;
    ctx.textAlign = 'left';
    ctx.fillText('KT', leftX + tapeW - 10, cy + 5);

    ctx.fillStyle = HUD_GREEN;
    ctx.font = `700 10px ${FONT_MONO}`;
    ctx.fillText('IAS', leftX + 4, yTop - 6);
    const stlKt = Math.round(ac.stallSpeedKt ?? 45);
    ctx.fillStyle = ac.airspeedKt < stlKt + 10 ? '#ff6454' : '#d4ffea';
    ctx.fillText(`STL ${stlKt}KT · AOA ${ac.aoaDeg.toFixed(0)}°`, leftX + 2, yTop + tapeH + 15);
    ctx.fillStyle = ac.cargoKg > 550 ? HUD_AMBER : '#b2f7d4';
    ctx.fillText(`CARGO ${Math.round(ac.cargoKg ?? 0)}KG · THR ${Math.round(ac.throttle * 100)}%`, leftX + 2, yTop + tapeH + 29);
    ctx.restore();

    // --- Right Altitude Tape (FT) + AGL + VSI ---
    ctx.save();
    roundRect(ctx, rightX, yTop, tapeW, tapeH, 7);
    ctx.fillStyle = 'rgba(6, 15, 20, 0.44)';
    ctx.fill();
    ctx.strokeStyle = ac.pullUp ? 'rgba(255, 84, 72, 0.95)' : HUD_GREEN_SOFT;
    ctx.lineWidth = 1.1;
    ctx.stroke();

    ctx.save();
    roundRect(ctx, rightX + 2, yTop + 2, tapeW - 4, tapeH - 4, 5);
    ctx.clip();
    const altFt = ac.altitudeFt;
    const pxPerFt = 0.21;
    ctx.font = `700 11px ${FONT_MONO}`;
    ctx.textAlign = 'left';
    for (let v = Math.max(0, Math.floor((altFt - 520) / 100) * 100); v <= Math.ceil((altFt + 520) / 100) * 100; v += 100) {
      const y = cy - (v - altFt) * pxPerFt;
      const major = v % 200 === 0;
      ctx.strokeStyle = 'rgba(110, 255, 185, 0.72)';
      ctx.lineWidth = major ? 1.4 : 1;
      ctx.beginPath(); ctx.moveTo(rightX + 2, y); ctx.lineTo(rightX + (major ? 14 : 8), y); ctx.stroke();
      if (major) {
        ctx.fillStyle = '#d2ffe9';
        ctx.fillText(String(v), rightX + 18, y + 4);
      }
    }
    ctx.restore();

    // Oversized high-contrast ALT digital box
    roundRect(ctx, rightX - 10, cy - 17, tapeW + 14, 34, 6);
    ctx.fillStyle = ac.pullUp ? '#5c1414' : 'rgba(5, 14, 18, 0.92)';
    ctx.fill();
    ctx.strokeStyle = ac.pullUp ? '#ff5c4d' : HUD_GREEN;
    ctx.lineWidth = 1.7;
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'right';
    ctx.font = `800 17px ${FONT_MONO}`;
    ctx.fillText(String(Math.max(0, Math.round(altFt))), rightX + tapeW - 14, cy + 6);
    ctx.fillStyle = HUD_GREEN;
    ctx.font = `700 9.5px ${FONT_SANS}`;
    ctx.textAlign = 'left';
    ctx.fillText('FT', rightX + tapeW - 10, cy + 5);

    ctx.fillStyle = HUD_GREEN;
    ctx.font = `700 10px ${FONT_MONO}`;
    ctx.textAlign = 'right';
    ctx.fillText('ALT', rightX + tapeW - 2, yTop - 6);
    const vs = Math.round(ac.verticalSpeedFpm / 10) * 10;
    ctx.fillStyle = vs < -950 ? '#ff8b6e' : '#d2ffe9';
    ctx.fillText(`VS ${vs >= 0 ? '+' : ''}${vs} FPM`, rightX + tapeW, yTop + tapeH + 15);
    ctx.fillStyle = ac.aglM < 30 ? HUD_AMBER : '#b2f7d4';
    ctx.fillText(`RALT ${Math.round(ac.aglM * 3.28)} FT`, rightX + tapeW, yTop + tapeH + 29);
    ctx.restore();
  }

  function drawCenterPitchLadderAndFpm(w, h, ac, cameraMode) {
    const cx = w * 0.5;
    const cy = cameraMode === 'cockpit' ? h * 0.34 : h * 0.45;
    ctx.save();
    ctx.beginPath();
    ctx.rect(cx - 130, cy - 86, 260, 172);
    ctx.clip();
    ctx.translate(cx, cy);
    ctx.rotate((-ac.roll * Math.PI) / 180);
    const pxPerDeg = 4.2;
    const pitchOff = ac.pitch * pxPerDeg;

    ctx.strokeStyle = 'rgba(82, 255, 168, 0.58)';
    ctx.fillStyle = 'rgba(145, 255, 200, 0.78)';
    ctx.font = `700 10px ${FONT_MONO}`;
    ctx.lineWidth = 1.3;
    for (let deg = -30; deg <= 30; deg += 10) {
      const y = pitchOff - deg * pxPerDeg;
      if (deg === 0) {
        ctx.beginPath(); ctx.moveTo(-98, y); ctx.lineTo(-26, y); ctx.moveTo(26, y); ctx.lineTo(98, y); ctx.stroke();
      } else {
        const hw = 42;
        ctx.setLineDash(deg < 0 ? [5, 4] : []);
        ctx.beginPath(); ctx.moveTo(-hw, y); ctx.lineTo(-20, y); ctx.moveTo(20, y); ctx.lineTo(hw, y); ctx.stroke();
        ctx.setLineDash([]);
        // End-cap vertical ticks (authentic fighter HUD pitch ladder)
        const tip = deg > 0 ? 5 : -5;
        ctx.beginPath();
        ctx.moveTo(-hw, y); ctx.lineTo(-hw, y + tip);
        ctx.moveTo(hw, y); ctx.lineTo(hw, y + tip);
        ctx.stroke();
        ctx.textAlign = 'right'; ctx.fillText(String(Math.abs(deg)), -hw - 4, y + 3);
        ctx.textAlign = 'left'; ctx.fillText(String(Math.abs(deg)), hw + 4, y + 3);
      }
    }
    ctx.restore();

    // Watermark boresight + FPM (Flight Path Marker -o-) + tactical AoA E-bracket
    ctx.save();
    ctx.strokeStyle = HUD_AMBER;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(cx - 16, cy); ctx.lineTo(cx - 5, cy); ctx.lineTo(cx, cy + 5); ctx.lineTo(cx + 5, cy); ctx.lineTo(cx + 16, cy);
    ctx.stroke();

    const fpvY = clamp(cy + ac.aoaDeg * 2.1, cy - 54, cy + 54);
    ctx.strokeStyle = HUD_GREEN;
    ctx.lineWidth = 1.7;
    ctx.beginPath();
    ctx.arc(cx, fpvY, 5.5, 0, Math.PI * 2);
    ctx.moveTo(cx - 15, fpvY); ctx.lineTo(cx - 5.5, fpvY);
    ctx.moveTo(cx + 5.5, fpvY); ctx.lineTo(cx + 15, fpvY);
    ctx.moveTo(cx, fpvY - 5.5); ctx.lineTo(cx, fpvY - 12);
    ctx.stroke();

    // Tactical AoA E-bracket beside FPM (highlights optimum approach AoA!)
    const ex = cx - 26;
    const ey = clamp(cy + (ac.aoaDeg - 6.0) * 2.0, cy - 50, cy + 50);
    ctx.strokeStyle = ac.stalling ? '#ff5448' : 'rgba(82, 255, 168, 0.72)';
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.moveTo(ex + 5, ey - 10); ctx.lineTo(ex, ey - 10); ctx.lineTo(ex, ey + 10); ctx.lineTo(ex + 5, ey + 10);
    ctx.moveTo(ex, ey); ctx.lineTo(ex + 4, ey);
    ctx.stroke();
    ctx.restore();
  }

  function drawTargetIndicator(w, h, viewProj, ac, obj) {
    const p = projectPoint(obj.pos, viewProj, w, h);
    const distM = Math.round(dist3(ac.pos, obj.pos));
    const color = obj.isFuel ? HUD_GREEN : obj.isRunway ? HUD_CYAN : HUD_AMBER;

    ctx.save();
    if (!p.behind && p.x > 36 && p.x < w - 36 && p.y > 48 && p.y < h - 80) {
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(p.x, p.y - 13); ctx.lineTo(p.x + 13, p.y);
      ctx.lineTo(p.x, p.y + 13); ctx.lineTo(p.x - 13, p.y);
      ctx.closePath();
      ctx.stroke();

      // Subtle leading direction vector arrow from screen center toward target when off-boresight
      const dx = p.x - w * 0.5;
      const dy = p.y - h * 0.45;
      const dScreen = Math.hypot(dx, dy);
      if (dScreen > 42) {
        const ux = dx / dScreen, uy = dy / dScreen;
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.2;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(w * 0.5 + ux * 24, h * 0.45 + uy * 24);
        ctx.lineTo(p.x - ux * 18, p.y - uy * 18);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      ctx.font = `700 11px ${FONT_MONO}`;
      ctx.textAlign = 'center';
      const tag = `${obj.kind} · ${distM}M`;
      const tw = ctx.measureText(tag).width + 12;
      roundRect(ctx, p.x - tw * 0.5, p.y - 33, tw, 17, 4);
      ctx.fillStyle = 'rgba(5, 14, 18, 0.72)';
      ctx.fill();
      ctx.fillStyle = color;
      ctx.fillText(tag, p.x, p.y - 21);
    } else {
      const dx = p.behind ? -p.ndcX : p.ndcX;
      const dy = p.behind ? p.ndcY : -p.ndcY;
      const ang = Math.atan2(dy, dx);
      const ex = clamp(w * 0.5 + Math.cos(ang) * (w * 0.42), 46, w - 46);
      const ey = clamp(h * 0.5 + Math.sin(ang) * (h * 0.37), 72, h - 100);
      ctx.translate(ex, ey);
      ctx.rotate(ang);
      ctx.fillStyle = color;
      ctx.beginPath(); ctx.moveTo(12, 0); ctx.lineTo(-8, -7); ctx.lineTo(-4, 0); ctx.lineTo(-8, 7); ctx.closePath();
      ctx.fill();
      ctx.rotate(-ang);
      ctx.font = `700 10px ${FONT_MONO}`;
      ctx.textAlign = 'center';
      ctx.fillText(`${distM}M`, 0, 20);
    }
    ctx.restore();
  }

  function drawMissionHeader(w, mission, ac, weather, perf) {
    ctx.save();
    roundRect(ctx, 18, 14, 240, 60, 9);
    ctx.fillStyle = 'rgba(6, 15, 20, 0.56)';
    ctx.fill();
    ctx.strokeStyle = HUD_GREEN_SOFT;
    ctx.lineWidth = 1.1;
    ctx.stroke();

    ctx.fillStyle = HUD_AMBER;
    ctx.font = `700 10px ${FONT_MONO}`;
    ctx.fillText(`${mission.code} · ${describeLighting(weather)}`, 30, 30);
    ctx.fillStyle = '#f4fff8';
    ctx.font = `700 14px ${FONT_SANS}`;
    ctx.fillText(mission.name, 30, 47);
    const objText = mission.phase === 'approach'
      ? 'FINAL: LAND ON RWY 36'
      : `GATES ${mission.ringsCleared}/${mission.totalRings} · STREAK ×${Math.max(1, mission.streak)}`;
    ctx.fillStyle = mission.phase === 'approach' ? HUD_CYAN : HUD_GREEN;
    ctx.font = `700 10.5px ${FONT_MONO}`;
    ctx.fillText(objText, 30, 63);

    const rx = w - 228;
    roundRect(ctx, rx, 14, 210, 60, 9);
    ctx.fillStyle = 'rgba(6, 15, 20, 0.56)';
    ctx.fill();
    ctx.strokeStyle = HUD_GREEN_SOFT;
    ctx.lineWidth = 1.1;
    ctx.stroke();

    ctx.textAlign = 'left';
    ctx.fillStyle = '#9be8c2';
    ctx.font = `700 10px ${FONT_MONO}`;
    ctx.fillText('SCORE', rx + 14, 30);
    ctx.fillStyle = '#ffffff';
    ctx.font = `800 18px ${FONT_MONO}`;
    ctx.fillText(mission.score.toLocaleString('en-US'), rx + 14, 51);

    const rem = Math.max(0, mission.timeLimitSec - mission.elapsed);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#9be8c2';
    ctx.font = `700 10px ${FONT_MONO}`;
    ctx.fillText('TIME', rx + 196, 30);
    ctx.fillStyle = rem < 30 ? '#ff6c5c' : HUD_AMBER;
    ctx.font = `800 17px ${FONT_MONO}`;
    ctx.fillText(formatClock(rem), rx + 196, 51);

    ctx.fillStyle = 'rgba(176, 240, 210, 0.80)';
    ctx.font = `600 9.5px ${FONT_MONO}`;
    const fpsTxt = perf ? `${perf.fps}FPS ${perf.mode.toUpperCase()}` : '';
    ctx.fillText(`G ${ac.gForce.toFixed(1)} · ${fpsTxt}`, rx + 196, 66);
    ctx.restore();
  }

  function drawChaseInstrumentCluster(w, h, ac, mission) {
    const panelW = 312;
    const panelH = 122;
    const px = 18;
    const py = h - panelH - 16;

    ctx.save();
    roundRect(ctx, px, py, panelW, panelH, 11);
    ctx.fillStyle = 'rgba(6, 15, 20, 0.72)';
    ctx.fill();
    ctx.strokeStyle = HUD_GREEN_SOFT;
    ctx.lineWidth = 1.3;
    ctx.stroke();

    drawGyroBall(ctx, px + 52, py + 61, 41, ac.pitch, ac.roll);
    drawAnalogDial(ctx, px + 140, py + 58, 35, 'THR / RPM', `${Math.round(ac.throttle * 100)}%`, ac.throttle, {
      color: ac.throttle > 0.85 ? '#ff9f38' : HUD_GREEN, ticks: 8,
    });

    const bx = px + 186;
    const bw = 114;
    ctx.font = `700 9.5px ${FONT_MONO}`;
    ctx.fillStyle = ac.lowFuel ? '#ff6454' : '#a8f2cd';
    ctx.fillText(`FUEL ${Math.round(ac.fuel)}% · ${Math.round(ac.cargoKg ?? 0)}KG`, bx, py + 21);
    roundRect(ctx, bx, py + 25, bw, 9, 4);
    ctx.fillStyle = 'rgba(255,255,255,0.10)';
    ctx.fill();
    roundRect(ctx, bx, py + 25, bw * clamp(ac.fuel / 100, 0, 1), 9, 4);
    ctx.fillStyle = ac.lowFuel ? '#ff5544' : ac.fuel < 40 ? HUD_AMBER : HUD_GREEN;
    ctx.fill();

    // 3-Part Subsystem Damage Bars (Wings / Engine / Gear)
    const sys = ac.systems ?? { wings: 100, engine: 100, gear: 100 };
    const subRows = [
      { k: 'WNG', v: sys.wings },
      { k: 'ENG', v: sys.engine },
      { k: 'GER', v: sys.gear },
    ];
    subRows.forEach((sr, i) => {
      const sy = py + 43 + i * 14;
      const pct = Math.round(clamp(sr.v, 0, 100));
      const col = pct < 45 ? '#ff5244' : pct < 75 ? HUD_AMBER : HUD_CYAN;
      ctx.fillStyle = pct < 75 ? col : '#9fe8cc';
      ctx.font = `700 8.5px ${FONT_MONO}`;
      ctx.textAlign = 'left';
      ctx.fillText(sr.k, bx, sy + 7);
      roundRect(ctx, bx + 26, sy + 1, bw - 54, 7, 3);
      ctx.fillStyle = 'rgba(255,255,255,0.10)';
      ctx.fill();
      roundRect(ctx, bx + 26, sy + 1, (bw - 54) * (pct / 100), 7, 3);
      ctx.fillStyle = col;
      ctx.fill();
      ctx.fillStyle = col;
      ctx.textAlign = 'right';
      ctx.fillText(`${pct}%`, bx + bw, sy + 7);
    });
    ctx.textAlign = 'left';

    const lamps = [
      { label: 'GEAR', on: ac.gear > 0.5, col: HUD_GREEN },
      { label: 'FLAP', on: ac.flaps > 0.5, col: HUD_AMBER },
      { label: 'BRK', on: ac.brakes > 0.5, col: '#ff6d52' },
    ];
    lamps.forEach((lm, idx) => {
      const lx = bx + idx * 39;
      const ly = py + 89;
      roundRect(ctx, lx, ly, 35, 21, 4);
      ctx.fillStyle = lm.on ? lm.col : 'rgba(255,255,255,0.08)';
      ctx.fill();
      ctx.fillStyle = lm.on ? '#061418' : 'rgba(170, 210, 195, 0.55)';
      ctx.font = `700 9px ${FONT_MONO}`;
      ctx.textAlign = 'center';
      ctx.fillText(lm.label, lx + 17.5, ly + 13.5);
    });
    ctx.restore();

    // Bottom-right Tactical Terrain Radar
    const rx = w - 166, ry = h - 166, sz = 148;
    ctx.save();
    roundRect(ctx, rx, ry, sz, sz, 11);
    ctx.fillStyle = 'rgba(6, 15, 20, 0.76)';
    ctx.fill();
    ctx.strokeStyle = HUD_GREEN_SOFT;
    ctx.lineWidth = 1.3;
    ctx.stroke();
    drawRadarInside(rx + 4, ry + 4, sz - 8, sz - 8, ac, mission);
    ctx.fillStyle = HUD_GREEN;
    ctx.font = `700 9px ${FONT_MONO}`;
    ctx.fillText('NAV RADAR · RWY 36', rx + 10, ry + 16);
    ctx.restore();
  }

  // Projects the 3 live backlit glass MFD screens cleanly inside the real 3D WebGL cockpit bezels!
  function drawCockpit3DMfds(w, h, ac, mission, weather, obj, acMat, viewProj) {
    if (!acMat) return;
    const cz = -1.252;
    const leftR = projectCockpitRect(acMat, viewProj, w, h, -0.37, 0.695, cz, 0.270, 0.220);
    const midR = projectCockpitRect(acMat, viewProj, w, h, 0.0, 0.695, cz, 0.310, 0.250);
    const rightR = projectCockpitRect(acMat, viewProj, w, h, 0.37, 0.695, cz, 0.270, 0.220);

    // 1. LEFT 3D MFD: Backlit Tactical Terrain Radar + Live Fuel & Hull Telemetry
    if (leftR) {
      ctx.save();
      roundRect(ctx, leftR.x, leftR.y, leftR.w, leftR.h, 6);
      ctx.fillStyle = '#061116';
      ctx.fill();
      ctx.shadowColor = 'rgba(82, 255, 168, 0.35)';
      ctx.shadowBlur = 12;
      ctx.strokeStyle = 'rgba(82, 255, 168, 0.72)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.shadowBlur = 0;

      const radH = leftR.h * 0.62;
      drawRadarInside(leftR.x + 5, leftR.y + 18, leftR.w - 10, radH - 16, ac, mission);
      ctx.fillStyle = HUD_GREEN;
      ctx.font = `700 9.5px ${FONT_MONO}`;
      ctx.fillText(`MFD-1 · RADAR · ${Math.round(ac.cargoKg ?? 0)}KG`, leftR.x + 8, leftR.y + 13);

      // 3-Part Subsystem Damage Bars (WNG / ENG / GER) + Fuel inside bottom of Left MFD
      const sys = ac.systems ?? { wings: 100, engine: 100, gear: 100 };
      const by = leftR.y + radH + 6;
      const colW = (leftR.w - 20) / 3;
      [
        { k: 'WNG', v: sys.wings },
        { k: 'ENG', v: sys.engine },
        { k: 'GER', v: sys.gear },
      ].forEach((sr, i) => {
        const pct = Math.round(clamp(sr.v, 0, 100));
        const col = pct < 45 ? '#ff5244' : pct < 75 ? HUD_AMBER : HUD_CYAN;
        const sx = leftR.x + 8 + i * (colW + 2);
        ctx.fillStyle = col;
        ctx.font = `700 8.5px ${FONT_MONO}`;
        ctx.fillText(`${sr.k} ${pct}%`, sx, by + 9);
        ctx.fillStyle = 'rgba(255,255,255,0.12)';
        ctx.fillRect(sx, by + 12, colW - 2, 6);
        ctx.fillStyle = col;
        ctx.fillRect(sx, by + 12, (colW - 2) * (pct / 100), 6);
      });

      const fy = by + 23;
      ctx.fillStyle = ac.lowFuel ? '#ff6454' : HUD_GREEN;
      ctx.font = `700 8.5px ${FONT_MONO}`;
      ctx.fillText(`FUEL ${Math.round(ac.fuel)}% · STL ${Math.round(ac.stallSpeedKt ?? 45)}KT`, leftR.x + 8, fy + 8);
      ctx.fillStyle = 'rgba(255,255,255,0.12)';
      ctx.fillRect(leftR.x + 8, fy + 11, leftR.w - 16, 6);
      ctx.fillStyle = ac.lowFuel ? '#ff5544' : HUD_GREEN;
      ctx.fillRect(leftR.x + 8, fy + 11, (leftR.w - 16) * clamp(ac.fuel / 100, 0, 1), 6);

      drawGlassSheen(ctx, leftR.x, leftR.y, leftR.w, leftR.h);
      ctx.restore();
    }

    // 2. CENTER 3D MFD: Backlit Primary Flight Display (Artificial Horizon Gyro + Rolling Telemetry)
    if (midR) {
      ctx.save();
      roundRect(ctx, midR.x, midR.y, midR.w, midR.h, 7);
      ctx.fillStyle = '#061116';
      ctx.fill();
      ctx.shadowColor = 'rgba(78, 232, 255, 0.35)';
      ctx.shadowBlur = 14;
      ctx.strokeStyle = 'rgba(78, 232, 255, 0.78)';
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.shadowBlur = 0;

      ctx.fillStyle = HUD_CYAN;
      ctx.font = `700 10px ${FONT_MONO}`;
      ctx.fillText('PFD · ATTITUDE', midR.x + 8, midR.y + 13);
      ctx.textAlign = 'right';
      ctx.fillStyle = HUD_AMBER;
      ctx.fillText(`HDG ${pad3(ac.heading)}°`, midR.x + midR.w - 8, midR.y + 13);

      const gR = Math.min(midR.w * 0.28, midR.h * 0.34);
      const gCx = midR.x + midR.w * 0.5;
      const gCy = midR.y + midR.h * 0.50;
      drawGyroBall(ctx, gCx, gCy, gR, ac.pitch, ac.roll);

      // Left & Right digital flight columns flanking the center gyro ball
      ctx.textAlign = 'left';
      ctx.fillStyle = HUD_GREEN;
      ctx.font = `700 10px ${FONT_MONO}`;
      ctx.fillText('IAS', midR.x + 8, gCy - 12);
      ctx.fillStyle = '#ffffff';
      ctx.font = `800 13px ${FONT_MONO}`;
      ctx.fillText(`${Math.round(ac.airspeedKt)}`, midR.x + 8, gCy + 4);
      ctx.fillStyle = '#a0eec8';
      ctx.font = `700 9px ${FONT_MONO}`;
      ctx.fillText(`AOA ${ac.aoaDeg.toFixed(0)}°`, midR.x + 8, gCy + 20);

      ctx.textAlign = 'right';
      ctx.fillStyle = HUD_GREEN;
      ctx.font = `700 10px ${FONT_MONO}`;
      ctx.fillText('ALT', midR.x + midR.w - 8, gCy - 12);
      ctx.fillStyle = '#ffffff';
      ctx.font = `800 13px ${FONT_MONO}`;
      ctx.fillText(`${Math.round(ac.altitudeFt)}`, midR.x + midR.w - 8, gCy + 4);
      ctx.fillStyle = '#a0eec8';
      ctx.font = `700 9px ${FONT_MONO}`;
      ctx.fillText(`G ${ac.gForce.toFixed(1)}`, midR.x + midR.w - 8, gCy + 20);

      // Bottom annunciator status bar inside PFD
      const ann = [
        { t: 'GEAR', on: ac.gear > 0.5, c: HUD_GREEN },
        { t: 'FLAP', on: ac.flaps > 0.5, c: HUD_AMBER },
        { t: 'LOCK', on: true, c: HUD_CYAN },
        { t: 'LTS', on: weather.landingLightOn, c: HUD_AMBER },
      ];
      const cellW = (midR.w - 16) / ann.length;
      ann.forEach((a, i) => {
        const ax = midR.x + 8 + i * cellW;
        const ay = midR.y + midR.h - 22;
        roundRect(ctx, ax + 1, ay, cellW - 3, 16, 3);
        ctx.fillStyle = a.on ? a.c : 'rgba(255,255,255,0.07)';
        ctx.fill();
        ctx.fillStyle = a.on ? '#051216' : 'rgba(170,210,200,0.45)';
        ctx.textAlign = 'center';
        ctx.font = `700 8.5px ${FONT_MONO}`;
        ctx.fillText(a.t, ax + cellW * 0.5, ay + 11);
      });

      drawGlassSheen(ctx, midR.x, midR.y, midR.w, midR.h);
      ctx.restore();
    }

    // 3. RIGHT 3D MFD: Backlit Engine RPM, Throttle, Fuel Gauge & Warning Matrix
    if (rightR) {
      ctx.save();
      roundRect(ctx, rightR.x, rightR.y, rightR.w, rightR.h, 6);
      ctx.fillStyle = '#061116';
      ctx.fill();
      ctx.shadowColor = 'rgba(255, 190, 68, 0.30)';
      ctx.shadowBlur = 12;
      ctx.strokeStyle = 'rgba(255, 190, 68, 0.68)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.shadowBlur = 0;

      ctx.fillStyle = HUD_AMBER;
      ctx.font = `700 10px ${FONT_MONO}`;
      ctx.fillText('MFD-2 · ENGINE / SYS', rightR.x + 8, rightR.y + 13);

      const dR = Math.min(rightR.w * 0.21, rightR.h * 0.27);
      const dCy = rightR.y + rightR.h * 0.44;
      drawAnalogDial(ctx, rightR.x + rightR.w * 0.27, dCy, dR, 'RPM', `${Math.round(ac.rpm)}`, ac.throttle, {
        color: ac.throttle > 0.85 ? '#ff9d36' : HUD_GREEN, ticks: 8,
      });
      drawAnalogDial(ctx, rightR.x + rightR.w * 0.73, dCy, dR, 'FUEL', `${Math.round(ac.fuel)}%`, ac.fuel / 100, {
        color: HUD_CYAN, alert: ac.lowFuel, ticks: 8,
      });

      // Illuminated warning annunciator grid at bottom of Right MFD
      const warns = [
        { t: 'STALL', on: ac.stalling, c: '#ff4b3e' },
        { t: 'LOW FUEL', on: ac.lowFuel, c: '#ff962e' },
        { t: 'PULL UP', on: ac.pullUp, c: '#ff4b3e' },
        { t: obj.isRunway ? 'RWY 36' : 'GATE', on: true, c: HUD_GREEN },
      ];
      const halfW = (rightR.w - 18) * 0.5;
      warns.forEach((wn, idx) => {
        const col = idx % 2;
        const row = Math.floor(idx / 2);
        const wx = rightR.x + 7 + col * (halfW + 4);
        const wy = rightR.y + rightR.h - 38 + row * 17;
        roundRect(ctx, wx, wy, halfW, 14, 3);
        ctx.fillStyle = wn.on ? wn.c : 'rgba(255,255,255,0.07)';
        ctx.fill();
        ctx.fillStyle = wn.on ? '#061216' : 'rgba(170,210,200,0.42)';
        ctx.textAlign = 'center';
        ctx.font = `700 8.5px ${FONT_MONO}`;
        ctx.fillText(wn.t, wx + halfW * 0.5, wy + 10);
      });

      drawGlassSheen(ctx, rightR.x, rightR.y, rightR.w, rightR.h);
      ctx.restore();
    }
  }

  function drawApproachGlideslope(w, h, ac, mission) {
    const distRwy = Math.hypot(ac.pos[0] - RUNWAY.centerX, ac.pos[2] - RUNWAY.southZ);
    const onCorridor = mission.phase === 'approach' || (ac.pos[2] > RUNWAY.southZ - 40 && Math.abs(ac.pos[0]) < 240);
    if (!onCorridor || distRwy > 1350 || ac.pos[2] < RUNWAY.northZ - 100) return;

    const papi = computePapiLights(ac.pos);
    const bx = w * 0.5 - 124;
    const by = 82;
    ctx.save();
    roundRect(ctx, bx, by, 248, 44, 8);
    ctx.fillStyle = 'rgba(6, 15, 20, 0.72)';
    ctx.fill();
    ctx.strokeStyle = HUD_GREEN_SOFT;
    ctx.lineWidth = 1.2;
    ctx.stroke();

    ctx.fillStyle = HUD_CYAN;
    ctx.font = `700 10px ${FONT_MONO}`;
    ctx.fillText('RWY 36 APPROACH · PAPI', bx + 12, by + 16);
    const whiteCount = papi.filter(Boolean).length;
    ctx.fillStyle = whiteCount === 2 ? HUD_GREEN : HUD_AMBER;
    ctx.fillText(whiteCount === 2 ? 'ON GLIDESLOPE' : whiteCount > 2 ? 'HIGH · REDUCE THR' : 'LOW · ADD POWER', bx + 12, by + 34);

    papi.forEach((isWhite, i) => {
      ctx.fillStyle = isWhite ? '#fff8df' : '#ff3c2e';
      ctx.shadowColor = isWhite ? '#fff0b8' : '#ff3c2e';
      ctx.shadowBlur = 10;
      ctx.beginPath(); ctx.arc(bx + 172 + i * 18, by + 23, 5.5, 0, Math.PI * 2); ctx.fill();
    });
    ctx.shadowBlur = 0;
    ctx.restore();
  }

  function drawWarningsAndBanners(w, h, ac, mission, timeSec) {
    // Low-Fuel Tactical Decision Card ([J] DIVERT RWY 36 vs [K] PUSH ON)
    if (mission.fuelDecision?.active) {
      const dw = 408;
      const dh = 62;
      const dx = (w - dw) * 0.5;
      const dy = 78;
      ctx.save();
      roundRect(ctx, dx, dy, dw, dh, 10);
      ctx.fillStyle = 'rgba(24, 12, 8, 0.90)';
      ctx.fill();
      ctx.strokeStyle = HUD_AMBER;
      ctx.lineWidth = 1.8;
      ctx.stroke();

      ctx.textAlign = 'center';
      ctx.fillStyle = '#ff7258';
      ctx.font = `800 11px ${FONT_MONO}`;
      ctx.fillText(`LOW FUEL DECISION (${Math.round(ac.fuel)}%) · CHOOSE COURSE`, w * 0.5, dy + 18);

      // Left Option: [J] DIVERT
      roundRect(ctx, dx + 12, dy + 26, 186, 26, 6);
      ctx.fillStyle = 'rgba(78, 232, 255, 0.16)';
      ctx.fill();
      ctx.strokeStyle = HUD_CYAN;
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.fillStyle = HUD_CYAN;
      ctx.font = `700 10.5px ${FONT_MONO}`;
      ctx.fillText('[J] DIVERT RWY 36 · ×0.85', dx + 105, dy + 43);

      // Right Option: [K] PUSH ON
      roundRect(ctx, dx + 210, dy + 26, 186, 26, 6);
      ctx.fillStyle = 'rgba(255, 190, 68, 0.18)';
      ctx.fill();
      ctx.strokeStyle = HUD_AMBER;
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.fillStyle = HUD_AMBER;
      ctx.fillText('[K] PUSH ON · ×1.30', dx + 303, dy + 43);
      ctx.restore();
    }

    let warn = null;
    if (ac.pullUp) warn = { txt: 'PULL UP · TERRAIN AHEAD', col: '#ff4438', flash: true };
    else if (ac.stalling) warn = { txt: 'STALL WARNING · LOWER NOSE & ADD THROTTLE', col: '#ff5244', flash: true };
    else if (mission.phase === 'approach' && ac.aglM < 90 && ac.gear < 0.5) warn = { txt: 'DEPLOY LANDING GEAR [G]', col: HUD_AMBER, flash: true };
    else if (ac.lowFuel && !mission.fuelDecision?.active) warn = { txt: `LOW FUEL (${Math.round(ac.fuel)}%) · LEAN THROTTLE`, col: '#ff9c38', flash: false };

    if (warn) {
      const pulse = warn.flash ? 0.55 + 0.45 * Math.sin(timeSec * 10.0) : 0.92;
      ctx.save();
      ctx.globalAlpha = pulse;
      ctx.font = `700 12px ${FONT_MONO}`;
      const tw = ctx.measureText(warn.txt).width + 28;
      roundRect(ctx, (w - tw) * 0.5, 134, tw, 28, 6);
      ctx.fillStyle = 'rgba(26, 8, 8, 0.84)';
      ctx.fill();
      ctx.strokeStyle = warn.col;
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.fillStyle = warn.col;
      ctx.textAlign = 'center';
      ctx.fillText(warn.txt, w * 0.5, 152);
      ctx.restore();
    }

    if (mission.bannerTimer > 0 && mission.bannerText) {
      ctx.save();
      ctx.globalAlpha = clamp(mission.bannerTimer * 1.4, 0, 1);
      const bw = 370;
      const bx = (w - bw) * 0.5;
      const by = h * 0.21;
      roundRect(ctx, bx, by, bw, 50, 9);
      ctx.fillStyle = 'rgba(6, 15, 20, 0.72)';
      ctx.fill();
      ctx.strokeStyle = mission.bannerColor;
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.textAlign = 'center';
      ctx.fillStyle = mission.bannerColor;
      ctx.font = `700 13.5px ${FONT_MONO}`;
      ctx.fillText(mission.bannerText, w * 0.5, by + 21);
      if (mission.bannerSub) {
        ctx.fillStyle = '#e5fff4';
        ctx.font = `600 11px ${FONT_SANS}`;
        ctx.fillText(mission.bannerSub, w * 0.5, by + 39);
      }
      ctx.restore();
    }

    if (ac.damageFlash > 0.02) {
      ctx.save();
      ctx.fillStyle = `rgba(255, 48, 32, ${ac.damageFlash * 0.35})`;
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
    }
  }

  function drawControlHintBar(w, h, mouseYokeActive) {
    ctx.save();
    const txt = `W/S PITCH · A/D ROLL · Q/E YAW · SHIFT/CTRL THR · F FLAPS · G GEAR · C VIEW · N TIME · O QUALITY · ${mouseYokeActive ? 'MOUSE ON [V]' : 'MOUSE [V]'}`;
    ctx.font = `600 9.5px ${FONT_MONO}`;
    const tw = ctx.measureText(txt).width + 20;
    roundRect(ctx, (w - tw) * 0.5, h - 26, tw, 18, 5);
    ctx.fillStyle = 'rgba(6, 15, 20, 0.52)';
    ctx.fill();
    ctx.fillStyle = 'rgba(182, 244, 214, 0.84)';
    ctx.textAlign = 'center';
    ctx.fillText(txt, w * 0.5, h - 14);
    ctx.restore();
  }

  function render(ac, mission, weather, perf, viewProj, acModelMat, cameraMode, uiMode, mouseYokeActive, timeSec = 0) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cssW = canvas.clientWidth || window.innerWidth;
    const cssH = canvas.clientHeight || window.innerHeight;
    const targetW = Math.max(1, Math.floor(cssW * dpr));
    const targetH = Math.max(1, Math.floor(cssH * dpr));
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);
    if (uiMode === 'title') {
      ctx.restore();
      return;
    }

    const obj = getActiveObjective(mission);
    const targetBearing = ((Math.atan2(obj.pos[0] - ac.pos[0], -(obj.pos[2] - ac.pos[2])) * 180) / Math.PI + 360) % 360;

    if (cameraMode === 'cockpit') {
      drawCockpit3DMfds(cssW, cssH, ac, mission, weather, obj, acModelMat, viewProj);
    }
    if (uiMode !== 'debrief') {
      drawTargetIndicator(cssW, cssH, viewProj, ac, obj);
      drawCenterPitchLadderAndFpm(cssW, cssH, ac, cameraMode);
      drawSpeedAndAltitudeTapes(cssW, cssH, ac, cameraMode);
      drawApproachGlideslope(cssW, cssH, ac, mission);
    }
    drawHeadingTape(cssW, ac.heading, targetBearing, weather.windVec);
    drawMissionHeader(cssW, mission, ac, weather, perf);

    if (cameraMode !== 'cockpit') {
      drawChaseInstrumentCluster(cssW, cssH, ac, mission);
      if (uiMode === 'playing') drawControlHintBar(cssW, cssH, mouseYokeActive);
    }

    drawWarningsAndBanners(cssW, cssH, ac, mission, timeSec);
    ctx.restore();
  }

  return { render };
}
