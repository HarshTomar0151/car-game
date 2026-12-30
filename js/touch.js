// On-screen controls for phones and tablets: a steering strip on the left, buttons on the right. Everything is pointer events, so several fingers work together.
import { clamp } from './util.js';

export const T = { steer: 0, brake: false, nitro: false, gas: false, rw: false };
const down = new Map();   // pointerId -> release()

/** `tap(name)` is called for fire / back / switch / cam / pause. */
export function initTouch(tap) {
  const root = document.getElementById('touch'); if (!root) return { reset() {} };
  const pad = document.getElementById('tpad'), knob = document.getElementById('tknob');
  const reset = () => { for (const f of down.values()) f(); down.clear(); T.steer = 0; T.brake = T.nitro = T.gas = T.rw = false; knob.style.setProperty('--kx', '0'); root.querySelectorAll('.dn').forEach((e) => e.classList.remove('dn')); };
  const grab = (el, e, release) => { try { el.setPointerCapture(e.pointerId); } catch (x) { /* not capturable */ } down.set(e.pointerId, release); e.preventDefault(); };
  const drop = (e) => { const f = down.get(e.pointerId); if (f) { down.delete(e.pointerId); f(); } };

  /* The steering strip: touch left of the middle to turn left, right of it to turn right. The further out, the harder you turn. */
  const steer = (e) => { const r = pad.getBoundingClientRect(), x = clamp(((e.clientX - r.left) / r.width) * 2 - 1, -1, 1), a = Math.max(0, Math.abs(x) - 0.1) / 0.75; T.steer = -Math.sign(x) * clamp(a, 0, 1); knob.style.setProperty('--kx', String(x)); };
  pad.addEventListener('pointerdown', (e) => { if ([...down.values()].some((f) => f.pad)) return; const f = () => { T.steer = 0; knob.style.setProperty('--kx', '0'); pad.classList.remove('dn'); }; f.pad = true; grab(pad, e, f); pad.classList.add('dn'); steer(e); });
  pad.addEventListener('pointermove', (e) => { const f = down.get(e.pointerId); if (f && f.pad) steer(e); });

  for (const b of root.querySelectorAll('button[data-hold]')) {
    const k = b.dataset.hold; b.addEventListener('pointerdown', (e) => { T[k] = true; b.classList.add('dn'); grab(b, e, () => { T[k] = false; b.classList.remove('dn'); }); });
  }
  for (const b of root.querySelectorAll('button[data-tap]')) {
    b.addEventListener('pointerdown', (e) => { b.classList.add('dn'); grab(b, e, () => b.classList.remove('dn')); tap(b.dataset.tap); });
  }
  for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) root.addEventListener(t, drop);
  root.addEventListener('contextmenu', (e) => e.preventDefault());
  return { reset };
}
