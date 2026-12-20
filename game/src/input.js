// Keyboard and mouse flight controls: WASD/Arrows, Shift/Ctrl or Wheel throttle,
// optional Mouse Yoke [V], Camera [C/1/2], Lighting [N], Graphics Quality [O].

import { clamp } from './math.js';

export function createFlightInput(targetEl, callbacks = {}) {
  const keys = new Set();
  let mouseYokeEnabled = false;
  let pointerDragging = false;
  let mousePitch = 0;
  let mouseRoll = 0;
  let wheelThrottle = 0;
  let pendingToggleFlaps = false;
  let pendingToggleGear = false;

  function onKeyDown(e) {
    const code = e.code;
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(code)) {
      e.preventDefault();
    }
    if (!e.repeat) {
      if (code === 'KeyF') pendingToggleFlaps = true;
      if (code === 'KeyG') pendingToggleGear = true;
      if (code === 'KeyC') callbacks.onToggleCamera?.();
      if (code === 'Digit1') callbacks.onSetCamera?.('chase');
      if (code === 'Digit2') callbacks.onSetCamera?.('cockpit');
      if (code === 'KeyN') callbacks.onCycleLighting?.();
      if (code === 'KeyO') callbacks.onCycleQuality?.();
      if (code === 'KeyJ') callbacks.onFuelDecision?.('divert');
      if (code === 'KeyK') callbacks.onFuelDecision?.('push');
      if (code === 'KeyP' || code === 'Escape') callbacks.onTogglePause?.();
      if (code === 'KeyR') callbacks.onRestart?.();
      if (code === 'KeyM') callbacks.onToggleMute?.();
      if (code === 'KeyV') mouseYokeEnabled = !mouseYokeEnabled;
    }
    keys.add(code);
    callbacks.onUserInteract?.();
  }

  function onKeyUp(e) {
    keys.delete(e.code);
  }

  function updateMouseAxis(clientX, clientY) {
    const rect = targetEl.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const nx = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ny = ((clientY - rect.top) / rect.height) * 2 - 1;
    const dz = 0.08;
    const applyDz = (v) => (Math.abs(v) < dz ? 0 : Math.sign(v) * ((Math.abs(v) - dz) / (1 - dz)));
    mouseRoll = clamp(applyDz(nx) * 1.15, -1, 1);
    mousePitch = clamp(applyDz(ny) * 1.15, -1, 1);
  }

  function onMouseDown(e) {
    if (e.button === 0) {
      pointerDragging = true;
      updateMouseAxis(e.clientX, e.clientY);
      callbacks.onUserInteract?.();
    }
  }

  function onMouseMove(e) {
    if (mouseYokeEnabled || pointerDragging) updateMouseAxis(e.clientX, e.clientY);
  }

  function onMouseUp() {
    pointerDragging = false;
    if (!mouseYokeEnabled) {
      mousePitch = 0;
      mouseRoll = 0;
    }
  }

  function onWheel(e) {
    e.preventDefault();
    wheelThrottle += e.deltaY < 0 ? 0.16 : -0.16;
    callbacks.onUserInteract?.();
  }

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  targetEl.addEventListener('mousedown', onMouseDown);
  window.addEventListener('mousemove', onMouseMove);
  window.addEventListener('mouseup', onMouseUp);
  targetEl.addEventListener('wheel', onWheel, { passive: false });

  function sample() {
    let pitch = 0;
    let roll = 0;
    let yaw = 0;
    let throttleDelta = 0;

    if (keys.has('KeyS') || keys.has('ArrowDown')) pitch += 1;
    if (keys.has('KeyW') || keys.has('ArrowUp')) pitch -= 1;
    if (keys.has('KeyD') || keys.has('ArrowRight')) roll += 1;
    if (keys.has('KeyA') || keys.has('ArrowLeft')) roll -= 1;
    if (keys.has('KeyE')) yaw += 1;
    if (keys.has('KeyQ')) yaw -= 1;
    if (keys.has('ShiftLeft') || keys.has('ShiftRight') || keys.has('Equal')) throttleDelta += 1;
    if (keys.has('ControlLeft') || keys.has('ControlRight') || keys.has('Minus')) throttleDelta -= 1;

    if (Math.abs(wheelThrottle) > 0.001) {
      throttleDelta += wheelThrottle * 8;
      wheelThrottle = 0;
    }
    if (mouseYokeEnabled || pointerDragging) {
      if (pitch === 0) pitch = mousePitch;
      if (roll === 0) roll = mouseRoll;
    }

    const toggleFlaps = pendingToggleFlaps;
    const toggleGear = pendingToggleGear;
    pendingToggleFlaps = false;
    pendingToggleGear = false;

    return {
      pitch: clamp(pitch, -1, 1),
      roll: clamp(roll, -1, 1),
      yaw: clamp(yaw, -1, 1),
      throttleDelta,
      toggleFlaps,
      toggleGear,
      brakes: keys.has('KeyB') || keys.has('Space'),
      mouseYokeEnabled: mouseYokeEnabled || pointerDragging,
    };
  }

  return { sample, isMouseYokeEnabled: () => mouseYokeEnabled };
}
