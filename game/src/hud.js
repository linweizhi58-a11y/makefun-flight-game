// Canvas 2D avionics renderer for Chase View HUD + lit instrument cluster,
// full first-person Cockpit instrument panel, tactical terrain radar, and target cues.

import {
  clamp, dist3, projectPoint, wrapAngleDelta,
} from './math.js';
import { computePapiLights } from './flightModel.js';
import { getActiveObjective } from './missions.js';
import { RUNWAY, SEA_LEVEL, sampleTerrainHeight } from './terrain.js';

const FONT_MONO = 'ui-monospace, "Cascadia Mono", "Consolas", monospace';
const FONT_SANS = 'system-ui, -apple-system, "Segoe UI", sans-serif';

function buildRadarBackdrop(size = 160) {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  const span = 5200; // meters mapped across radar diameter

  for (let py = 0; py < size; py++) {
    const wz = ((py / size) - 0.5) * span - 250;
    for (let px = 0; px < size; px++) {
      const wx = ((px / size) - 0.5) * span;
      const h = sampleTerrainHeight(wx, wz);
      const idx = (py * size + px) * 4;
      let r, g, b;
      if (h < SEA_LEVEL) {
        r = 10; g = 32; b = 52;
      } else if (h < 45) {
        r = 22; g = 56; b = 44;
      } else if (h < 180) {
        r = 34; g = 74; b = 52;
      } else if (h < 320) {
        r = 76; g = 74; b = 64;
      } else {
        r = 152; g = 148; b = 146;
      }
      // Subtle topographic contour lines every 80 m
      if (h > 4 && Math.abs((h % 80)) < 5.5) {
        r += 16; g += 22; b += 18;
      }
      img.data[idx] = clamp(r, 0, 255);
      img.data[idx + 1] = clamp(g, 0, 255);
      img.data[idx + 2] = clamp(b, 0, 255);
      img.data[idx + 3] = 235;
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
  const v = ((Math.round(n) % 360) + 360) % 360;
  return String(v).padStart(3, '0');
}

function formatClock(sec) {
  const s = Math.max(0, Math.floor(sec));
  const mm = Math.floor(s / 60);
  const ss = s % 60;
  return `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
}

function drawGyroBall(ctx, cx, cy, r, pitchDeg, rollDeg) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.clip();

  ctx.translate(cx, cy);
  ctx.rotate((-rollDeg * Math.PI) / 180);
  const pitchPx = clamp(pitchDeg, -45, 45) * (r / 34);

  // Sky & ground halves
  const skyGrad = ctx.createLinearGradient(0, -r * 1.4 + pitchPx, 0, pitchPx);
  skyGrad.addColorStop(0, '#134e7a');
  skyGrad.addColorStop(1, '#2ca8d6');
  ctx.fillStyle = skyGrad;
  ctx.fillRect(-r * 1.6, -r * 2 + pitchPx, r * 3.2, r * 2);

  const gndGrad = ctx.createLinearGradient(0, pitchPx, 0, r * 1.4 + pitchPx);
  gndGrad.addColorStop(0, '#7c4e24');
  gndGrad.addColorStop(1, '#3b2412');
  ctx.fillStyle = gndGrad;
  ctx.fillRect(-r * 1.6, pitchPx, r * 3.2, r * 2);

  // Horizon bar & pitch ticks
  ctx.strokeStyle = 'rgba(255,255,255,0.92)';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(-r * 1.3, pitchPx);
  ctx.lineTo(r * 1.3, pitchPx);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(255,255,255,0.72)';
  ctx.lineWidth = 1.1;
  for (const deg of [-20, -10, 10, 20]) {
    const y = pitchPx - deg * (r / 34);
    const hw = Math.abs(deg) === 10 ? r * 0.24 : r * 0.36;
    ctx.beginPath();
    ctx.moveTo(-hw, y);
    ctx.lineTo(hw, y);
    ctx.stroke();
  }
  ctx.restore();

  // Fixed aircraft miniature wing reference + glowing bezel
  ctx.save();
  ctx.strokeStyle = '#ffbe44';
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.moveTo(cx - r * 0.44, cy);
  ctx.lineTo(cx - r * 0.14, cy);
  ctx.lineTo(cx - r * 0.14, cy + 5);
  ctx.moveTo(cx + r * 0.44, cy);
  ctx.lineTo(cx + r * 0.14, cy);
  ctx.lineTo(cx + r * 0.14, cy + 5);
  ctx.stroke();
  ctx.fillStyle = '#ffbe44';
  ctx.beginPath();
  ctx.arc(cx, cy, 2.5, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = 'rgba(130, 224, 255, 0.55)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

function drawAnalogDial(ctx, cx, cy, r, label, valueText, norm, opts = {}) {
  ctx.save();
  // Recessed dark dial face with subtle luminous rim
  const bg = ctx.createRadialGradient(cx, cy - r * 0.25, r * 0.1, cx, cy, r);
  bg.addColorStop(0, '#182433');
  bg.addColorStop(1, '#090f18');
  ctx.fillStyle = bg;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = opts.alert ? '#ff4f4f' : 'rgba(116, 215, 255, 0.48)';
  ctx.lineWidth = 2.2;
  ctx.stroke();

  const startA = Math.PI * 0.75;
  const endA = Math.PI * 2.25;
  const sweep = endA - startA;

  // Scale arc background
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(cx, cy, r - 9, startA, endA);
  ctx.stroke();

  // Active value arc
  const clamped = clamp(norm, 0, 1);
  ctx.strokeStyle = opts.alert ? '#ff584d' : (opts.color ?? '#3ae8ff');
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(cx, cy, r - 9, startA, startA + sweep * clamped);
  ctx.stroke();

  // Tick marks
  const ticks = opts.ticks ?? 10;
  for (let i = 0; i <= ticks; i++) {
    const a = startA + (i / ticks) * sweep;
    const inner = i % 2 === 0 ? r - 15 : r - 12;
    ctx.strokeStyle = i % 2 === 0 ? 'rgba(230,245,255,0.75)' : 'rgba(180,210,235,0.4)';
    ctx.lineWidth = i % 2 === 0 ? 1.5 : 1;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * inner, cy + Math.sin(a) * inner);
    ctx.lineTo(cx + Math.cos(a) * (r - 5), cy + Math.sin(a) * (r - 5));
    ctx.stroke();
  }

  // Needle
  const needleA = startA + sweep * clamped;
  ctx.strokeStyle = opts.alert ? '#ff6454' : '#ffbe44';
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(cx - Math.cos(needleA) * 6, cy - Math.sin(needleA) * 6);
  ctx.lineTo(cx + Math.cos(needleA) * (r - 13), cy + Math.sin(needleA) * (r - 13));
  ctx.stroke();
  ctx.fillStyle = '#d7e8f6';
  ctx.beginPath();
  ctx.arc(cx, cy, 3.6, 0, Math.PI * 2);
  ctx.fill();

  // Labels (positioned cleanly inside the dial so text never touches tick marks)
  ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(176, 214, 240, 0.85)';
  ctx.font = `600 ${Math.max(8, Math.round(r * 0.18))}px ${FONT_SANS}`;
  ctx.fillText(label, cx, cy - r * 0.16);

  ctx.fillStyle = opts.alert ? '#ff7c6e' : '#f4fbff';
  ctx.font = `700 ${Math.max(10, Math.round(r * 0.26))}px ${FONT_MONO}`;
  ctx.fillText(valueText, cx, cy + r * 0.62);
  ctx.restore();
}

export function createHudRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  const radar = buildRadarBackdrop(164);

  function drawHeadingTape(w, heading, targetBearing, windX) {
    const tapeW = Math.min(440, w * 0.42);
    const x0 = (w - tapeW) * 0.5;
    const y0 = 16;
    const h = 40;

    ctx.save();
    roundRect(ctx, x0, y0, tapeW, h, 8);
    ctx.fillStyle = 'rgba(8, 16, 28, 0.68)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(92, 216, 255, 0.45)';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    ctx.save();
    roundRect(ctx, x0 + 4, y0 + 2, tapeW - 8, h - 4, 6);
    ctx.clip();

    const pxPerDeg = tapeW / 96;
    const cx = w * 0.5;
    const startDeg = Math.floor((heading - 54) / 5) * 5;
    const endDeg = Math.ceil((heading + 54) / 5) * 5;

    ctx.textAlign = 'center';
    ctx.font = `600 11px ${FONT_MONO}`;
    for (let deg = startDeg; deg <= endDeg; deg += 5) {
      const x = cx + (deg - heading) * pxPerDeg;
      const wrapped = ((deg % 360) + 360) % 360;
      const major = wrapped % 15 === 0;
      ctx.strokeStyle = major ? 'rgba(215, 246, 255, 0.85)' : 'rgba(130, 200, 230, 0.42)';
      ctx.lineWidth = major ? 1.5 : 1;
      ctx.beginPath();
      ctx.moveTo(x, y0 + h - 4);
      ctx.lineTo(x, y0 + h - (major ? 14 : 9));
      ctx.stroke();

      if (wrapped % 30 === 0) {
        const card = wrapped === 0 ? 'N' : wrapped === 90 ? 'E' : wrapped === 180 ? 'S' : wrapped === 270 ? 'W' : pad3(wrapped);
        ctx.fillStyle = wrapped % 90 === 0 ? '#ffc457' : '#d6f4ff';
        ctx.fillText(card, x, y0 + 18);
      }
    }

    // Active target bearing diamond caret on compass tape
    const delta = wrapAngleDelta(targetBearing, heading);
    const caretX = clamp(cx + delta * pxPerDeg, x0 + 14, x0 + tapeW - 14);
    ctx.fillStyle = '#38f0ff';
    ctx.beginPath();
    ctx.moveTo(caretX, y0 + h - 2);
    ctx.lineTo(caretX - 6, y0 + h - 10);
    ctx.lineTo(caretX + 6, y0 + h - 10);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // Center digital heading readout box
    roundRect(ctx, w * 0.5 - 30, y0 + h - 2, 60, 22, 5);
    ctx.fillStyle = '#091423';
    ctx.fill();
    ctx.strokeStyle = '#4be8ff';
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.font = `700 13px ${FONT_MONO}`;
    ctx.fillText(`${pad3(heading)}°`, w * 0.5, y0 + h + 13);

    // Wind drift chip beside heading
    if (Math.abs(windX) > 1.2) {
      ctx.fillStyle = 'rgba(255, 206, 118, 0.88)';
      ctx.font = `600 10px ${FONT_MONO}`;
      ctx.textAlign = 'left';
      ctx.fillText(`XWIND ${windX > 0 ? '→' : '←'} ${Math.abs(windX * 1.94).toFixed(0)}KT`, x0 + tapeW + 10, y0 + 24);
    }
    ctx.restore();
  }

  function drawSpeedAndAltitudeTapes(w, h, ac, cameraMode) {
    const isCockpit = cameraMode === 'cockpit';
    const cy = isCockpit ? h * 0.36 : h * 0.46;
    const tapeH = isCockpit ? Math.min(182, h * 0.27) : Math.min(230, h * 0.34);
    const yTop = cy - tapeH * 0.5;
    const leftX = Math.max(24, w * 0.5 - 270);
    const rightX = Math.min(w - 94, w * 0.5 + 200);
    const tapeW = 70;

    // --- Airspeed Tape (Knots) ---
    ctx.save();
    roundRect(ctx, leftX, yTop, tapeW, tapeH, 8);
    ctx.fillStyle = 'rgba(8, 16, 28, 0.58)';
    ctx.fill();
    ctx.strokeStyle = ac.stalling ? 'rgba(255, 84, 72, 0.9)' : 'rgba(92, 216, 255, 0.42)';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    ctx.save();
    roundRect(ctx, leftX + 2, yTop + 2, tapeW - 4, tapeH - 4, 6);
    ctx.clip();
    const kt = ac.airspeedKt;
    const pxPerKt = 2.4;
    const stallKt = ac.flaps > 0.5 ? 36 : 45;
    // Red stall band below stall speed
    const stallY = cy + (kt - stallKt) * pxPerKt;
    ctx.fillStyle = 'rgba(255, 68, 56, 0.35)';
    ctx.fillRect(leftX + tapeW - 8, stallY, 6, tapeH);

    ctx.font = `600 11px ${FONT_MONO}`;
    ctx.textAlign = 'right';
    const minKt = Math.max(0, Math.floor((kt - 55) / 10) * 10);
    const maxKt = Math.ceil((kt + 55) / 10) * 10;
    for (let v = minKt; v <= maxKt; v += 10) {
      const y = cy - (v - kt) * pxPerKt;
      const major = v % 20 === 0;
      ctx.strokeStyle = v <= stallKt ? '#ff695c' : 'rgba(200, 240, 255, 0.72)';
      ctx.lineWidth = major ? 1.4 : 1;
      ctx.beginPath();
      ctx.moveTo(leftX + tapeW - 2, y);
      ctx.lineTo(leftX + tapeW - (major ? 14 : 8), y);
      ctx.stroke();
      if (major) {
        ctx.fillStyle = v <= stallKt ? '#ff9389' : '#d6f2ff';
        ctx.fillText(String(v), leftX + tapeW - 18, y + 4);
      }
    }
    ctx.restore();

    // Digital Airspeed Box
    roundRect(ctx, leftX - 6, cy - 15, tapeW + 10, 30, 5);
    ctx.fillStyle = ac.stalling ? '#5a1313' : '#091525';
    ctx.fill();
    ctx.strokeStyle = ac.stalling ? '#ff5c4d' : '#46e8ff';
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'right';
    ctx.font = `700 15px ${FONT_MONO}`;
    ctx.fillText(String(Math.round(kt)).padStart(3, ' '), leftX + tapeW - 16, cy + 5);
    ctx.fillStyle = '#7adfff';
    ctx.font = `600 9px ${FONT_SANS}`;
    ctx.textAlign = 'left';
    ctx.fillText('KT', leftX + tapeW - 13, cy + 4);
    ctx.fillStyle = 'rgba(182, 224, 245, 0.88)';
    ctx.fillText('IAS', leftX + 6, yTop - 6);
    ctx.fillText(`THR ${Math.round(ac.throttle * 100)}%`, leftX + 2, yTop + tapeH + 14);
    ctx.restore();

    // --- Altitude Tape (Feet MSL + AGL + VSI) ---
    ctx.save();
    roundRect(ctx, rightX, yTop, tapeW, tapeH, 8);
    ctx.fillStyle = 'rgba(8, 16, 28, 0.58)';
    ctx.fill();
    ctx.strokeStyle = ac.pullUp ? 'rgba(255, 84, 72, 0.95)' : 'rgba(92, 216, 255, 0.42)';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    ctx.save();
    roundRect(ctx, rightX + 2, yTop + 2, tapeW - 4, tapeH - 4, 6);
    ctx.clip();
    const altFt = ac.altitudeFt;
    const pxPerFt = 0.22;
    const minAlt = Math.max(0, Math.floor((altFt - 520) / 100) * 100);
    const maxAlt = Math.ceil((altFt + 520) / 100) * 100;
    ctx.font = `600 11px ${FONT_MONO}`;
    ctx.textAlign = 'left';
    for (let v = minAlt; v <= maxAlt; v += 100) {
      const y = cy - (v - altFt) * pxPerFt;
      const major = v % 200 === 0;
      ctx.strokeStyle = 'rgba(200, 240, 255, 0.72)';
      ctx.lineWidth = major ? 1.4 : 1;
      ctx.beginPath();
      ctx.moveTo(rightX + 2, y);
      ctx.lineTo(rightX + (major ? 14 : 8), y);
      ctx.stroke();
      if (major) {
        ctx.fillStyle = '#d6f2ff';
        ctx.fillText(String(v), rightX + 18, y + 4);
      }
    }
    ctx.restore();

    // Digital Altitude Box
    roundRect(ctx, rightX - 4, cy - 15, tapeW + 12, 30, 5);
    ctx.fillStyle = ac.pullUp ? '#5a1313' : '#091525';
    ctx.fill();
    ctx.strokeStyle = ac.pullUp ? '#ff5c4d' : '#46e8ff';
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'right';
    ctx.font = `700 14px ${FONT_MONO}`;
    ctx.fillText(String(Math.max(0, Math.round(altFt))), rightX + tapeW - 14, cy + 5);
    ctx.fillStyle = '#7adfff';
    ctx.font = `600 9px ${FONT_SANS}`;
    ctx.textAlign = 'left';
    ctx.fillText('FT', rightX + tapeW - 11, cy + 4);

    // AGL + Vertical Speed (FPM)
    ctx.fillStyle = 'rgba(182, 224, 245, 0.88)';
    ctx.font = `600 10px ${FONT_MONO}`;
    ctx.textAlign = 'right';
    ctx.fillText('ALT', rightX + tapeW - 4, yTop - 6);
    const vs = Math.round(ac.verticalSpeedFpm / 10) * 10;
    const vsSign = vs >= 0 ? '+' : '';
    ctx.fillStyle = vs < -950 ? '#ff8b6e' : '#a8e8ff';
    ctx.fillText(`VS ${vsSign}${vs} FPM`, rightX + tapeW + 4, yTop + tapeH + 14);
    ctx.fillStyle = ac.aglM < 30 ? '#ffbe44' : 'rgba(182, 224, 245, 0.82)';
    ctx.fillText(`AGL ${Math.round(ac.aglM * 3.28)} FT`, rightX + tapeW + 4, yTop + tapeH + 28);
    ctx.restore();
  }

  function drawCenterPitchLadder(w, h, ac, cameraMode) {
    const cx = w * 0.5;
    const cy = cameraMode === 'cockpit' ? h * 0.36 : h * 0.46;
    ctx.save();
    ctx.beginPath();
    ctx.rect(cx - 145, cy - 110, 290, 220);
    ctx.clip();

    ctx.translate(cx, cy);
    ctx.rotate((-ac.roll * Math.PI) / 180);
    const pxPerDeg = 4.6;
    const pitchOff = ac.pitch * pxPerDeg;

    ctx.strokeStyle = 'rgba(110, 242, 255, 0.62)';
    ctx.fillStyle = 'rgba(145, 245, 255, 0.76)';
    ctx.font = `600 10px ${FONT_MONO}`;
    ctx.lineWidth = 1.4;

    for (let deg = -30; deg <= 30; deg += 10) {
      const y = pitchOff - deg * pxPerDeg;
      if (deg === 0) {
        ctx.beginPath();
        ctx.moveTo(-110, y); ctx.lineTo(-28, y);
        ctx.moveTo(28, y); ctx.lineTo(110, y);
        ctx.stroke();
      } else {
        const hw = 48;
        ctx.setLineDash(deg < 0 ? [5, 4] : []);
        ctx.beginPath();
        ctx.moveTo(-hw, y); ctx.lineTo(-20, y);
        ctx.moveTo(20, y); ctx.lineTo(hw, y);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.textAlign = 'right';
        ctx.fillText(String(Math.abs(deg)), -hw - 5, y + 3);
        ctx.textAlign = 'left';
        ctx.fillText(String(Math.abs(deg)), hw + 5, y + 3);
      }
    }
    ctx.restore();

    // Fixed boresight chevron + flight-path vector
    ctx.save();
    ctx.strokeStyle = '#ffcb52';
    ctx.lineWidth = 2.0;
    ctx.beginPath();
    ctx.moveTo(cx - 18, cy);
    ctx.lineTo(cx - 6, cy);
    ctx.lineTo(cx, cy + 6);
    ctx.lineTo(cx + 6, cy);
    ctx.lineTo(cx + 18, cy);
    ctx.stroke();

    // Flight-path velocity marker (shows true climb/sink angle relative to nose)
    const fpvY = clamp(cy + ac.aoaDeg * 2.4, cy - 60, cy + 60);
    ctx.strokeStyle = 'rgba(82, 255, 198, 0.85)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(cx, fpvY, 5.5, 0, Math.PI * 2);
    ctx.moveTo(cx - 14, fpvY); ctx.lineTo(cx - 5.5, fpvY);
    ctx.moveTo(cx + 5.5, fpvY); ctx.lineTo(cx + 14, fpvY);
    ctx.moveTo(cx, fpvY - 5.5); ctx.lineTo(cx, fpvY - 12);
    ctx.stroke();
    ctx.restore();
  }

  function drawTargetIndicator(w, h, viewProj, ac, obj) {
    const p = projectPoint(obj.pos, viewProj, w, h);
    const distM = Math.round(dist3(ac.pos, obj.pos));
    const color = obj.isFuel ? '#3ef29e' : obj.isRunway ? '#4ce8ff' : '#ffbe44';

    ctx.save();
    if (!p.behind && p.x > 36 && p.x < w - 36 && p.y > 48 && p.y < h - 80) {
      // On-screen luminous diamond reticle around active ring/runway
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(p.x, p.y - 14);
      ctx.lineTo(p.x + 14, p.y);
      ctx.lineTo(p.x, p.y + 14);
      ctx.lineTo(p.x - 14, p.y);
      ctx.closePath();
      ctx.stroke();

      ctx.font = `700 11px ${FONT_MONO}`;
      ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(8, 16, 28, 0.72)';
      const tag = `${obj.kind} · ${distM}M`;
      const tw = ctx.measureText(tag).width + 12;
      roundRect(ctx, p.x - tw * 0.5, p.y - 34, tw, 17, 4);
      ctx.fill();
      ctx.fillStyle = color;
      ctx.fillText(tag, p.x, p.y - 22);
    } else {
      // Off-screen edge arrow pointing cleanly toward active objective
      const dx = p.behind ? -p.ndcX : p.ndcX;
      const dy = p.behind ? p.ndcY : -p.ndcY;
      const ang = Math.atan2(dy, dx);
      const ex = clamp(w * 0.5 + Math.cos(ang) * (w * 0.41), 46, w - 46);
      const ey = clamp(h * 0.5 + Math.sin(ang) * (h * 0.37), 72, h - 100);
      ctx.translate(ex, ey);
      ctx.rotate(ang);
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(12, 0);
      ctx.lineTo(-8, -7);
      ctx.lineTo(-4, 0);
      ctx.lineTo(-8, 7);
      ctx.closePath();
      ctx.fill();
      ctx.rotate(-ang);
      ctx.font = `700 10px ${FONT_MONO}`;
      ctx.textAlign = 'center';
      ctx.fillText(`${distM}M`, 0, 20);
    }
    ctx.restore();
  }

  function drawMissionHeader(w, mission, ac) {
    // Top-left mission status card
    ctx.save();
    roundRect(ctx, 18, 16, 248, 66, 10);
    ctx.fillStyle = 'rgba(8, 16, 28, 0.72)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(92, 216, 255, 0.36)';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    ctx.fillStyle = '#ffbe44';
    ctx.font = `700 10px ${FONT_MONO}`;
    ctx.fillText(`${mission.code} · ${mission.difficulty}`, 30, 34);
    ctx.fillStyle = '#f2f9ff';
    ctx.font = `700 14px ${FONT_SANS}`;
    ctx.fillText(mission.name, 30, 52);

    const objText = mission.phase === 'approach'
      ? 'FINAL: LAND ON RWY 36'
      : `GATES ${mission.ringsCleared}/${mission.totalRings} · STREAK ×${Math.max(1, mission.streak)}`;
    ctx.fillStyle = mission.phase === 'approach' ? '#46f0ff' : '#9ad8f4';
    ctx.font = `600 11px ${FONT_MONO}`;
    ctx.fillText(objText, 30, 70);

    // Top-right Score, Clock & Camera pill
    const rx = w - 234;
    roundRect(ctx, rx, 16, 216, 66, 10);
    ctx.fillStyle = 'rgba(8, 16, 28, 0.72)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(92, 216, 255, 0.36)';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    ctx.textAlign = 'left';
    ctx.fillStyle = '#8ec7e6';
    ctx.font = `600 10px ${FONT_MONO}`;
    ctx.fillText('SCORE', rx + 14, 34);
    ctx.fillStyle = '#ffffff';
    ctx.font = `700 18px ${FONT_MONO}`;
    ctx.fillText(mission.score.toLocaleString('en-US'), rx + 14, 56);

    const rem = Math.max(0, mission.timeLimitSec - mission.elapsed);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#8ec7e6';
    ctx.font = `600 10px ${FONT_MONO}`;
    ctx.fillText('TIME', rx + 202, 34);
    ctx.fillStyle = rem < 30 ? '#ff6c5c' : '#ffcf6b';
    ctx.font = `700 17px ${FONT_MONO}`;
    ctx.fillText(formatClock(rem), rx + 202, 56);

    ctx.fillStyle = 'rgba(175, 225, 245, 0.76)';
    ctx.font = `600 10px ${FONT_MONO}`;
    ctx.fillText(`G ${ac.gForce.toFixed(1)} · [C] CAM · [P] PAUSE`, rx + 202, 73);
    ctx.restore();
  }

  function drawChaseInstrumentCluster(w, h, ac, mission) {
    // Bottom-Left Lit Avionics Cluster: Gyro Horizon + Engine/Fuel/Hull + Gear/Flap Lamps
    const panelW = 312;
    const panelH = 122;
    const px = 18;
    const py = h - panelH - 18;

    ctx.save();
    roundRect(ctx, px, py, panelW, panelH, 12);
    ctx.fillStyle = 'rgba(8, 15, 26, 0.80)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(92, 216, 255, 0.45)';
    ctx.lineWidth = 1.4;
    ctx.stroke();

    // Lit Gyro Horizon Ball
    drawGyroBall(ctx, px + 56, py + 61, 44, ac.pitch, ac.roll);

    // Lit RPM / Throttle Arc Dial
    drawAnalogDial(
      ctx,
      px + 150,
      py + 58,
      38,
      'THR / RPM',
      `${Math.round(ac.throttle * 100)}%`,
      ac.throttle,
      { color: ac.throttle > 0.85 ? '#ff9f38' : '#3ee8ff', ticks: 8 },
    );

    // Fuel & Hull illuminated telemetry bars + status lamps
    const bx = px + 200;
    const bw = 98;

    ctx.font = `700 10px ${FONT_MONO}`;
    ctx.fillStyle = ac.lowFuel ? '#ff6454' : '#9dd9f4';
    ctx.fillText(`FUEL ${Math.round(ac.fuel)}%`, bx, py + 24);
    roundRect(ctx, bx, py + 29, bw, 11, 4);
    ctx.fillStyle = 'rgba(255,255,255,0.10)';
    ctx.fill();
    roundRect(ctx, bx, py + 29, bw * clamp(ac.fuel / 100, 0, 1), 11, 4);
    ctx.fillStyle = ac.lowFuel ? '#ff5544' : ac.fuel < 40 ? '#ffbe44' : '#3bf09c';
    ctx.fill();

    ctx.fillStyle = ac.hull < 45 ? '#ff6454' : '#9dd9f4';
    ctx.fillText(`HULL ${Math.round(ac.hull)}%`, bx, py + 58);
    roundRect(ctx, bx, py + 63, bw, 11, 4);
    ctx.fillStyle = 'rgba(255,255,255,0.10)';
    ctx.fill();
    roundRect(ctx, bx, py + 63, bw * clamp(ac.hull / 100, 0, 1), 11, 4);
    ctx.fillStyle = ac.hull < 35 ? '#ff4e42' : ac.hull < 68 ? '#ffbe44' : '#42dcff';
    ctx.fill();

    // Lit System Lamps (GEAR / FLAPS / BRK)
    const lamps = [
      { label: 'GEAR', on: ac.gear > 0.5, col: '#3ef29e' },
      { label: 'FLAP', on: ac.flaps > 0.5, col: '#ffbe44' },
      { label: 'BRK', on: ac.brakes > 0.5, col: '#ff6d52' },
    ];
    lamps.forEach((lm, idx) => {
      const lx = bx + idx * 34;
      const ly = py + 86;
      roundRect(ctx, lx, ly, 30, 22, 4);
      ctx.fillStyle = lm.on ? lm.col : 'rgba(255,255,255,0.08)';
      ctx.fill();
      ctx.strokeStyle = lm.on ? '#ffffff' : 'rgba(150, 200, 230, 0.25)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = lm.on ? '#07131e' : 'rgba(170, 200, 220, 0.55)';
      ctx.font = `700 9px ${FONT_MONO}`;
      ctx.textAlign = 'center';
      ctx.fillText(lm.label, lx + 15, ly + 14);
    });
    ctx.restore();

    // Bottom-Right Tactical Terrain & Course Radar
    drawTacticalRadar(w - 178, h - 180, 160, ac, mission);
  }

  function drawTacticalRadar(rx, ry, size, ac, mission) {
    ctx.save();
    roundRect(ctx, rx, ry, size, size, 12);
    ctx.fillStyle = 'rgba(8, 15, 26, 0.82)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(92, 216, 255, 0.45)';
    ctx.lineWidth = 1.4;
    ctx.stroke();

    ctx.save();
    roundRect(ctx, rx + 4, ry + 4, size - 8, size - 8, 9);
    ctx.clip();
    ctx.drawImage(radar.canvas, rx + 4, ry + 4, size - 8, size - 8);

    const toRadar = (wx, wz) => [
      rx + 4 + ((wx / radar.span) + 0.5) * (size - 8),
      ry + 4 + (((wz - radar.zOffset) / radar.span) + 0.5) * (size - 8),
    ];

    // Runway strip on radar
    const [rsx, rsy] = toRadar(RUNWAY.centerX, RUNWAY.southZ);
    const [rnx, rny] = toRadar(RUNWAY.centerX, RUNWAY.northZ);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(rsx, rsy);
    ctx.lineTo(rnx, rny);
    ctx.stroke();

    // Course polyline + ring dots
    ctx.strokeStyle = 'rgba(255, 198, 86, 0.45)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    for (let i = mission.activeIndex; i < mission.rings.length; i++) {
      const [px, py] = toRadar(mission.rings[i].pos[0], mission.rings[i].pos[2]);
      if (i === mission.activeIndex) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();

    for (let i = mission.activeIndex; i < mission.rings.length; i++) {
      const ring = mission.rings[i];
      const [px, py] = toRadar(ring.pos[0], ring.pos[2]);
      const active = i === mission.activeIndex;
      ctx.fillStyle = ring.type === 'fuel' ? '#3ef29e' : active ? '#42f0ff' : '#ffb948';
      ctx.beginPath();
      ctx.arc(px, py, active ? 4.4 : 2.8, 0, Math.PI * 2);
      ctx.fill();
      if (active) {
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.3;
        ctx.stroke();
      }
    }

    // Live Aircraft Icon & Heading Cone
    const [ax, ay] = toRadar(ac.pos[0], ac.pos[2]);
    ctx.save();
    ctx.translate(ax, ay);
    ctx.rotate((ac.heading * Math.PI) / 180);
    ctx.fillStyle = 'rgba(72, 236, 255, 0.22)';
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(-10, -24);
    ctx.lineTo(10, -24);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#ff5738';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(0, -7);
    ctx.lineTo(5.5, 5);
    ctx.lineTo(0, 2.5);
    ctx.lineTo(-5.5, 5);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    ctx.restore();

    // Radar corner tag
    ctx.fillStyle = 'rgba(210, 245, 255, 0.86)';
    ctx.font = `700 9px ${FONT_MONO}`;
    ctx.fillText('NAV RADAR · RWY 36', rx + 10, ry + 17);
    ctx.restore();
  }

  function drawCockpitFrameAndPanel(w, h, ac, mission, obj) {
    // 1. Subtle curved canopy acrylic reflection sheen + angled canopy pillars
    const dashTop = Math.round(h * 0.65);
    ctx.save();
    const sheen = ctx.createLinearGradient(0, 0, w * 0.65, dashTop);
    sheen.addColorStop(0, 'rgba(255, 210, 155, 0.08)');
    sheen.addColorStop(0.28, 'rgba(255, 224, 180, 0.02)');
    sheen.addColorStop(0.65, 'rgba(90, 185, 255, 0.0)');
    sheen.addColorStop(1, 'rgba(120, 210, 255, 0.05)');
    ctx.fillStyle = sheen;
    ctx.fillRect(0, 0, w, dashTop + 20);

    ctx.strokeStyle = '#151c26';
    ctx.lineWidth = Math.max(18, w * 0.016);
    ctx.beginPath();
    ctx.moveTo(w * 0.04, dashTop + 18);
    ctx.lineTo(w * 0.11, 0);
    ctx.moveTo(w * 0.96, dashTop + 18);
    ctx.lineTo(w * 0.89, 0);
    ctx.moveTo(0, 5);
    ctx.lineTo(w, 5);
    ctx.stroke();

    // Subtle specular metallic highlight along canopy bow
    ctx.strokeStyle = 'rgba(255, 198, 140, 0.26)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(w * 0.05, dashTop + 10);
    ctx.lineTo(w * 0.12, 0);
    ctx.moveTo(w * 0.95, dashTop + 10);
    ctx.lineTo(w * 0.88, 0);
    ctx.stroke();

    // 2. Sculpted Glare Shield & Riveted Instrument Panel Console
    const panelGrad = ctx.createLinearGradient(0, dashTop - 16, 0, h);
    panelGrad.addColorStop(0, '#253040');
    panelGrad.addColorStop(0.14, '#141c27');
    panelGrad.addColorStop(1, '#090e16');

    ctx.fillStyle = panelGrad;
    ctx.beginPath();
    ctx.moveTo(0, dashTop + 34);
    ctx.quadraticCurveTo(w * 0.18, dashTop - 18, w * 0.5, dashTop - 20);
    ctx.quadraticCurveTo(w * 0.82, dashTop - 18, w, dashTop + 34);
    ctx.lineTo(w, h);
    ctx.lineTo(0, h);
    ctx.closePath();
    ctx.fill();

    // Riveted console bevel & warm sunset rim reflection across top of glare shield
    ctx.strokeStyle = 'rgba(255, 178, 112, 0.42)';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(0, dashTop + 34);
    ctx.quadraticCurveTo(w * 0.18, dashTop - 18, w * 0.5, dashTop - 20);
    ctx.quadraticCurveTo(w * 0.82, dashTop - 18, w, dashTop + 34);
    ctx.stroke();

    // Subtle instrument panel seam & screw fasteners
    ctx.fillStyle = 'rgba(130, 175, 210, 0.25)';
    for (let i = 1; i <= 11; i++) {
      const rx = (w / 12) * i;
      ctx.beginPath();
      ctx.arc(rx, dashTop + 26, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // 3. Illuminated Annunciator Warning Strip across top center of glare shield
    const stripW = 420;
    const stripX = (w - stripW) * 0.5;
    const stripY = dashTop - 10;
    roundRect(ctx, stripX, stripY, stripW, 24, 6);
    ctx.fillStyle = '#080e16';
    ctx.fill();
    ctx.strokeStyle = 'rgba(110, 210, 255, 0.35)';
    ctx.lineWidth = 1;
    ctx.stroke();

    const ann = [
      { txt: 'GEAR DN', on: ac.gear > 0.6, col: '#3ef29e' },
      { txt: 'FLAPS', on: ac.flaps > 0.5, col: '#ffbe44' },
      { txt: 'STALL', on: ac.stalling, col: '#ff483b' },
      { txt: 'LOW FUEL', on: ac.lowFuel, col: '#ff942e' },
      { txt: 'PULL UP', on: ac.pullUp, col: '#ff483b' },
      { txt: obj.isRunway ? 'RWY 36' : 'GATE LOCK', on: true, col: '#3ee8ff' },
    ];
    ann.forEach((a, i) => {
      const ax = stripX + 6 + i * 68.5;
      roundRect(ctx, ax, stripY + 4, 64, 16, 3);
      ctx.fillStyle = a.on ? a.col : 'rgba(255,255,255,0.06)';
      ctx.fill();
      ctx.fillStyle = a.on ? '#08121c' : 'rgba(160, 190, 215, 0.42)';
      ctx.font = `700 9px ${FONT_MONO}`;
      ctx.textAlign = 'center';
      ctx.fillText(a.txt, ax + 32, stripY + 15);
    });

    // 4. Center Primary Flight Display (Lit Gyro + Digital HDG/IAS/ALT)
    const cy = dashTop + (h - dashTop) * 0.54;
    const pfdR = Math.min(72, (h - dashTop) * 0.34);
    const dialR = Math.min(54, (h - dashTop) * 0.27);

    // Center recessed glass MFD bezel
    roundRect(ctx, w * 0.5 - pfdR - 26, cy - pfdR - 18, (pfdR + 26) * 2, (pfdR + 18) * 2, 12);
    ctx.fillStyle = '#08111c';
    ctx.fill();
    ctx.strokeStyle = 'rgba(84, 218, 255, 0.52)';
    ctx.lineWidth = 1.6;
    ctx.stroke();

    drawGyroBall(ctx, w * 0.5, cy, pfdR, ac.pitch, ac.roll);

    // Left Dials: Airspeed & RPM/Throttle
    drawAnalogDial(ctx, w * 0.5 - pfdR - dialR - 54, cy - 2, dialR, 'AIRSPEED', `${Math.round(ac.airspeedKt)} KT`, ac.airspeedKt / 200, {
      color: '#3ee8ff',
      alert: ac.stalling,
    });
    drawAnalogDial(ctx, w * 0.5 - pfdR - dialR * 3 - 76, cy + 12, dialR * 0.88, 'RPM / THR', `${Math.round(ac.rpm)}`, ac.throttle, {
      color: ac.throttle > 0.85 ? '#ff9d36' : '#58f0b8',
    });

    // Right Dials: Altimeter & Fuel
    drawAnalogDial(ctx, w * 0.5 + pfdR + dialR + 54, cy - 2, dialR, 'ALTITUDE', `${Math.round(ac.altitudeFt)} FT`, (ac.altitudeFt % 2000) / 2000, {
      color: '#ffbe44',
      alert: ac.pullUp,
    });
    drawAnalogDial(ctx, w * 0.5 + pfdR + dialR * 3 + 76, cy + 12, dialR * 0.88, 'FUEL TANK', `${Math.round(ac.fuel)}%`, ac.fuel / 100, {
      color: '#3ef29e',
      alert: ac.lowFuel,
    });

    // Live Flight Stick / Control Deflection Indicator at bottom center
    const sx = w * 0.5 + ac.controlSurfaces.aileron * 24;
    const sy = h - 22 - ac.controlSurfaces.elevator * 10;
    ctx.strokeStyle = 'rgba(130, 215, 255, 0.35)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(w * 0.5, h);
    ctx.lineTo(sx, sy);
    ctx.stroke();
    ctx.fillStyle = '#253142';
    ctx.strokeStyle = '#ffbe44';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(sx, sy, 8, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Right-side compact Radar inset in cockpit
    drawTacticalRadar(w - 154, h - 154, 138, ac, mission);
    ctx.restore();
  }

  function drawApproachGlideslope(w, h, ac, mission) {
    // Show live PAPI lights & glideslope guidance card only on approach phase or lined up south of RWY 36
    const distRwy = Math.hypot(ac.pos[0] - RUNWAY.centerX, ac.pos[2] - RUNWAY.southZ);
    const onApproachCorridor = mission.phase === 'approach' || (ac.pos[2] > RUNWAY.southZ - 40 && Math.abs(ac.pos[0]) < 240);
    if (!onApproachCorridor || distRwy > 1350 || ac.pos[2] < RUNWAY.northZ - 100) return;

    const papi = computePapiLights(ac.pos);
    const bx = w * 0.5 - 122;
    const by = 88;
    ctx.save();
    roundRect(ctx, bx, by, 244, 44, 8);
    ctx.fillStyle = 'rgba(8, 16, 28, 0.74)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(72, 236, 255, 0.55)';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    ctx.fillStyle = '#48f0ff';
    ctx.font = `700 10px ${FONT_MONO}`;
    ctx.fillText('RWY 36 APPROACH · PAPI', bx + 12, by + 16);

    const whiteCount = papi.filter(Boolean).length;
    const slopeLabel = whiteCount === 2 ? 'ON GLIDESLOPE' : whiteCount > 2 ? 'HIGH · REDUCE THR' : 'LOW · ADD POWER';
    ctx.fillStyle = whiteCount === 2 ? '#3ef29e' : '#ffbe44';
    ctx.fillText(slopeLabel, bx + 12, by + 34);

    // 4 lit PAPI lamp dots
    papi.forEach((isWhite, i) => {
      const lx = bx + 168 + i * 18;
      const ly = by + 23;
      ctx.fillStyle = isWhite ? '#fff8df' : '#ff3c2e';
      ctx.shadowColor = isWhite ? '#fff0b8' : '#ff3c2e';
      ctx.shadowBlur = 10;
      ctx.beginPath();
      ctx.arc(lx, ly, 5.5, 0, Math.PI * 2);
      ctx.fill();
    });
    ctx.shadowBlur = 0;
    ctx.restore();
  }

  function drawWarningsAndBanners(w, h, ac, mission) {
    // Critical alert pill (STALL / PULL UP / LOW FUEL / GEAR UP ON APPROACH)
    let warn = null;
    if (ac.pullUp) warn = { txt: 'PULL UP · TERRAIN AHEAD', col: '#ff4438' };
    else if (ac.stalling) warn = { txt: 'STALL WARNING · LOWER NOSE & ADD THROTTLE', col: '#ff5244' };
    else if (mission.phase === 'approach' && ac.aglM < 90 && ac.gear < 0.5) warn = { txt: 'DEPLOY LANDING GEAR [G]', col: '#ffbe44' };
    else if (ac.lowFuel) warn = { txt: `LOW FUEL (${Math.round(ac.fuel)}%) · LEAN THROTTLE`, col: '#ff9c38' };

    if (warn) {
      ctx.save();
      ctx.font = `700 12px ${FONT_MONO}`;
      const tw = ctx.measureText(warn.txt).width + 28;
      roundRect(ctx, (w - tw) * 0.5, 138, tw, 28, 6);
      ctx.fillStyle = 'rgba(26, 8, 8, 0.82)';
      ctx.fill();
      ctx.strokeStyle = warn.col;
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.fillStyle = warn.col;
      ctx.textAlign = 'center';
      ctx.fillText(warn.txt, w * 0.5, 156);
      ctx.restore();
    }

    // Event celebration / objective banner
    if (mission.bannerTimer > 0 && mission.bannerText) {
      const alpha = clamp(mission.bannerTimer * 1.4, 0, 1);
      ctx.save();
      ctx.globalAlpha = alpha;
      const bw = 380;
      const bx = (w - bw) * 0.5;
      const by = h * 0.22;
      roundRect(ctx, bx, by, bw, 52, 10);
      ctx.fillStyle = 'rgba(8, 16, 28, 0.78)';
      ctx.fill();
      ctx.strokeStyle = mission.bannerColor;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.textAlign = 'center';
      ctx.fillStyle = mission.bannerColor;
      ctx.font = `700 14px ${FONT_MONO}`;
      ctx.fillText(mission.bannerText, w * 0.5, by + 22);
      if (mission.bannerSub) {
        ctx.fillStyle = '#e5f5ff';
        ctx.font = `600 11px ${FONT_SANS}`;
        ctx.fillText(mission.bannerSub, w * 0.5, by + 40);
      }
      ctx.restore();
    }

    // Red hull impact vignette flash
    if (ac.damageFlash > 0.02) {
      ctx.save();
      ctx.fillStyle = `rgba(255, 48, 32, ${ac.damageFlash * 0.35})`;
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
    }
  }

  function drawControlHintBar(w, h, mouseYokeActive) {
    ctx.save();
    const txt = `W/S PITCH · A/D ROLL · Q/E YAW · SHIFT/CTRL THR · F FLAPS · G GEAR · B BRAKE · C VIEW · ${mouseYokeActive ? 'MOUSE YOKE ON [V]' : 'MOUSE [V]'}`;
    ctx.font = `600 10px ${FONT_MONO}`;
    const tw = ctx.measureText(txt).width + 24;
    const x = (w - tw) * 0.5;
    const y = h - 30;
    roundRect(ctx, x, y, tw, 20, 6);
    ctx.fillStyle = 'rgba(8, 15, 26, 0.62)';
    ctx.fill();
    ctx.fillStyle = 'rgba(195, 232, 250, 0.85)';
    ctx.textAlign = 'center';
    ctx.fillText(txt, w * 0.5, y + 13);
    ctx.restore();
  }

  function render(ac, mission, viewProj, cameraMode, uiMode, mouseYokeActive) {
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

    // On Title screen, keep minimal HUD clean behind the title card
    if (uiMode === 'title') {
      ctx.restore();
      return;
    }

    const obj = getActiveObjective(mission);
    const targetBearing = ((Math.atan2(obj.pos[0] - ac.pos[0], -(obj.pos[2] - ac.pos[2])) * 180) / Math.PI + 360) % 360;

    // Draw cockpit frame underneath top HUD overlays so pillars never obscure score or mission cards
    if (cameraMode === 'cockpit') {
      drawCockpitFrameAndPanel(cssW, cssH, ac, mission, obj);
    }

    if (uiMode !== 'debrief') {
      drawTargetIndicator(cssW, cssH, viewProj, ac, obj);
      drawCenterPitchLadder(cssW, cssH, ac, cameraMode);
      drawSpeedAndAltitudeTapes(cssW, cssH, ac, cameraMode);
      drawApproachGlideslope(cssW, cssH, ac, mission);
    }
    drawHeadingTape(cssW, ac.heading, targetBearing, mission.wind[0]);
    drawMissionHeader(cssW, mission, ac);

    if (cameraMode !== 'cockpit') {
      drawChaseInstrumentCluster(cssW, cssH, ac, mission);
      if (uiMode === 'playing') {
        drawControlHintBar(cssW, cssH, mouseYokeActive);
      }
    }

    drawWarningsAndBanners(cssW, cssH, ac, mission);
    ctx.restore();
  }

  return { render };
}
