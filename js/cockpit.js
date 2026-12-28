// The driver's view: cabin, steering wheel with gloved hands, live dash display, rear-view mirror glass and windscreen.
// Cabin meshes come from the same CC-BY "Car Concept" model as the cars; the hands, roll cage, mirror and display housing are original.
import { THREE, clamp, damp, lerp, wrapAngle, makeCanvas, canvasTexture } from './util.js';
import { A } from './assets.js';
import { G, cockpitMaterial, screenMaterial, windscreenMaterial } from './materials.js';

const V = (a) => new THREE.Vector3(a[0], a[1], a[2]);
const GEARS = [0, 55, 105, 155, 205, 255, 330];
const _m = new THREE.Matrix4(), _inv = new THREE.Matrix4(), _p = new THREE.Vector3(), _q = new THREE.Vector3(), _d = new THREE.Vector3(), _up = new THREE.Vector3(), _w = new THREE.Vector3(), Y = new THREE.Vector3(0, 1, 0);

export class Cockpit {
  constructor(model, cfg, paint) {
    // trim, stitching and glove cuffs take the car's livelier colour
    const vivid = (h) => { const r = (h >> 16) / 255, g = ((h >> 8) & 255) / 255, b = (h & 255) / 255, a = Math.max(r, g, b); return a * 0.4 + (a - Math.min(r, g, b)); }, accent = vivid(paint) > vivid(cfg.accent) ? paint : cfg.accent;
    const I = (this.info = A.cockpit[cfg.id]), E = (this.eye = V(I.eye)); this.chassis = model.chassis; this.model = model;
    const root = (this.root = new THREE.Group()); root.visible = false; model.chassis.add(root);
    const mat = (this.mat = cockpitMaterial(accent, E, V(I.screen.c))); this.u = mat.userData.u;
    const mesh = (g, parent) => { const m = new THREE.Mesh(A.mesh[g], mat); m.receiveShadow = true; m.frustumCulled = false; m.renderOrder = -2; parent.add(m); return m; };
    mesh(cfg.id + '_ck', root);
    // steering wheel: local x = driver's right, y = towards the driver, z = down
    const right = new THREE.Vector3(-1, 0, 0), axis = V(I.axis).setX(0).normalize(), down = right.clone().cross(axis); this.base = new THREE.Group(); this.base.quaternion.setFromRotationMatrix(_m.makeBasis(right, axis, down)); this.base.position.copy(V(I.hub)); this.base.scale.setScalar(1.16); root.add(this.base);
    this.spin = new THREE.Group(); this.base.add(this.spin); mesh('steer', this.spin); mesh('hand', this.spin); mesh('hand', this.spin).scale.x = -1;
    this.arms = [1, -1].map((s) => ({ mesh: mesh('arm', root), wrist: new THREE.Vector3(s * (I.rim + 0.0625), 0.057, 0.106), elbow: new THREE.Vector3(E.x - s * 0.33, E.y - 0.47, E.z + 0.12) }));
    // dash display
    const [cv, c] = makeCanvas(768, 251); this.cv = cv; this.ctx = c; this.tex = canvasTexture(cv, { repeat: false }); this.tex.encoding = THREE.sRGBEncoding; this.tex.generateMipmaps = false; this.tex.minFilter = THREE.LinearFilter;
    const S = I.screen, face = (w, h, m, pos, n, up) => { const g = new THREE.Mesh(new THREE.PlaneGeometry(w, h), m), x = up.clone().cross(n); g.quaternion.setFromRotationMatrix(_m.makeBasis(x, up, n)); g.position.copy(pos); g.frustumCulled = false; g.renderOrder = -1; root.add(g); return g; };
    this.scr = screenMaterial(this.tex); face(S.w, S.h, this.scr, V(S.c).addScaledVector(V(S.n), 0.0012), V(S.n).normalize(), V(S.v).normalize());
    // mirror glass, showing the rear camera image
    const [bc, bx] = makeCanvas(2, 2); bx.fillStyle = '#4a5560'; bx.fillRect(0, 0, 2, 2); this.blank = canvasTexture(bc, { repeat: false }); this.mir = screenMaterial(this.blank);
    const mp = V(I.mirror); this.glass = face(0.216, 0.050, this.mir, new THREE.Vector3(mp.x, mp.y, mp.z - 0.0006), new THREE.Vector3(0, 0, -1), Y.clone());
    const uv = this.glass.geometry.attributes.uv; for (let i = 0; i < 4; i++) uv.setXY(i, 1 - uv.getX(i), 0.08 + uv.getY(i) * 0.84);
    // windscreen: dust glare in the sun, rain drops when it is wet
    const wg = new THREE.PlaneGeometry(1, 1, 1, 1), P = wg.attributes.position; [[0.60, 0.30, 0.42], [-0.60, 0.30, 0.42], [0.90, -0.13, 1.10], [-0.90, -0.13, 1.10]].forEach((q, i) => P.setXYZ(i, E.x + q[0], E.y + q[1], E.z + q[2])); this.wind = windscreenMaterial(); this.pane = new THREE.Mesh(wg, this.wind); this.pane.frustumCulled = false; this.pane.renderOrder = 30; root.add(this.pane);
    this.turn = 0; this.look = 0; this.lean = 0; this.surge = 0; this.t = 0; this.acc = 1; this.rpm = 0; this.nod = 0; this.flow = 0;
  }
  set visible(on) { this.root.visible = on; if (!on) this.acc = 1; }
  get visible() { return this.root.visible; }

