// Controls for the shootout. Both sets are always live, so a laptop with a touchscreen works either way.
//   Touch:   left thumb = walk (a stick appears where you press), right thumb = aim, buttons = fire / duck
//   Desktop: W A S D walk, mouse aims (click once to capture it), click fires, Shift or C ducks.
//            If the browser will not capture the mouse, drag to aim and click or press Space to fire.
import { settings } from '../platform.js';

export function createInput(stage, { coarse, fireBtn, duckBtn, stick, knob, onTouch = () => {} }) {
  const input = {
    moveX: 0, moveZ: 0,       // -1..1, strafe and forward
    lookX: 0, lookY: 0,       // radians accumulated since last read
    fired: false,             // edge: set on press, cleared by the reader
    duck: false,
    locked: false,            // mouse captured
    needClick: !coarse,       // mouse users: waiting for the first click
    takeLook() { const v = [input.lookX, input.lookY]; input.lookX = input.lookY = 0; return v; },
    takeFire() { const f = input.fired; input.fired = false; return f; },
    destroy,
  };
  const offs = [];
  const on = (target, type, fn, opts) => { target.addEventListener(type, fn, opts); offs.push(() => target.removeEventListener(type, fn, opts)); };
  const sens = () => settings.sensitivity || 1;
  const onControl = (e) => !!(e.target && e.target.closest && e.target.closest('button'));

  // ---- Keyboard ----
  const keys = new Set();
  let duckToggle = false, stickX = 0, stickZ = 0;
  const sync = () => {
    const kx = (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) - (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0);
    const kz = (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) - (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0);
    input.moveX = kx || stickX; input.moveZ = kz || stickZ;
    input.duck = duckToggle || keys.has('ShiftLeft') || keys.has('ShiftRight') || keys.has('ControlLeft');
  };
  on(window, 'keydown', (e) => {
    if (e.repeat) return;
    if (e.code === 'Space' || e.code === 'Enter' || e.code === 'KeyF') { input.fired = true; e.preventDefault(); }
    if (e.code === 'KeyC') duckToggle = !duckToggle;
    keys.add(e.code); sync();
    if (e.code.startsWith('Arrow')) e.preventDefault();
  });
  on(window, 'keyup', (e) => { keys.delete(e.code); sync(); });
  on(window, 'blur', () => { keys.clear(); sync(); });

  // ---- Mouse ----
  let dragging = false, dragMoved = 0, canLock = !!stage.requestPointerLock;
  const noLock = () => { canLock = false; input.needClick = false; };
  on(document, 'pointerlockchange', () => { input.locked = document.pointerLockElement === stage; if (input.locked) input.needClick = false; });
  on(document, 'pointerlockerror', noLock);
  on(stage, 'mousedown', (e) => {
    if (e.button !== 0 || onControl(e)) return;
    if (input.locked) { input.fired = true; return; }
    if (canLock) {
      try { const p = stage.requestPointerLock(); if (p && p.catch) p.catch(noLock); } catch { noLock(); }
      dragging = true; dragMoved = 99;   // this click only captures the mouse; it never fires
      return;
    }
    dragging = true; dragMoved = 0;
  });
  on(window, 'mousemove', (e) => {
    if (input.locked) { input.lookX -= e.movementX * 0.0021 * sens(); input.lookY -= e.movementY * 0.0021 * sens(); }
    else if (dragging) { dragMoved += Math.abs(e.movementX) + Math.abs(e.movementY); input.lookX -= e.movementX * 0.0042 * sens(); input.lookY -= e.movementY * 0.0042 * sens(); }
  });
  on(window, 'mouseup', () => { if (dragging && dragMoved < 5 && !input.locked) input.fired = true; dragging = false; });
  on(stage, 'contextmenu', (e) => e.preventDefault());

  // ---- Touch ----
  let moveId = null, lookId = null, origin = null, last = null, sawTouch = false;
  const R = 46;
  const setStick = (show, ox = 0, oy = 0, kx = 0, ky = 0) => {
    stick.style.opacity = show ? '1' : '0';
    if (show) { stick.style.transform = `translate(${ox - 56}px, ${oy - 56}px)`; knob.style.transform = `translate(${kx}px, ${ky}px)`; }
  };
  const touched = () => { if (!sawTouch) { sawTouch = true; input.needClick = false; onTouch(); } };
  on(stage, 'pointerdown', (e) => {
    if (e.pointerType === 'mouse' || onControl(e)) return;
    touched();
    const r = stage.getBoundingClientRect();
    const leftHalf = e.clientX - r.left < r.width * 0.45;
    if (leftHalf && moveId === null) { moveId = e.pointerId; origin = [e.clientX, e.clientY]; setStick(true, e.clientX - r.left, e.clientY - r.top); }
    else if (lookId === null) { lookId = e.pointerId; last = [e.clientX, e.clientY]; }
    e.preventDefault();
  });
  on(window, 'pointermove', (e) => {
    if (e.pointerId === moveId) {
      let dx = e.clientX - origin[0], dy = e.clientY - origin[1];
      const len = Math.hypot(dx, dy);
      if (len > R) { dx *= R / len; dy *= R / len; }
      const dead = len < 7;
      stickX = dead ? 0 : dx / R; stickZ = dead ? 0 : -dy / R; sync();
      const r = stage.getBoundingClientRect();
      setStick(true, origin[0] - r.left, origin[1] - r.top, dx, dy);
    } else if (e.pointerId === lookId) {
      input.lookX -= (e.clientX - last[0]) * 0.0056 * sens(); input.lookY -= (e.clientY - last[1]) * 0.0048 * sens();
      last = [e.clientX, e.clientY];
    }
  });
  const end = (e) => {
    if (e.pointerId === moveId) { moveId = null; stickX = stickZ = 0; sync(); setStick(false); }
    if (e.pointerId === lookId) lookId = null;
  };
  on(window, 'pointerup', end); on(window, 'pointercancel', end);
  // The fire button shoots on press, and the same thumb can keep aiming while it is held.
  on(fireBtn, 'pointerdown', (e) => { touched(); input.fired = true; if (lookId === null && e.pointerType !== 'mouse') { lookId = e.pointerId; last = [e.clientX, e.clientY]; } e.preventDefault(); e.stopPropagation(); });
  on(duckBtn, 'pointerdown', (e) => { touched(); duckToggle = !duckToggle; sync(); duckBtn.classList.toggle('on', duckToggle); e.preventDefault(); e.stopPropagation(); });

  function destroy() {
    for (const off of offs) off();
    if (document.pointerLockElement === stage && document.exitPointerLock) document.exitPointerLock();
  }
  return input;
}
