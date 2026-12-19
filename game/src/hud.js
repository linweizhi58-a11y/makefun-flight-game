// Canvas 2D avionics renderer: edge-docked semi-translucent Chase HUD (leaves central 78% clear),
// sculpted first-person Cockpit instrument console, magnetic wet compass, tactical radar & PAPI cues.

import { clamp, dist3, projectPoint, wrapAngleDelta } from './math.js';
import { computePapiLights } from './flightModel.js';
import { getActiveObjective } from './missions.js';
import { RUNWAY, SEA_LEVEL, sampleTerrainHeight } from './terrain.js';
import { describeLighting } from './weather.js';

const FONT_MONO = 'ui-monospace, "Cascadia Mono", "Consolas", monospace';
const FONT_SANS = 'system-ui, -apple-system, "Segoe UI", sans-serif';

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
      if (h < SEA_LEVEL) { r = 9; g = 28; b = 48; }
      else if (h < 48) { r = 20; g = 52; b = 42; }
      else if (h < 185) { r = 30; g = 68; b = 50; }
      else if (h < 310) { r = 72; g = 72; b = 66; }
      else { r = 148; g = 148; b = 154; }
      if (h > 4 && Math.abs(h % 80) < 5.5) { r += 16; g += 22; b += 20; }
      img.data[idx] = clamp(r, 0, 255);
      img.data[idx + 1] = clamp(g, 0, 255);
      img.data[idx + 2] = clamp(b, 0, 255);
      img.data[idx + 3] = 225;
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

function drawGyroBall(ctx, cx, cy, r, pitchDeg, rollDeg) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.clip();
  ctx.translate(cx, cy);
  ctx.rotate((-rollDeg * Math.PI) / 180);
  const pitchPx = clamp(pitchDeg, -45, 45) * (r / 34);

  const skyG = ctx.createLinearGradient(0, -r * 1.4 + pitchPx, 0, pitchPx);
  skyG.addColorStop(0, '#0f3c68');
  skyG.addColorStop(1, '#2694c8');
  ctx.fillStyle = skyG;
  ctx.fillRect(-r * 1.6, -r * 2 + pitchPx, r * 3.2, r * 2);

  const gndG = ctx.createLinearGradient(0, pitchPx, 0, r * 1.4 + pitchPx);
  gndG.addColorStop(0, '#854e22');
  gndG.addColorStop(1, '#341e0f');
  ctx.fillStyle = gndG;
  ctx.fillRect(-r * 1.6, pitchPx, r * 3.2, r * 2);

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

  // Bank index ticks along upper rim + aircraft wing reticle
  ctx.save();
  for (const deg of [-45, -30, -15, 0, 15, 30, 45]) {
    const a = -Math.PI * 0.5 + (deg * Math.PI) / 180;
    ctx.strokeStyle = deg === 0 ? '#ffbe44' : 'rgba(210,242,255,0.75)';
    ctx.lineWidth = deg === 0 ? 2 : 1.2;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * (r - 6), cy + Math.sin(a) * (r - 6));
    ctx.lineTo(cx + Math.cos(a) * (r - 1), cy + Math.sin(a) * (r - 1));
    ctx.stroke();
  }
  ctx.strokeStyle = '#ffbe44';
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.moveTo(cx - r * 0.42, cy); ctx.lineTo(cx - r * 0.14, cy); ctx.lineTo(cx - r * 0.14, cy + 5);
  ctx.moveTo(cx + r * 0.42, cy); ctx.lineTo(cx + r * 0.14, cy); ctx.lineTo(cx + r * 0.14, cy + 5);
  ctx.stroke();
  ctx.fillStyle = '#ffbe44';
  ctx.beginPath();
  ctx.arc(cx, cy, 2.5, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = 'rgba(130, 224, 255, 0.58)';
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

function drawAnalogDial(ctx, cx, cy, r, label, valueText, norm, opts = {}) {
  ctx.save();
  const bg = ctx.createRadialGradient(cx, cy - r * 0.25, r * 0.1, cx, cy, r);
  bg.addColorStop(0, '#1a2738');
  bg.addColorStop(1, '#080e16');
  ctx.fillStyle = bg;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = opts.alert ? '#ff5247' : 'rgba(116, 215, 255, 0.52)';
  ctx.lineWidth = 2.2;
  ctx.stroke();

  const startA = Math.PI * 0.75;
  const sweep = Math.PI * 1.5;
  ctx.strokeStyle = 'rgba(255,255,255,0.14)';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(cx, cy, r - 9, startA, startA + sweep);
  ctx.stroke();

  const clamped = clamp(norm, 0, 1);
  ctx.strokeStyle = opts.alert ? '#ff584d' : (opts.color ?? '#3ae8ff');
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(cx, cy, r - 9, startA, startA + sweep * clamped);
  ctx.stroke();

  const ticks = opts.ticks ?? 10;
  for (let i = 0; i <= ticks; i++) {
    const a = startA + (i / ticks) * sweep;
    const inner = i % 2 === 0 ? r - 15 : r - 12;
    ctx.strokeStyle = i % 2 === 0 ? 'rgba(235,248,255,0.78)' : 'rgba(180,210,235,0.42)';
    ctx.lineWidth = i % 2 === 0 ? 1.5 : 1;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * inner, cy + Math.sin(a) * inner);
    ctx.lineTo(cx + Math.cos(a) * (r - 5), cy + Math.sin(a) * (r - 5));
    ctx.stroke();
  }

  const needleA = startA + sweep * clamped;
  ctx.strokeStyle = opts.alert ? '#ff6454' : '#ffbe44';
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(cx - Math.cos(needleA) * 6, cy - Math.sin(needleA) * 6);
  ctx.lineTo(cx + Math.cos(needleA) * (r - 13), cy + Math.sin(needleA) * (r - 13));
  ctx.stroke();
  ctx.fillStyle = '#dcebf7';
  ctx.beginPath();
  ctx.arc(cx, cy, 3.6, 0, Math.PI * 2);
  ctx.fill();

  ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(176, 214, 240, 0.88)';
  ctx.font = `600 ${Math.max(8, Math.round(r * 0.18))}px ${FONT_SANS}`;
  ctx.fillText(label, cx, cy - r * 0.16);

  ctx.fillStyle = opts.alert ? '#ff7c6e' : '#f4fbff';
  ctx.font = `700 ${Math.max(10, Math.round(r * 0.27))}px ${FONT_MONO}`;
  ctx.fillText(valueText, cx, cy + r * 0.62);
  ctx.restore();
}