  /** Put the camera at the driver's head. The cabin stays still around it; small head movements give weight to cornering, braking and bumps. */
  place(cam, dt, v, sk, nitro, shake) {
    const E = this.eye, k = clamp(v.kmh / 140, 0, 1), slip = v.kmh > 30 ? clamp(wrapAngle(Math.atan2(v.vx, v.vz) - v.yaw), -0.6, 0.6) : 0;
    this.look = damp(this.look, clamp(v.steer * 0.13 * k + slip * 0.45, -0.34, 0.34), 4.5, dt); this.lean = damp(this.lean, v.steer * 0.045 * k, 3.5, dt); this.surge = damp(this.surge, clamp(-v.accelSm * 0.0016, -0.03, 0.045) - nitro * 0.022, 5, dt); this.nod = damp(this.nod, clamp(v.accelSm * 0.0012, -0.035, 0.02), 5, dt);
    this.t += dt; const t = this.t, vib = (0.0006 + sk * 0.0011 + nitro * 0.0013) * k, n = (f) => Math.sin(t * f) * 0.6 + Math.sin(t * f * 1.93 + 1.3) * 0.4, sh = shake > 0.001 ? shake * shake * 0.05 + shake * 0.012 : 0;
    this.chassis.updateWorldMatrix(true, false); const M = this.chassis.matrixWorld;
    _p.set(E.x - this.lean * 0.7 + n(31) * vib * 0.5 + n(23) * sh, E.y + n(47) * vib + n(29) * sh - Math.abs(this.lean) * 0.1, E.z + this.surge); cam.position.copy(_p).applyMatrix4(M);
    const pitch = -0.062 + this.nod + n(37) * sh * 0.8, yaw = this.look + n(19) * sh * 0.8; _d.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)); _q.copy(_p).add(_d).applyMatrix4(M); _up.set(0, 1, 0).transformDirection(M);
    cam.quaternion.setFromRotationMatrix(_m.lookAt(cam.position, _q, _up)); cam.rotateZ(-this.lean * 0.5 + v.bodyRoll * 0.4); cam.updateMatrixWorld();
  }

  update(dt, v, race, sk, expo) {
    this.turn = damp(this.turn, v.steerVis * lerp(1.7, 0.85, sk), 13, dt); this.spin.rotation.y = this.turn;
    this.base.updateMatrix(); this.spin.updateMatrix(); _m.multiplyMatrices(this.base.matrix, this.spin.matrix);
    for (const a of this.arms) { _w.copy(a.wrist).applyMatrix4(_m); _d.copy(a.elbow).sub(_w); const L = _d.length(); a.mesh.position.copy(_w); a.mesh.quaternion.setFromUnitVectors(Y, _d.multiplyScalar(1 / L)); a.mesh.scale.set(1, L, 1); }
    this.chassis.updateWorldMatrix(true, false); _inv.copy(this.chassis.matrixWorld).invert(); this.u.uInv.value.copy(_inv); this.u.uSunL.value.copy(G.uSunDir.value).transformDirection(_inv);
    this.scr.color.setScalar(0.95 / expo); this.wind.uniforms.uSunL.value.copy(this.u.uSunL.value); this.flow = (this.flow + dt * (0.12 + v.kmh * 0.006)) % 512; this.wind.uniforms.uFlow.value = this.flow; this.wind.uniforms.uEye.value.copy(this.eye);
    let g = 0; while (g < 5 && v.kmh > GEARS[g + 1]) g++; const r = 0.25 + 0.75 * clamp((v.kmh - GEARS[g]) / (GEARS[g + 1] - GEARS[g]), 0, 1); this.rpm = damp(this.rpm, v.kmh < 4 ? (v.input.throttle ? 0.62 : 0.12) : r, 14, dt); this.gear = v.vF < -1 ? 'R' : v.kmh < 4 ? 'N' : g + 1;
    this.acc += dt; if (this.acc > 1 / 20) { this.acc = 0; this._draw(v, race); }
  }
  setMirror(tex) { this.mir.map = tex || this.blank; }

  _draw(v, race) {
    const c = this.ctx, W = 768, H = 251, F = 'Orbitron, "Arial Black", sans-serif', shift = this.rpm > 0.93; c.fillStyle = '#04070b'; c.fillRect(0, 0, W, H);
    const blink = shift && ((this.t * 12) | 0) % 2; for (let i = 0; i < 16; i++) { const on = this.rpm > (i + 0.5) / 16; c.fillStyle = blink ? '#4a7dff' : !on ? '#141b24' : i < 8 ? '#2cf07a' : i < 12 ? '#ffc02e' : '#ff3a2e'; c.fillRect(16 + i * 46.3, 12, 40, 20); }
    c.textBaseline = 'alphabetic'; c.textAlign = 'center'; c.fillStyle = shift ? '#ff5a3c' : '#ffd21f'; c.font = `900 128px ${F}`; c.fillText(this.gear, 92, 152); c.fillStyle = '#f4f8ff'; c.font = `900 122px ${F}`; c.fillText(Math.round(v.kmh), 388, 150);
    c.font = `700 25px ${F}`; c.fillStyle = '#7f92a8'; c.fillText('KM/H', 388, 184); c.fillText('GEAR', 92, 184);
    c.textAlign = 'right'; c.fillStyle = '#7f92a8'; c.fillText('POS', 752, 62); c.fillText('LAP', 752, 134); c.fillStyle = '#f4f8ff'; c.font = `900 50px ${F}`; c.fillText(v.rank + '/' + race.racers.length, 752, 106); c.fillText(clamp(v.lap + 1, 1, race.laps) + '/' + race.laps, 752, 180);
    const bar = (x, w, k, col, l) => { c.fillStyle = '#141b24'; c.fillRect(x, 206, w, 30); c.fillStyle = col; c.fillRect(x, 206, w * clamp(k, 0, 1), 30); c.fillStyle = k > 0.35 ? '#04070b' : '#c6d2e0'; c.font = `900 20px ${F}`; c.textAlign = 'left'; c.fillText(l, x + 10, 228); };
    bar(16, 360, v.nitro / 100, v.nitroOn ? '#ff4fd8' : '#25c9ff', 'NITRO'); bar(392, 360, v.health / 100, v.health < 30 ? '#ff3b3b' : v.health < 60 ? '#ffb347' : '#3dff7a', 'HEALTH');
    c.strokeStyle = '#1c2734'; c.lineWidth = 2; c.beginPath(); c.moveTo(176, 48); c.lineTo(176, 188); c.moveTo(604, 48); c.lineTo(604, 188); c.stroke(); this.tex.needsUpdate = true;
  }
  dispose() { this.mat.dispose(); this.scr.dispose(); this.mir.dispose(); this.wind.dispose(); this.tex.dispose(); this.blank.dispose(); }
}