export function createHudRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  const radar = buildRadarBackdrop(152);

  function drawHeadingTape(w, heading, targetBearing, windVec) {
    const tapeW = Math.min(410, w * 0.38);
    const x0 = (w - tapeW) * 0.5;
    const y0 = 14;
    const h = 36;

    ctx.save();
    roundRect(ctx, x0, y0, tapeW, h, 8);
    ctx.fillStyle = 'rgba(7, 14, 25, 0.52)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(92, 216, 255, 0.42)';
    ctx.lineWidth = 1.1;
    ctx.stroke();

    ctx.save();
    roundRect(ctx, x0 + 4, y0 + 2, tapeW - 8, h - 4, 6);
    ctx.clip();
    const pxPerDeg = tapeW / 96;
    const cx = w * 0.5;
    ctx.textAlign = 'center';
    ctx.font = `600 11px ${FONT_MONO}`;
    for (let deg = Math.floor((heading - 54) / 5) * 5; deg <= Math.ceil((heading + 54) / 5) * 5; deg += 5) {
      const x = cx + (deg - heading) * pxPerDeg;
      const wrapped = ((deg % 360) + 360) % 360;
      const major = wrapped % 15 === 0;
      ctx.strokeStyle = major ? 'rgba(220, 248, 255, 0.88)' : 'rgba(130, 200, 230, 0.40)';
      ctx.lineWidth = major ? 1.5 : 1;
      ctx.beginPath();
      ctx.moveTo(x, y0 + h - 3);
      ctx.lineTo(x, y0 + h - (major ? 12 : 7));
      ctx.stroke();
      if (wrapped % 30 === 0) {
        const card = wrapped === 0 ? 'N' : wrapped === 90 ? 'E' : wrapped === 180 ? 'S' : wrapped === 270 ? 'W' : pad3(wrapped);
        ctx.fillStyle = wrapped % 90 === 0 ? '#ffc457' : '#dcf5ff';
        ctx.fillText(card, x, y0 + 16);
      }
    }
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

    roundRect(ctx, w * 0.5 - 32, y0 + h - 2, 64, 22, 5);
    ctx.fillStyle = 'rgba(7, 16, 29, 0.88)';
    ctx.fill();
    ctx.strokeStyle = '#4be8ff';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.font = `700 13px ${FONT_MONO}`;
    ctx.fillText(`${pad3(heading)}°`, w * 0.5, y0 + h + 13);

    const wx = windVec ? windVec[0] : 0;
    if (Math.abs(wx) > 1.2) {
      ctx.fillStyle = 'rgba(255, 206, 118, 0.90)';
      ctx.font = `700 10px ${FONT_MONO}`;
      ctx.textAlign = 'left';
      ctx.fillText(`WIND ${wx > 0 ? '→' : '←'}${Math.abs(wx * 1.94).toFixed(0)}KT`, x0 + tapeW + 10, y0 + 22);
    }
    ctx.restore();
  }

  function drawSpeedAndAltitudeTapes(w, h, ac, cameraMode) {
    const isCockpit = cameraMode === 'cockpit';
    const cy = isCockpit ? h * 0.36 : h * 0.45;
    const tapeH = isCockpit ? Math.min(176, h * 0.26) : Math.min(220, h * 0.32);
    const yTop = cy - tapeH * 0.5;
    const tapeW = 72;
    // Edge-docked in Chase View to keep the central 78% of the screen completely open for key-art clarity!
    const leftX = isCockpit ? Math.max(28, w * 0.5 - 265) : 26;
    const rightX = isCockpit ? Math.min(w - 100, w * 0.5 + 193) : w - tapeW - 26;

    // --- Airspeed Tape (Knots) ---
    ctx.save();
    roundRect(ctx, leftX, yTop, tapeW, tapeH, 8);
    ctx.fillStyle = 'rgba(7, 14, 25, 0.46)';
    ctx.fill();
    ctx.strokeStyle = ac.stalling ? 'rgba(255, 84, 72, 0.92)' : 'rgba(92, 216, 255, 0.38)';
    ctx.lineWidth = 1.1;
    ctx.stroke();

    ctx.save();
    roundRect(ctx, leftX + 2, yTop + 2, tapeW - 4, tapeH - 4, 6);
    ctx.clip();
    const kt = ac.airspeedKt;
    const pxPerKt = 2.3;
    const stallKt = ac.flaps > 0.5 ? 36 : 45;
    ctx.fillStyle = 'rgba(255, 68, 56, 0.34)';
    ctx.fillRect(leftX + tapeW - 8, cy + (kt - stallKt) * pxPerKt, 6, tapeH);

    ctx.font = `600 11px ${FONT_MONO}`;
    ctx.textAlign = 'right';
    for (let v = Math.max(0, Math.floor((kt - 55) / 10) * 10); v <= Math.ceil((kt + 55) / 10) * 10; v += 10) {
      const y = cy - (v - kt) * pxPerKt;
      const major = v % 20 === 0;
      ctx.strokeStyle = v <= stallKt ? '#ff695c' : 'rgba(205, 242, 255, 0.72)';
      ctx.lineWidth = major ? 1.4 : 1;
      ctx.beginPath();
      ctx.moveTo(leftX + tapeW - 2, y);
      ctx.lineTo(leftX + tapeW - (major ? 14 : 8), y);
      ctx.stroke();
      if (major) {
        ctx.fillStyle = v <= stallKt ? '#ff9389' : '#dcf4ff';
        ctx.fillText(String(v), leftX + tapeW - 18, y + 4);
      }
    }
    ctx.restore();

    roundRect(ctx, leftX - 4, cy - 16, tapeW + 10, 32, 6);
    ctx.fillStyle = ac.stalling ? '#5c1414' : 'rgba(7, 16, 29, 0.88)';
    ctx.fill();
    ctx.strokeStyle = ac.stalling ? '#ff5c4d' : '#46e8ff';
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'right';
    ctx.font = `700 16px ${FONT_MONO}`;
    ctx.fillText(String(Math.round(kt)).padStart(3, ' '), leftX + tapeW - 16, cy + 5);
    ctx.fillStyle = '#7adfff';
    ctx.font = `700 9px ${FONT_SANS}`;
    ctx.textAlign = 'left';
    ctx.fillText('KT', leftX + tapeW - 13, cy + 4);
    ctx.fillStyle = 'rgba(200, 236, 255, 0.90)';
    ctx.font = `700 10px ${FONT_MONO}`;
    ctx.fillText('IAS', leftX + 4, yTop - 6);
    ctx.fillText(`THR ${Math.round(ac.throttle * 100)}%`, leftX + 2, yTop + tapeH + 15);
    ctx.restore();

    // --- Altitude Tape (Feet MSL + AGL + VSI) ---
    ctx.save();
    roundRect(ctx, rightX, yTop, tapeW, tapeH, 8);
    ctx.fillStyle = 'rgba(7, 14, 25, 0.46)';
    ctx.fill();
    ctx.strokeStyle = ac.pullUp ? 'rgba(255, 84, 72, 0.95)' : 'rgba(92, 216, 255, 0.38)';
    ctx.lineWidth = 1.1;
    ctx.stroke();

    ctx.save();
    roundRect(ctx, rightX + 2, yTop + 2, tapeW - 4, tapeH - 4, 6);
    ctx.clip();
    const altFt = ac.altitudeFt;
    const pxPerFt = 0.21;
    ctx.font = `600 11px ${FONT_MONO}`;
    ctx.textAlign = 'left';
    for (let v = Math.max(0, Math.floor((altFt - 520) / 100) * 100); v <= Math.ceil((altFt + 520) / 100) * 100; v += 100) {
      const y = cy - (v - altFt) * pxPerFt;
      const major = v % 200 === 0;
      ctx.strokeStyle = 'rgba(205, 242, 255, 0.72)';
      ctx.lineWidth = major ? 1.4 : 1;
      ctx.beginPath();
      ctx.moveTo(rightX + 2, y);
      ctx.lineTo(rightX + (major ? 14 : 8), y);
      ctx.stroke();
      if (major) {
        ctx.fillStyle = '#dcf4ff';
        ctx.fillText(String(v), rightX + 18, y + 4);
      }
    }
    ctx.restore();

    roundRect(ctx, rightX - 6, cy - 16, tapeW + 12, 32, 6);
    ctx.fillStyle = ac.pullUp ? '#5c1414' : 'rgba(7, 16, 29, 0.88)';
    ctx.fill();
    ctx.strokeStyle = ac.pullUp ? '#ff5c4d' : '#46e8ff';
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'right';
    ctx.font = `700 15px ${FONT_MONO}`;
    ctx.fillText(String(Math.max(0, Math.round(altFt))), rightX + tapeW - 14, cy + 5);
    ctx.fillStyle = '#7adfff';
    ctx.font = `700 9px ${FONT_SANS}`;
    ctx.textAlign = 'left';
    ctx.fillText('FT', rightX + tapeW - 11, cy + 4);

    ctx.fillStyle = 'rgba(200, 236, 255, 0.90)';
    ctx.font = `700 10px ${FONT_MONO}`;
    ctx.textAlign = 'right';
    ctx.fillText('ALT', rightX + tapeW - 2, yTop - 6);
    const vs = Math.round(ac.verticalSpeedFpm / 10) * 10;
    ctx.fillStyle = vs < -950 ? '#ff8b6e' : '#b2ebff';
    ctx.fillText(`VS ${vs >= 0 ? '+' : ''}${vs}`, rightX + tapeW, yTop + tapeH + 15);
    ctx.fillStyle = ac.aglM < 30 ? '#ffbe44' : 'rgba(195, 230, 248, 0.86)';
    ctx.fillText(`AGL ${Math.round(ac.aglM * 3.28)}FT`, rightX + tapeW, yTop + tapeH + 29);
    ctx.restore();
  }

  function drawCenterPitchLadder(w, h, ac, cameraMode) {
    const cx = w * 0.5;
    const cy = cameraMode === 'cockpit' ? h * 0.36 : h * 0.45;
    ctx.save();
    ctx.beginPath();
    ctx.rect(cx - 132, cy - 92, 264, 184);
    ctx.clip();
    ctx.translate(cx, cy);
    ctx.rotate((-ac.roll * Math.PI) / 180);
    const pxPerDeg = 4.3;
    const pitchOff = ac.pitch * pxPerDeg;

    ctx.strokeStyle = 'rgba(110, 242, 255, 0.44)';
    ctx.fillStyle = 'rgba(165, 246, 255, 0.65)';
    ctx.font = `600 10px ${FONT_MONO}`;
    ctx.lineWidth = 1.25;
    for (let deg = -30; deg <= 30; deg += 10) {
      const y = pitchOff - deg * pxPerDeg;
      if (deg === 0) {
        ctx.beginPath();
        ctx.moveTo(-98, y); ctx.lineTo(-28, y);
        ctx.moveTo(28, y); ctx.lineTo(98, y);
        ctx.stroke();
      } else {
        const hw = 42;
        ctx.setLineDash(deg < 0 ? [5, 4] : []);
        ctx.beginPath();
        ctx.moveTo(-hw, y); ctx.lineTo(-20, y);
        ctx.moveTo(20, y); ctx.lineTo(hw, y);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.textAlign = 'right'; ctx.fillText(String(Math.abs(deg)), -hw - 4, y + 3);
        ctx.textAlign = 'left'; ctx.fillText(String(Math.abs(deg)), hw + 4, y + 3);
      }
    }
    ctx.restore();

    ctx.save();
    ctx.strokeStyle = 'rgba(255, 204, 84, 0.85)';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(cx - 16, cy); ctx.lineTo(cx - 5, cy); ctx.lineTo(cx, cy + 5); ctx.lineTo(cx + 5, cy); ctx.lineTo(cx + 16, cy);
    ctx.stroke();

    const fpvY = clamp(cy + ac.aoaDeg * 2.2, cy - 55, cy + 55);
    ctx.strokeStyle = 'rgba(82, 255, 198, 0.78)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(cx, fpvY, 5, 0, Math.PI * 2);
    ctx.moveTo(cx - 12, fpvY); ctx.lineTo(cx - 5, fpvY);
    ctx.moveTo(cx + 5, fpvY); ctx.lineTo(cx + 12, fpvY);
    ctx.moveTo(cx, fpvY - 5); ctx.lineTo(cx, fpvY - 11);
    ctx.stroke();
    ctx.restore();
  }

  function drawTargetIndicator(w, h, viewProj, ac, obj) {
    const p = projectPoint(obj.pos, viewProj, w, h);
    const distM = Math.round(dist3(ac.pos, obj.pos));
    const color = obj.isFuel ? '#3ef29e' : obj.isRunway ? '#4ce8ff' : '#ffbe44';

    ctx.save();
    if (!p.behind && p.x > 36 && p.x < w - 36 && p.y > 48 && p.y < h - 80) {
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(p.x, p.y - 13); ctx.lineTo(p.x + 13, p.y);
      ctx.lineTo(p.x, p.y + 13); ctx.lineTo(p.x - 13, p.y);
      ctx.closePath();
      ctx.stroke();

      ctx.font = `700 11px ${FONT_MONO}`;
      ctx.textAlign = 'center';
      const tag = `${obj.kind} · ${distM}M`;
      const tw = ctx.measureText(tag).width + 12;
      roundRect(ctx, p.x - tw * 0.5, p.y - 33, tw, 17, 4);
      ctx.fillStyle = 'rgba(7, 14, 25, 0.68)';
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
      ctx.beginPath();
      ctx.moveTo(12, 0); ctx.lineTo(-8, -7); ctx.lineTo(-4, 0); ctx.lineTo(-8, 7);
      ctx.closePath();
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
    roundRect(ctx, 18, 14, 242, 62, 10);
    ctx.fillStyle = 'rgba(7, 14, 25, 0.58)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(92, 216, 255, 0.34)';
    ctx.lineWidth = 1.1;
    ctx.stroke();

    ctx.fillStyle = '#ffbe44';
    ctx.font = `700 10px ${FONT_MONO}`;
    ctx.fillText(`${mission.code} · ${describeLighting(weather)}`, 30, 31);
    ctx.fillStyle = '#f4faff';
    ctx.font = `700 14px ${FONT_SANS}`;
    ctx.fillText(mission.name, 30, 48);
    const objText = mission.phase === 'approach'
      ? 'FINAL: LAND ON RWY 36'
      : `GATES ${mission.ringsCleared}/${mission.totalRings} · STREAK ×${Math.max(1, mission.streak)}`;
    ctx.fillStyle = mission.phase === 'approach' ? '#46f0ff' : '#a4dff8';
    ctx.font = `600 11px ${FONT_MONO}`;
    ctx.fillText(objText, 30, 65);

    const rx = w - 230;
    roundRect(ctx, rx, 14, 212, 62, 10);
    ctx.fillStyle = 'rgba(7, 14, 25, 0.58)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(92, 216, 255, 0.34)';
    ctx.lineWidth = 1.1;
    ctx.stroke();

    ctx.textAlign = 'left';
    ctx.fillStyle = '#8ec7e6';
    ctx.font = `600 10px ${FONT_MONO}`;
    ctx.fillText('SCORE', rx + 14, 31);
    ctx.fillStyle = '#ffffff';
    ctx.font = `700 18px ${FONT_MONO}`;
    ctx.fillText(mission.score.toLocaleString('en-US'), rx + 14, 52);

    const rem = Math.max(0, mission.timeLimitSec - mission.elapsed);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#8ec7e6';
    ctx.font = `600 10px ${FONT_MONO}`;
    ctx.fillText('TIME', rx + 198, 31);
    ctx.fillStyle = rem < 30 ? '#ff6c5c' : '#ffcf6b';
    ctx.font = `700 17px ${FONT_MONO}`;
    ctx.fillText(formatClock(rem), rx + 198, 52);

    ctx.fillStyle = 'rgba(182, 226, 246, 0.78)';
    ctx.font = `600 9.5px ${FONT_MONO}`;
    const fpsTxt = perf ? `${perf.fps}FPS ${perf.mode.toUpperCase()}` : '';
    ctx.fillText(`G ${ac.gForce.toFixed(1)} · ${fpsTxt}`, rx + 198, 68);
    ctx.restore();
  }

  function drawTacticalRadar(rx, ry, size, ac, mission) {
    ctx.save();
    roundRect(ctx, rx, ry, size, size, 12);
    ctx.fillStyle = 'rgba(7, 14, 25, 0.74)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(92, 216, 255, 0.42)';
    ctx.lineWidth = 1.3;
    ctx.stroke();

    ctx.save();
    roundRect(ctx, rx + 4, ry + 4, size - 8, size - 8, 9);
    ctx.clip();
    ctx.drawImage(radar.canvas, rx + 4, ry + 4, size - 8, size - 8);

    const toRadar = (wx, wz) => [
      rx + 4 + ((wx / radar.span) + 0.5) * (size - 8),
      ry + 4 + (((wz - radar.zOffset) / radar.span) + 0.5) * (size - 8),
    ];

    const [rsx, rsy] = toRadar(RUNWAY.centerX, RUNWAY.southZ);
    const [rnx, rny] = toRadar(RUNWAY.centerX, RUNWAY.northZ);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(rsx, rsy); ctx.lineTo(rnx, rny);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(255, 198, 86, 0.46)';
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
      ctx.fillStyle = ring.type === 'fuel' ? '#3ef29e' : active ? '#42f0ff' : '#ffb948';
      ctx.beginPath();
      ctx.arc(px, py, active ? 4.3 : 2.7, 0, Math.PI * 2);
      ctx.fill();
      if (active) { ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 1.3; ctx.stroke(); }
    }

    const [ax, ay] = toRadar(ac.pos[0], ac.pos[2]);
    ctx.save();
    ctx.translate(ax, ay);
    ctx.rotate((ac.heading * Math.PI) / 180);
    ctx.fillStyle = 'rgba(72, 236, 255, 0.22)';
    ctx.beginPath();
    ctx.moveTo(0, 0); ctx.lineTo(-10, -24); ctx.lineTo(10, -24); ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#ff5738';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(0, -7); ctx.lineTo(5.5, 5); ctx.lineTo(0, 2.5); ctx.lineTo(-5.5, 5); ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
    ctx.restore();

    ctx.fillStyle = 'rgba(215, 246, 255, 0.88)';
    ctx.font = `700 9px ${FONT_MONO}`;
    ctx.fillText('NAV RADAR · RWY 36', rx + 10, ry + 16);
    ctx.restore();
  }

  function drawChaseInstrumentCluster(w, h, ac, mission) {
    const panelW = 296;
    const panelH = 114;
    const px = 18;
    const py = h - panelH - 16;

    ctx.save();
    roundRect(ctx, px, py, panelW, panelH, 12);
    ctx.fillStyle = 'rgba(7, 14, 25, 0.68)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(92, 216, 255, 0.40)';
    ctx.lineWidth = 1.3;
    ctx.stroke();

    drawGyroBall(ctx, px + 52, py + 57, 41, ac.pitch, ac.roll);
    drawAnalogDial(ctx, px + 141, py + 55, 36, 'THR / RPM', `${Math.round(ac.throttle * 100)}%`, ac.throttle, {
      color: ac.throttle > 0.85 ? '#ff9f38' : '#3ee8ff', ticks: 8,
    });

    const bx = px + 188;
    const bw = 96;
    ctx.font = `700 10px ${FONT_MONO}`;
    ctx.fillStyle = ac.lowFuel ? '#ff6454' : '#a4dcf6';
    ctx.fillText(`FUEL ${Math.round(ac.fuel)}%`, bx, py + 23);
    roundRect(ctx, bx, py + 28, bw, 10, 4);
    ctx.fillStyle = 'rgba(255,255,255,0.10)';
    ctx.fill();
    roundRect(ctx, bx, py + 28, bw * clamp(ac.fuel / 100, 0, 1), 10, 4);
    ctx.fillStyle = ac.lowFuel ? '#ff5544' : ac.fuel < 40 ? '#ffbe44' : '#3bf09c';
    ctx.fill();

    ctx.fillStyle = ac.hull < 45 ? '#ff6454' : '#a4dcf6';
    ctx.fillText(`HULL ${Math.round(ac.hull)}%`, bx, py + 55);
    roundRect(ctx, bx, py + 60, bw, 10, 4);
    ctx.fillStyle = 'rgba(255,255,255,0.10)';
    ctx.fill();
    roundRect(ctx, bx, py + 60, bw * clamp(ac.hull / 100, 0, 1), 10, 4);
    ctx.fillStyle = ac.hull < 35 ? '#ff4e42' : ac.hull < 68 ? '#ffbe44' : '#42dcff';
    ctx.fill();

    const lamps = [
      { label: 'GEAR', on: ac.gear > 0.5, col: '#3ef29e' },
      { label: 'FLAP', on: ac.flaps > 0.5, col: '#ffbe44' },
      { label: 'BRK', on: ac.brakes > 0.5, col: '#ff6d52' },
    ];
    lamps.forEach((lm, idx) => {
      const lx = bx + idx * 33;
      const ly = py + 81;
      roundRect(ctx, lx, ly, 29, 21, 4);
      ctx.fillStyle = lm.on ? lm.col : 'rgba(255,255,255,0.08)';
      ctx.fill();
      ctx.fillStyle = lm.on ? '#07131e' : 'rgba(170, 200, 220, 0.55)';
      ctx.font = `700 9px ${FONT_MONO}`;
      ctx.textAlign = 'center';
      ctx.fillText(lm.label, lx + 14.5, ly + 13.5);
    });
    ctx.restore();

    drawTacticalRadar(w - 166, h - 166, 148, ac, mission);
  }

  function drawCockpitFrameAndPanel(w, h, ac, mission, obj, weather) {
    const dashTop = Math.round(h * 0.65);
    ctx.save();

    // Subtle acrylic canopy sunset/twilight specular sheen
    const sheen = ctx.createLinearGradient(0, 0, w * 0.65, dashTop);
    const warmA = weather.nightFactor < 0.5 ? 0.09 : 0.04;
    sheen.addColorStop(0, `rgba(255, 205, 145, ${warmA})`);
    sheen.addColorStop(0.35, 'rgba(255, 220, 180, 0.015)');
    sheen.addColorStop(1, 'rgba(105, 195, 255, 0.05)');
    ctx.fillStyle = sheen;
    ctx.fillRect(0, 0, w, dashTop + 20);

    // Wide structural canopy bow pillars
    ctx.strokeStyle = '#131a24';
    ctx.lineWidth = Math.max(18, w * 0.016);
    ctx.beginPath();
    ctx.moveTo(w * 0.04, dashTop + 18); ctx.lineTo(w * 0.11, 0);
    ctx.moveTo(w * 0.96, dashTop + 18); ctx.lineTo(w * 0.89, 0);
    ctx.moveTo(0, 5); ctx.lineTo(w, 5);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(255, 186, 122, 0.28)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(w * 0.05, dashTop + 10); ctx.lineTo(w * 0.12, 0);
    ctx.moveTo(w * 0.95, dashTop + 10); ctx.lineTo(w * 0.88, 0);
    ctx.stroke();

    // Sculpted Glare Shield & Brushed-Metal Console
    const panelGrad = ctx.createLinearGradient(0, dashTop - 16, 0, h);
    panelGrad.addColorStop(0, '#273242');
    panelGrad.addColorStop(0.14, '#141c28');
    panelGrad.addColorStop(1, '#080d15');
    ctx.fillStyle = panelGrad;
    ctx.beginPath();
    ctx.moveTo(0, dashTop + 34);
    ctx.quadraticCurveTo(w * 0.18, dashTop - 18, w * 0.5, dashTop - 20);
    ctx.quadraticCurveTo(w * 0.82, dashTop - 18, w, dashTop + 34);
    ctx.lineTo(w, h); ctx.lineTo(0, h);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = 'rgba(255, 178, 112, 0.44)';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(0, dashTop + 34);
    ctx.quadraticCurveTo(w * 0.18, dashTop - 18, w * 0.5, dashTop - 20);
    ctx.quadraticCurveTo(w * 0.82, dashTop - 18, w, dashTop + 34);
    ctx.stroke();

    // Mounted wet standby magnetic compass housing perched on center glare shield!
    roundRect(ctx, w * 0.5 - 38, dashTop - 44, 76, 28, 7);
    ctx.fillStyle = '#0e1622';
    ctx.fill();
    ctx.strokeStyle = 'rgba(130, 210, 255, 0.45)';
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.fillStyle = '#ffbe44';
    ctx.textAlign = 'center';
    ctx.font = `700 11px ${FONT_MONO}`;
    ctx.fillText(`MAG ${pad3(ac.heading)}°`, w * 0.5, dashTop - 26);

    // Console fasteners
    ctx.fillStyle = 'rgba(140, 185, 220, 0.28)';
    for (let i = 1; i <= 11; i++) {
      ctx.beginPath();
      ctx.arc((w / 12) * i, dashTop + 26, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // Illuminated Annunciator Warning Strip
    const stripW = 420;
    const stripX = (w - stripW) * 0.5;
    const stripY = dashTop - 10;
    roundRect(ctx, stripX, stripY, stripW, 24, 6);
    ctx.fillStyle = '#070d15';
    ctx.fill();
    ctx.strokeStyle = 'rgba(110, 210, 255, 0.36)';
    ctx.lineWidth = 1;
    ctx.stroke();

    const ann = [
      { txt: 'GEAR DN', on: ac.gear > 0.6, col: '#3ef29e' },
      { txt: 'FLAPS', on: ac.flaps > 0.5, col: '#ffbe44' },
      { txt: 'STALL', on: ac.stalling, col: '#ff483b' },
      { txt: 'LOW FUEL', on: ac.lowFuel, col: '#ff942e' },
      { txt: 'NAV LTS', on: weather.landingLightOn, col: '#ffcf6b' },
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

    // Center Glass PFD + 4 Lit Precision Analog Dials
    const cy = dashTop + (h - dashTop) * 0.54;
    const pfdR = Math.min(72, (h - dashTop) * 0.34);
    const dialR = Math.min(54, (h - dashTop) * 0.27);

    roundRect(ctx, w * 0.5 - pfdR - 26, cy - pfdR - 18, (pfdR + 26) * 2, (pfdR + 18) * 2, 12);
    ctx.fillStyle = '#07101b';
    ctx.fill();
    ctx.strokeStyle = 'rgba(84, 218, 255, 0.54)';
    ctx.lineWidth = 1.6;
    ctx.stroke();
    drawGyroBall(ctx, w * 0.5, cy, pfdR, ac.pitch, ac.roll);

    drawAnalogDial(ctx, w * 0.5 - pfdR - dialR - 52, cy - 2, dialR, 'AIRSPEED', `${Math.round(ac.airspeedKt)} KT`, ac.airspeedKt / 200, {
      color: '#3ee8ff', alert: ac.stalling,
    });
    drawAnalogDial(ctx, w * 0.5 - pfdR - dialR * 3 - 74, cy + 12, dialR * 0.88, 'RPM / THR', `${Math.round(ac.rpm)}`, ac.throttle, {
      color: ac.throttle > 0.85 ? '#ff9d36' : '#58f0b8',
    });
    drawAnalogDial(ctx, w * 0.5 + pfdR + dialR + 52, cy - 2, dialR, 'ALTITUDE', `${Math.round(ac.altitudeFt)} FT`, (ac.altitudeFt % 2000) / 2000, {
      color: '#ffbe44', alert: ac.pullUp,
    });
    drawAnalogDial(ctx, w * 0.5 + pfdR + dialR * 3 + 74, cy + 12, dialR * 0.88, 'FUEL TANK', `${Math.round(ac.fuel)}%`, ac.fuel / 100, {
      color: '#3ef29e', alert: ac.lowFuel,
    });

    // Live control stick grip indicator
    const sx = w * 0.5 + ac.controlSurfaces.aileron * 24;
    const sy = h - 22 - ac.controlSurfaces.elevator * 10;
    ctx.strokeStyle = 'rgba(130, 215, 255, 0.35)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(w * 0.5, h); ctx.lineTo(sx, sy);
    ctx.stroke();
    ctx.fillStyle = '#253142';
    ctx.strokeStyle = '#ffbe44';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(sx, sy, 8, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    drawTacticalRadar(w - 152, h - 152, 136, ac, mission);
    ctx.restore();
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
    ctx.fillStyle = 'rgba(7, 14, 25, 0.72)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(72, 236, 255, 0.55)';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    ctx.fillStyle = '#48f0ff';
    ctx.font = `700 10px ${FONT_MONO}`;
    ctx.fillText('RWY 36 APPROACH · PAPI', bx + 12, by + 16);
    const whiteCount = papi.filter(Boolean).length;
    ctx.fillStyle = whiteCount === 2 ? '#3ef29e' : '#ffbe44';
    ctx.fillText(whiteCount === 2 ? 'ON GLIDESLOPE' : whiteCount > 2 ? 'HIGH · REDUCE THR' : 'LOW · ADD POWER', bx + 12, by + 34);

    papi.forEach((isWhite, i) => {
      ctx.fillStyle = isWhite ? '#fff8df' : '#ff3c2e';
      ctx.shadowColor = isWhite ? '#fff0b8' : '#ff3c2e';
      ctx.shadowBlur = 10;
      ctx.beginPath();
      ctx.arc(bx + 172 + i * 18, by + 23, 5.5, 0, Math.PI * 2);
      ctx.fill();
    });
    ctx.shadowBlur = 0;
    ctx.restore();
  }

  function drawWarningsAndBanners(w, h, ac, mission) {
    let warn = null;
    if (ac.pullUp) warn = { txt: 'PULL UP · TERRAIN AHEAD', col: '#ff4438' };
    else if (ac.stalling) warn = { txt: 'STALL WARNING · LOWER NOSE & ADD THROTTLE', col: '#ff5244' };
    else if (mission.phase === 'approach' && ac.aglM < 90 && ac.gear < 0.5) warn = { txt: 'DEPLOY LANDING GEAR [G]', col: '#ffbe44' };
    else if (ac.lowFuel) warn = { txt: `LOW FUEL (${Math.round(ac.fuel)}%) · LEAN THROTTLE`, col: '#ff9c38' };

    if (warn) {
      ctx.save();
      ctx.font = `700 12px ${FONT_MONO}`;
      const tw = ctx.measureText(warn.txt).width + 28;
      roundRect(ctx, (w - tw) * 0.5, 134, tw, 28, 6);
      ctx.fillStyle = 'rgba(26, 8, 8, 0.80)';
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
      roundRect(ctx, bx, by, bw, 50, 10);
      ctx.fillStyle = 'rgba(7, 14, 25, 0.72)';
      ctx.fill();
      ctx.strokeStyle = mission.bannerColor;
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.textAlign = 'center';
      ctx.fillStyle = mission.bannerColor;
      ctx.font = `700 13.5px ${FONT_MONO}`;
      ctx.fillText(mission.bannerText, w * 0.5, by + 21);
      if (mission.bannerSub) {
        ctx.fillStyle = '#e5f5ff';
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
    ctx.fillStyle = 'rgba(7, 14, 25, 0.52)';
    ctx.fill();
    ctx.fillStyle = 'rgba(195, 232, 250, 0.82)';
    ctx.textAlign = 'center';
    ctx.fillText(txt, w * 0.5, h - 14);
    ctx.restore();
  }

  function render(ac, mission, weather, perf, viewProj, cameraMode, uiMode, mouseYokeActive) {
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
      drawCockpitFrameAndPanel(cssW, cssH, ac, mission, obj, weather);
    }
    if (uiMode !== 'debrief') {
      drawTargetIndicator(cssW, cssH, viewProj, ac, obj);
      drawCenterPitchLadder(cssW, cssH, ac, cameraMode);
      drawSpeedAndAltitudeTapes(cssW, cssH, ac, cameraMode);
      drawApproachGlideslope(cssW, cssH, ac, mission);
    }
    drawHeadingTape(cssW, ac.heading, targetBearing, weather.windVec);
    drawMissionHeader(cssW, mission, ac, weather, perf);

    if (cameraMode !== 'cockpit') {
      drawChaseInstrumentCluster(cssW, cssH, ac, mission);
      if (uiMode === 'playing') drawControlHintBar(cssW, cssH, mouseYokeActive);
    }

    drawWarningsAndBanners(cssW, cssH, ac, mission);
    ctx.restore();
  }

  return { render };
}
