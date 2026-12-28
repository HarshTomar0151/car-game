// Race manager: racers, AI, traffic, obstacles, pick-ups, items, collisions, laps, effects and cameras.
import { THREE, clamp, lerp, damp, rng, wrapAngle, disposeTree, hex2rgb, makeCanvas, canvasTexture } from './util.js';
import { CARS, PAINTS, AI_NAMES, LANES, ITEMS, DIFFICULTY } from './config.js';
import { buildCarModel, trafficGeometries, buildObstacleGeometries } from './carmodels.js';
import { G, fx, lin, vcolor, carMaterial } from './materials.js';
import { Vehicle } from './vehicle.js';
import { AIDriver } from './ai.js';
import { ParticleSystem, SmokeSystem, Bolts, Rings, GlowPoints, Trails } from './fx.js';
import { Cockpit } from './cockpit.js';
import { Combat, plateMaterial } from './combat.js';
import { Rewind } from './rewind.js';

const TRAFFIC_COLORS = [0xd9dbdc, 0x6f757c, 0x7a1717, 0x1f3560, 0x17181a, 0xa8abad, 0x2f4238, 0xb9ae97];
const ITEM_KEYS = Object.keys(ITEMS), ITEM_BAG = ITEM_KEYS.flatMap((k) => Array(Math.round(ITEMS[k].w * 2)).fill(k));
const _e = new THREE.Euler(), _q2 = new THREE.Quaternion(), _m4 = new THREE.Matrix4(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3(1, 1, 1), _up = new THREE.Vector3(0, 1, 0), _c = new THREE.Color(), _loc = {}, _o = {};

/* ------------------------------------------------------------------ cameras */
/* The camera is attached to the car: only its heading, height and distance are eased. Easing its position directly made the car jump whenever a frame took longer. */
class ChaseCam {
  constructor(camera) { this.cam = camera; this.yaw = 0; this.roll = 0; this.mode = 0; this.ready = false; this.fov = 58; this.dist = 6.1; this.y = 0; this.sk = 0; this.pull = 0; this.side = 0; this.back = false; this.t = 0; this.look = new THREE.Vector3(); this.lift = 0; this.view = 0; this.ck = null; this.fk = 1; }
  reset() { this.ready = false; }
  /** Leave or enter the cabin. The near plane moves in so the wheel and pillars are not cut off. */
  setView(view) { if (view === this.view) return; const was = this.view === 3, is = view === 3; this.view = view; if (was !== is) { if (this.ck) this.ck.visible = is; this.cam.near = is ? 0.07 : 0.3; this.fov = is ? 62 : 58; this.cam.fov = this.fov; this.cam.updateProjectionMatrix(); } }
  update(dt, v, speedK, nitro, shake) {
    // the inside view hands over to the chase camera while the car is wrecked, in the air or when looking back
    this.setView(this.mode === 3 ? (this.ck && !this.back && v.wreckT <= 0 && v.hop < 0.5 ? 3 : 0) : this.mode);
    if (this.view === 3) {
      this.yaw = v.yaw; this.y = v.y; this.roll = this.pull = this.side = this.lift = 0; this.sk = this.ready ? damp(this.sk, speedK, 2.5, dt) : speedK; this.ready = true; const cam = this.cam; this.ck.place(cam, dt, v, this.sk, nitro, shake);
      this.fov = damp(this.fov, 61 + this.sk * 5 + nitro * 3.5, 3.5, dt); if (Math.abs(cam.fov - this.fov) > 0.02) { cam.fov = this.fov; cam.updateProjectionMatrix(); } return;
    }
    const mode = this.view, cam = this.cam, vyaw = v.kmh > 25 ? Math.atan2(v.vx, v.vz) : v.yaw, spin = v.wreckT > 0 || v.spinT > 0 || v.hop > 0.6;
    const want = mode === 2 ? v.yaw : v.yaw + wrapAngle(vyaw - v.yaw) * (spin ? 1 : 0.45);
    if (!this.ready) { this.yaw = v.yaw; this.y = v.y; this.sk = speedK; this.ready = true; }
    this.yaw += wrapAngle(want - this.yaw) * (1 - Math.exp(-(mode === 2 ? 30 : spin ? 2.5 : 6.5) * dt)); this.y = damp(this.y, v.y, 14, dt); this.sk = damp(this.sk, speedK, 2.5, dt); this.pull = damp(this.pull, clamp(v.accelSm * 0.022, -0.35, 0.4) + nitro * 0.75, 3.2, dt); this.side = damp(this.side, v.steer * clamp(v.kmh / 160, 0, 1), 3.5, dt); this.lift = damp(this.lift, v.wreckT > 0 ? 1.8 : 0, 2, dt);
    const dir = this.back ? -1 : 1, sx = Math.sin(this.yaw) * dir, cz = Math.cos(this.yaw) * dir, dist = mode === 2 ? -0.7 : [5.7, 8.4][mode] + this.sk * 0.8 + this.pull + this.lift, h = [1.92, 3.1, 1.12][mode] + this.lift * 0.6, la = [12, 13, 30][mode], o = this.side * -0.35 * dir;
    cam.position.set(v.x - sx * dist + cz * o, this.y + h, v.z - cz * dist - sx * o); this.look.set(v.x + sx * la, this.y + 0.80 + (v.pitch ? -v.pitch * la * 0.5 * dir : 0), v.z + cz * la);
    if (shake > 0.001) { this.t += dt * 34; const s = shake * shake * 0.5 + shake * 0.12, n = (k) => Math.sin(this.t * k) * 0.6 + Math.sin(this.t * k * 1.93 + 1.3) * 0.4; cam.position.x += n(1.0) * s * 0.5; cam.position.y += n(1.27) * s * 0.4; this.look.x += n(0.83) * s * 0.9; this.look.y += n(1.11) * s * 0.7; }
    cam.lookAt(this.look); this.roll = damp(this.roll, -v.steer * 0.03 * clamp(v.kmh / 200, 0, 1), 3.5, dt); cam.rotateZ(this.roll);
    this.fov = damp(this.fov, ([58, 60, 70][mode] + this.sk * 13 + nitro * 9) * this.fk, 3.5, dt); if (Math.abs(cam.fov - this.fov) > 0.02) { cam.fov = this.fov; cam.updateProjectionMatrix(); }
  }
}

class CinematicCam {
  constructor(camera) { this.cam = camera; this.t = 0; this.shot = 0; this.pos = new THREE.Vector3(); this.look = new THREE.Vector3(); this.fixed = new THREE.Vector3(); this.has = false; }
  update(dt, v, track) {
    this.t += dt;
    if (!this.has || this.t > 6.5) { this.t = 0; this.shot = (this.shot + 1) % 4; this.has = true; this.startShot(v); }
    const sx = v.fx, sz = v.fz, rx = -sz, rz = sx, cam = this.cam, tt = this.t;
    let tx, ty, tz, k = 6;
    switch (this.shot) {
      case 0: tx = v.x - sx * 7 + rx * 1.8; ty = v.y + 1.7; tz = v.z - sz * 7 + rz * 1.8; k = 1e4; break;                        // chase
      case 1: tx = this.fixed.x; ty = this.fixed.y; tz = this.fixed.z; k = 30; break;                                         // fly-by (camera waits, car drives past)
      case 2: { const a = tt * 0.45; tx = v.x + Math.cos(a) * 7.5; ty = v.y + 2.6; tz = v.z + Math.sin(a) * 7.5; k = 1e4; break; }   // orbit
      default: tx = v.x + rx * 4.6 + sx * 4; ty = v.y + 1.1; tz = v.z + rz * 4.6 + sz * 4; k = 1e4;                                 // side-track
    }
    if (this.shot === 1 && tt < 0.01) this.pos.set(tx, ty, tz);
    this.pos.x = damp(this.pos.x, tx, k, dt); this.pos.y = damp(this.pos.y, ty, k, dt); this.pos.z = damp(this.pos.z, tz, k, dt);
    this.look.set(v.x + sx * 3, v.y + 0.9, v.z + sz * 3);
    cam.position.copy(this.pos); cam.lookAt(this.look);
    const f = this.shot === 1 ? 46 : 58; if (Math.abs(cam.fov - f) > 0.1) { cam.fov = damp(cam.fov, f, 2, dt); cam.updateProjectionMatrix(); }
  }
  startShot(v) {
    if (this.shot === 1) { const rx = -v.fz, rz = v.fx; this.fixed.set(v.x + v.fx * 62 + rx * 5, v.y + 1.1, v.z + v.fz * 62 + rz * 5); this.pos.copy(this.fixed); }
  }
}

/* ------------------------------------------------------------------ race */
export class Race {
  constructor(o) {
    this.scene = o.scene; this.camera = o.camera; this.track = o.track; this.laps = o.demo ? 999 : o.laps; this.demo = !!o.demo;
    this.carIndex = o.carIndex; this.paint = o.paint; this.diff = DIFFICULTY[o.difficulty ?? 1]; this.q = o.quality; this.inputSource = o.input;
    this.camera2 = o.camera2 || null; this.input2 = o.input2; this.car2 = o.car2 || 0; this.paint2 = o.paint2; this.split = !!o.camera2; this.net = o.net || null; this.grid = o.grid || null; this.hold = !!this.net;
    this.rand = rng((Math.random() * 1e9) | 0); this.wrand = this.net ? rng(o.seed) : this.rand;   // wrand lays out the road: online, everyone gets the same one
    this.group = new THREE.Group(); this.scene.add(this.group);
    this.events = []; this.racers = []; this.models = []; this.ctrl = new Map(); this.sorted = [];
    this.time = 0; this.raceTime = 0; this.state = 'countdown'; this.cdT = this.demo ? 0.01 : 4.2; this.cdShown = 0; this.finishTimer = 0; this.shake = 0; this.flash = 0;
    this.camCtl = new ChaseCam(this.camera); this.camCtl2 = this.split ? new ChaseCam(this.camera2) : null; if (this.split) this.camCtl.fk = this.camCtl2.fk = 0.68; this.cine = new CinematicCam(this.camera);
    this.cmin = 1e9; this.viewH = 720;
    this._buildEffects();
    this._spawnRacers();
    this._buildTraffic();
    this._buildObstacles();
    this._buildPickups();
    this.combat = new Combat(this); this.trails = new Trails(this.racers.length); this.group.add(this.trails.mesh);
    if (this.player) { const m = this.models[this.racers.indexOf(this.player)]; this.playerModel = m; this.cockpit = this.camCtl.ck = new Cockpit(m, this.player.cfg, this.paint); }
    this.setQuality(o.quality); if (this.player && !this.split && !this.net) this.rw = new Rewind(this);
    this._sort();
  }

  setQuality(q) { this.qcfg = q; this.q = q; this.pscale = q.particles; for (const m of this.models) m.setShadow(q.shadow > 0); }
  emit(type, data) { this.events.push({ type, data }); }

  /* ------------------------------------------------------------ setup */
  _buildEffects() {
    this.sparks = new ParticleSystem(1400, true); this.smoke = new SmokeSystem(700);
    // tumbling wreckage
    this.debris = { list: [], mesh: new THREE.InstancedMesh(new THREE.BoxGeometry(0.5, 0.05, 0.34), fx(new THREE.MeshStandardMaterial({ color: 0x1b1a19, roughness: 0.6, metalness: 0.5 }), 'std'), 70), next: 0 }; this.debris.mesh.frustumCulled = false; this.debris.mesh.castShadow = true;
    _m4.makeScale(0, 0, 0); for (let i = 0; i < 70; i++) { this.debris.mesh.setMatrixAt(i, _m4); this.debris.list.push({ on: false }); } this.group.add(this.debris.mesh);
    this.pending = [];
    this.bolts = new Bolts(this.group, 10); this.rings = new Rings(this.group, 3);
    this.group.add(this.smoke.points, this.sparks.points);
  }

  _spawnRacers() {
    const tr = this.track, L = tr.length, n = this.grid ? this.grid.length : this.q.racers || 12, slots = []; this.players = [];
    for (let r = 0; r < Math.ceil(n / 2); r++) for (let c = 0; c < 2; c++) slots.push({ s: L - 14 - r * 10 - c * 5, d: c ? 4.6 : -4.6 });
    const playerSlot = this.demo || this.grid ? -1 : n - 3, slot2 = this.split ? n - 4 : -1, skill = this.diff.skill;
    const aiPaints = PAINTS.filter((p) => p !== this.paint);
    const names = AI_NAMES.slice(); let ai = 0;
    for (let i = 0; i < n; i++) {
      const g = this.grid && this.grid[i], isP = g ? !!g.me : i === playerSlot, isP2 = i === slot2;
      const cfg = g ? CARS[g.car] : isP ? CARS[this.carIndex] : isP2 ? CARS[this.car2] : CARS[(i + (this.carIndex + 1)) % CARS.length];
      const paint = g ? g.paint : isP ? this.paint : isP2 ? this.paint2 : aiPaints[(i * 3 + 1) % aiPaints.length];
      const v = new Vehicle(cfg, { name: g ? g.name : isP ? (this.split ? 'PLAYER 1' : 'YOU') : isP2 ? 'PLAYER 2' : names[ai++ % names.length], isPlayer: isP, index: i, color: paint });
      v.me = isP ? 1 : isP2 ? 2 : 0; v.human = v.me > 0 || !!(g && g.peer); v.peer = g ? g.peer || null : null; if (v.me) this.players[v.me - 1] = v;
      v.place(tr, slots[i].s, slots[i].d, slots[i].s - L);
      v.locked = true; v.baseSkill = v.human ? 1 : skill * (0.965 + this.rand() * 0.055); v.speedMul = v.baseSkill;
      const model = buildCarModel(cfg, paint);
      this.group.add(model.root); this.models.push(model);
      this.racers.push(v); if (isP) this.player = v;
      if (!v.me) this.ctrl.set(v, new AIDriver(v, tr, v.human ? skill : v.baseSkill, rng((i + 1) * 977 + ((Math.random() * 1e6) | 0))));
      v.lastProg = v.prog; v.lapStart = 0;
    }
    this.focus = this.player || this.racers[0];
  }

  _buildTraffic() {
    const tr = this.track, L = tr.length, TG = trafficGeometries(); this.tg = TG;
    this.traffic = { cars: [], ims: {} };
    const cap = { sedan: 16, van: 6, truck: 4 };
    for (const type in cap) {
      const mat = carMaterial(null, 0xdddddd, true); mat.clearcoat = 0.7; mat.userData.u.uTail.value = 1.1 + G.uNight.value * 1.4;
      const make = (src, cast) => { const g = new THREE.BufferGeometry(); for (const k in src.attributes) g.setAttribute(k, src.attributes[k]); g.setIndex(src.index); const im = new THREE.InstancedMesh(g, mat, cap[type]); im.frustumCulled = false; im.castShadow = cast; im.receiveShadow = true; for (let i = 0; i < cap[type]; i++) { im.setColorAt(i, lin(TRAFFIC_COLORS[i % TRAFFIC_COLORS.length])); _m4.makeScale(0, 0, 0); im.setMatrixAt(i, _m4); } this.group.add(im); return im; };
      this.traffic.ims[type] = { body: make(TG.geo[type], true), far: make(TG.far[type], false), n: 0, cap: cap[type] };
    }
    const mix = ['sedan', 'sedan', 'van', 'sedan', 'truck', 'sedan', 'van', 'sedan'];
    this.trafficTarget = 0; this.trafficSpeeds = [43, 36, 30];
    const total = Math.min(26, this.qcfgTraffic());
    let made = 0;
    for (let li = 0; li < 3; li++) {
      const cnt = Math.round(total / 3);
      for (let j = 0; j < cnt; j++) {
        let type = mix[(made + j) % mix.length]; const ent = this.traffic.ims[type];
        if (ent.n >= ent.cap) type = 'sedan';
        const e2 = this.traffic.ims[type]; if (e2.n >= e2.cap) continue;
        let s = ((j + 0.15 + this.rand() * 0.6) / cnt) * L; if (s > L - 160 || s < 420) s = 440 + this.rand() * 260 + j * 24;
        const car = { type, idx: e2.n++, lane: li, s, d: LANES[li], speed: this.trafficSpeeds[li] * (0.97 + this.rand() * 0.06), state: 0, x: 0, y: 0, z: 0, yaw: 0, vx: 0, vz: 0, spin: 0, t: 0, mass: type === 'truck' ? 4 : type === 'van' ? 1.7 : 0.95, r: TG.radius[type], len: TG.len[type], h2: TG.h[type], h: 0, vy: 0, roll: 0, pitch: 0, vRoll: 0, vPitch: 0, burn: 0, boom: false, col: lin(TRAFFIC_COLORS[(this.rand() * TRAFFIC_COLORS.length) | 0]) };
        this.traffic.cars.push(car); this._placeTraffic(car);
      }
      made += cnt;
    }
  }
  qcfgTraffic() { if (this.net) return 0; return this.q ? this.q.traffic : 20; }
  _placeTraffic(c) { this.track.posAt(c.s, c.d, _o); c.x = _o.x; c.y = _o.y; c.z = _o.z; c.yaw = _o.psi; }

  _buildObstacles() {
    const tr = this.track, L = tr.length, G = buildObstacleGeometries();
    const mat = () => vcolor({ roughness: 0.62, metalness: 0.08 });
    this.obstacles = { list: [], ims: { cone: new THREE.InstancedMesh(G.cone, mat(), 80), block: new THREE.InstancedMesh(G.block, mat(), 24), barrel: new THREE.InstancedMesh(G.barrel, mat(), 36) }, counts: { cone: 0, block: 0, barrel: 0 }, dirty: true };
    for (const k in this.obstacles.ims) { this.obstacles.ims[k].frustumCulled = false; this.obstacles.ims[k].castShadow = this.obstacles.ims[k].receiveShadow = true; this.group.add(this.obstacles.ims[k]); }
    const add = (type, s, d, r, nx = 0) => {
      const ims = this.obstacles.ims[type]; if (this.obstacles.counts[type] >= ims.count) return;
      tr.posAt(s, d, _o);
      this.obstacles.list.push({ type, i: this.obstacles.counts[type]++, x: _o.x, y: _o.y, z: _o.z, s, d, r, yaw: _o.psi, rx: _o.rx, rz: _o.rz, active: true, knocked: false, vx: 0, vz: 0, spin: 0, t: 0, h: 0, vy: 0, tilt: 0, vTilt: 0 });
    };
    let s = 260;
    while (s < L - 220) {
      const idx = Math.floor(s / tr.ds) % tr.N;
      if (!tr.tunnelMask[idx] && !tr.tunnelMask[(idx + 30) % tr.N]) {
        const kind = this.wrand();
        const lane = LANES[(this.wrand() * 3) | 0] + (this.wrand() - 0.5) * 3;
        if (kind < 0.4) { for (let k = 0; k < 4; k++) add('cone', s + k * 5, lane + (k - 1.5) * 1.3, 0.5); }
        else if (kind < 0.7) add('block', s, lane, 1.0);
        else { for (let k = 0; k < 3; k++) add('barrel', s + (k % 2) * 1.2, lane + (k - 1) * 1.15, 0.55); }
      }
      s += 130 + this.wrand() * 110;
    }
    this._writeObstacles();
  }
  _writeObstacles() {
    const O = this.obstacles;
    for (const o of O.list) {
      _q.setFromAxisAngle(_up, o.yaw); if (o.tilt) _q.multiply(_q2.setFromEuler(_e.set(o.tilt, 0, o.tilt * 0.4))); _p.set(o.x, o.y + o.h, o.z); if (o.gone) _m4.makeScale(0, 0, 0); else _m4.compose(_p, _q, _s); O.ims[o.type].setMatrixAt(o.i, _m4);
    }
    for (const k in O.ims) { O.ims[k].count = Math.max(1, O.counts[k]); O.ims[k].instanceMatrix.needsUpdate = true; }
  }

  _buildPickups() {
    const tr = this.track, L = tr.length, pos = [], col = [], size = [];
    this.pickups = [];
    for (let s = 230, g = 0; s < L - 150; s += 120 + this.wrand() * 45, g++) {
      const idx = Math.floor(s / tr.ds) % tr.N; if (tr.tunnelMask[idx]) continue;
      const types = []; while (types.length < 3) { const k = ITEM_BAG[(this.wrand() * ITEM_BAG.length) | 0]; if (!types.includes(k)) types.push(k); }
      for (let l = 0; l < 3; l++) {
        const type = types[l]; tr.posAt(s + (l - 1) * 3, LANES[l], _o);
        this.pickups.push({ type, s, d: LANES[l], x: _o.x, y: _o.y + 1.4, z: _o.z, active: true, timer: 0, spin: this.wrand() * 6 });
        const c = new THREE.Color(ITEMS[type].color); pos.push(_o.x, _o.y + 1.4, _o.z); const q = c.convertSRGBToLinear(); col.push(q.r * 0.5, q.g * 0.5, q.b * 0.5); size.push(3.6);
      }
    }
    const geo = new THREE.PlaneGeometry(1.7, 1.7), im = new THREE.InstancedMesh(geo, plateMaterial(), this.pickups.length); im.frustumCulled = false;
    geo.setAttribute('aCell', new THREE.InstancedBufferAttribute(new Float32Array(this.pickups.map((p) => ITEMS[p.type].cell)), 1));
    this.pickups.forEach((p, i) => im.setColorAt(i, lin(ITEMS[p.type].color)));
    this.pickupMesh = im; this.group.add(im);
    this.glow = new GlowPoints(pos, col, size); this.group.add(this.glow.points);
  }

  /* ------------------------------------------------------------ helpers */
  _sort() {
    const L = this.track.length, laps = this.laps;
    this.sorted = this.racers.slice().sort((a, b) => {
      if (a.finished && b.finished) return a.finishTime - b.finishTime;
      if (a.finished) return -1; if (b.finished) return 1;
      return b.prog - a.prog;
    });
    this.sorted.forEach((v, i) => (v.rank = i + 1));
  }

  racersNear(v, r) { let n = 0; for (const o of this.racers) if (o !== v && Math.hypot(o.x - v.x, o.z - v.z) < r) n++; return n; }
  useItem(v, back = false) { return this.combat.use(v, back); }

  _burst(x, y, z, n, r, g, b, speed = 10) {
    n = Math.ceil(n * this.pscale);
    for (let i = 0; i < n; i++) { const a = Math.random() * 6.283, e = (Math.random() - 0.3) * 1.2, sp = speed * (0.3 + Math.random()); this.sparks.emit(x, y, z, Math.cos(a) * sp, e * sp * 0.6 + 2, Math.sin(a) * sp, 0.5 + Math.random() * 0.5, 0.35, 0.05, r, g, b, 1, -6, 1.2); }
  }
  _sparks(x, y, z, n, dx, dz, power) {
    n = Math.ceil(n * this.pscale);
    for (let i = 0; i < n; i++) { const sp = power * (0.4 + Math.random()); this.sparks.emit(x, y, z, dx * sp + (Math.random() - 0.5) * power * 0.7, 2 + Math.random() * 5, dz * sp + (Math.random() - 0.5) * power * 0.7, 0.35 + Math.random() * 0.45, 0.16, 0.03, 1, 0.65 + Math.random() * 0.3, 0.25, 1, -16, 0.8); }
  }

  _knockTraffic(t, vx, vz) {
    t.state = 1; t.vx = vx; t.vz = vz; t.spin = (Math.random() - 0.5) * 9; t.t = 0; this._launch(t, Math.hypot(vx, vz) * 0.8);
  }
  /** Send a struck vehicle into the air, rolling. */
  _launch(t, imp) {
    if (t.h > 0.3) return; const heavy = t.type === 'truck' ? 0.35 : 1; t.vy = clamp(imp * 0.30, 2.5, 9.5) * heavy; t.vRoll = (Math.random() < 0.5 ? -1 : 1) * clamp(imp * 0.24, 1.5, 7) * heavy; t.vPitch = (Math.random() - 0.5) * imp * 0.12 * heavy; t.h = 0.02; t.fuse = imp > 13 ? 0.5 + Math.random() * 0.7 : -1;
  }

  /** Fireball, smoke column, sparks and wreckage. */
  explode(x, y, z, k = 1, vx = 0, vz = 0) {
    const S = this.smoke, r = () => Math.random() - 0.5, ps = 0.5 + this.pscale * 0.5;
    for (let i = 0; i < 16 * k * ps; i++) S.emit(x + r() * 2 * k, y + 0.5 + Math.random() * 1.2, z + r() * 2 * k, vx * 0.3 + r() * 11 * k, 2 + Math.random() * 7 * k, vz * 0.3 + r() * 11 * k, 0.7 + Math.random() * 0.7, 1.6 * k, 5.5 * k, 0.10, 0.09, 0.08, 0.95, 3, 2.4, 1);
    for (let i = 0; i < 12 * k * ps; i++) S.emit(x + r() * 2.5 * k, y + 1 + Math.random() * 1.5, z + r() * 2.5 * k, vx * 0.2 + r() * 5, 3 + Math.random() * 4, vz * 0.2 + r() * 5, 1.8 + Math.random() * 1.8, 2.4 * k, 9 * k, 0.09, 0.08, 0.075, 0.72, 1.4, 1.1, 0.25);
    this._burst(x, y + 0.8, z, 55 * k, 1, 0.45, 0.08, 20);
    const D = this.debris; for (let i = 0; i < 13 * k; i++) { const o = D.list[(D.next = (D.next + 1) % D.list.length)]; Object.assign(o, { on: true, x, y: y + 0.8, z, floor: y, vx: vx * 0.5 + r() * 18, vy: 5 + Math.random() * 11, vz: vz * 0.5 + r() * 18, a: Math.random() * 6, b: Math.random() * 6, va: r() * 22, vb: r() * 22, s: 0.4 + Math.random() * 1.5, sy: 1 + Math.random() * 5, t: 0 }); }
    const c = this.camera.position, d = Math.hypot(c.x - x, c.z - z); this.shake = Math.max(this.shake, clamp(1.1 - d / 60, 0, 1) * k); if (d < 45) this.flash = Math.max(this.flash, 0.10); this.emit('boom', { near: clamp(1 - d / 140, 0, 1) });
  }
  _debrisStep(dt) {
    const D = this.debris; let any = false; for (let i = 0; i < D.list.length; i++) { const o = D.list[i]; if (!o.on) continue; any = true; o.t += dt; o.vy -= 18 * dt; o.x += o.vx * dt; o.y += o.vy * dt; o.z += o.vz * dt; if (o.y < o.floor + 0.05) { o.y = o.floor + 0.05; if (o.vy < 0) o.vy *= -0.32; o.vx *= 0.72; o.vz *= 0.72; o.va *= 0.6; o.vb *= 0.6; } o.a += o.va * dt; o.b += o.vb * dt; if (o.t > 5) { o.on = false; _m4.makeScale(0, 0, 0); } else { _q.setFromEuler(_e.set(o.a, o.b, 0)); _p.set(o.x, o.y, o.z); const k = o.s * clamp((5 - o.t) * 2, 0, 1); _m4.compose(_p, _q, _s.set(k, k * o.sy, k)); _s.set(1, 1, 1); } D.mesh.setMatrixAt(i, _m4); }
    if (any) D.mesh.instanceMatrix.needsUpdate = true;
  }


  /* ------------------------------------------------------------ simulation */
  update(dt) {
    dt = Math.min(dt, 1 / 20); const rw = this.rw;
    if (rw) { if (rw.on) { this.time += dt; rw.play(dt); this._sort(); this._visual(dt); return; } dt *= rw.scale(dt); }
    this.time += dt; if (this.net) this.net.tick(dt, this);
    if (this.state === 'countdown') {
      if (!this.hold) this.cdT -= dt; const n = Math.ceil(this.cdT - 0.6);
      if (n !== this.cdShown && n >= 0 && n <= 3 && !this.demo) { this.cdShown = n; if (n > 0) this.emit('count', { n }); }
      if (this.cdT <= 0.6 && this.state === 'countdown') {
        this.state = 'racing'; for (const v of this.racers) v.locked = false; this.raceTime = 0;
        if (!this.demo) {
          this.emit('go', {});
          for (const p of this.players) if (p.input.throttle > 0) { p.vx += p.fx * 9; p.vz += p.fz * 9; p.nitro = Math.min(100, p.nitro + 25); this.emit('toast', { text: 'PERFECT LAUNCH +NITRO', color: '#19c8ff', who: p.me }); }
        }
      }
    } else if (this.state === 'racing' || this.state === 'finished') { this.raceTime += dt; }

    const sub = Math.max(1, Math.ceil(dt / (1 / 60))), h = dt / sub;
    for (let k = 0; k < sub; k++) this._physics(h);
    if (rw && this.state === 'racing') rw.record(dt);
    this._rules(dt); this._visual(dt);
  }

  _physics(h) {
    const tr = this.track, player = this.player;
    // rubber band + controllers
    let lead = player ? player.prog : 0; if (player) for (const v of this.racers) if (v.human && v !== player) lead = Math.max(lead, v.prog);
    for (const v of this.racers) {
      if (v.remote) continue;
      if (!v.me) {
        const ref = player ? lead : this.sorted[0].prog;
        const rb = player ? clamp((ref - v.prog) / 320, -0.05, 0.085) * this.diff.rubber : 0;
        v.speedMul = v.baseSkill * (1 + rb);
        this.ctrl.get(v).update(h, this);
      } else if (v.autopilot) {
        this.ctrl.get(v).update(h, this);
      } else if (v.me === 2) this.input2.apply(v.input, h); else if (this.inputSource) this.inputSource.apply(v.input, h);
    }
    for (const v of this.racers) if (v.remote) this.net.move(v, h, tr); else v.update(h, tr);
    this._racerCollisions();
    this._trafficStep(h);
    this._obstacleCollisions(h);
    this._pickupCollect();
    this.combat.step(h);
  }

  _resolve(a, b, nx, nz, pen, cx, cz) {
    const ma = a.mass * (a.shieldT > 0 ? 3 : 1), mb = b.mass * (b.shieldT > 0 ? 3 : 1);
    const wa = mb / (ma + mb), wb = ma / (ma + mb);
    if (!a.remote) { a.x -= nx * pen * wa; a.z -= nz * pen * wa; } if (!b.remote) { b.x += nx * pen * wb; b.z += nz * pen * wb; }   // cars driven on other computers are moved there
    const rel = (b.vx - a.vx) * nx + (b.vz - a.vz) * nz;
    if (rel >= 0) return 0;
    const j = (-(1.3) * rel) / (1 / ma + 1 / mb);
    if (!a.remote) { a.vx -= (j / ma) * nx; a.vz -= (j / ma) * nz; } if (!b.remote) { b.vx += (j / mb) * nx; b.vz += (j / mb) * nz; }
    const imp = -rel;
    if (a.yawRate !== undefined) a.yawRate += clamp((a.fx * nz - a.fz * nx) * imp * 0.05, -2, 2);
    if (b.yawRate !== undefined) b.yawRate -= clamp((b.fx * nz - b.fz * nx) * imp * 0.05, -2, 2);
    return imp;
  }

  _racerCollisions() {
    const R = this.racers, L = this.track.length;
    for (let i = 0; i < R.length; i++) for (let j = i + 1; j < R.length; j++) {
      const a = R[i], b = R[j]; if (a.remote && b.remote || a.away || b.away) continue; let ds = Math.abs(a.s - b.s); ds = Math.min(ds, L - ds); if (ds > 7) continue;
      let best = 0, bx = 0, bz = 0, bnx = 0, bnz = 0;
      for (const ca of [-1.35, 1.35]) for (const cb of [-1.35, 1.35]) {
        const ax = a.x + a.fx * ca, az = a.z + a.fz * ca, bx2 = b.x + b.fx * cb, bz2 = b.z + b.fz * cb;
        const dx = bx2 - ax, dz = bz2 - az, d = Math.hypot(dx, dz), pen = a.radius + b.radius - d;
        if (pen > best) { best = pen; bnx = dx / (d + 1e-4); bnz = dz / (d + 1e-4); bx = (ax + bx2) / 2; bz = (az + bz2) / 2; }
      }
      if (best <= 0) continue;
      const imp = this._resolve(a, b, bnx, bnz, best, bx, bz);
      if (imp > 2.5) {
        a.vx *= 1 - 0.004 * imp; a.vz *= 1 - 0.004 * imp; b.vx *= 1 - 0.004 * imp; b.vz *= 1 - 0.004 * imp;
        if (a.hitCooldown <= 0 && b.hitCooldown <= 0) {
          a.hitCooldown = b.hitCooldown = 0.12; if (imp > 9) { this.combat.damage(a, (imp - 6) * 0.45); this.combat.damage(b, (imp - 6) * 0.45); } this._sparks(bx, a.y + 0.6, bz, 5 + imp, bnx, bnz, 6 + imp * 0.3);
          if (a.me || b.me) { this.shake = Math.max(this.shake, clamp(imp * 0.035, 0.1, 0.8)); this.emit('hit', { power: imp }); }
        }
      }
    }
  }

  _trafficStep(h) {
    const tr = this.track, L = tr.length, T = this.traffic.cars;
    const lead = this.sorted[0] ? this.sorted[0].s : 0;
    for (const t of T) {
      if (t.state === 0) {
        t.s = (t.s + t.speed * h) % L; t.d = damp(t.d, LANES[t.lane], 2, h); this._placeTraffic(t);
        t.vx = Math.sin(t.yaw) * t.speed; t.vz = Math.cos(t.yaw) * t.speed;
      } else if (t.state === 1) {
        t.t += h; t.x += t.vx * h; t.z += t.vz * h; const k = Math.max(0, 1 - 0.7 * h); t.vx *= k; t.vz *= k; t.yaw += t.spin * h; t.spin *= Math.max(0, 1 - 0.9 * h);
        tr.locate(t.x, t.z, Math.floor(t.s / tr.ds) % tr.N, _loc); t.s = _loc.s; t.y = _loc.y;
        if (t.h > 0 || t.vy) { t.vy -= 17 * h; t.h += t.vy * h; t.roll += t.vRoll * h; t.pitch += t.vPitch * h; if (t.h <= 0) { t.h = 0; if (t.vy < -2.2) { this._sparks(t.x, t.y + 0.3, t.z, 14, 0, 0, 7); this._dust(t.x, t.y, t.z, 5, 1.6); t.vy *= -0.34; t.vRoll *= 0.62; } else { t.vy = 0; const g = Math.round(t.roll / Math.PI) * Math.PI; t.roll = damp(t.roll, g, 9, h); t.vRoll *= 0.8; t.pitch = damp(t.pitch, 0, 9, h); } t.vPitch *= 0.5; } }
        if (t.fuse > 0) { t.fuse -= h; if (t.fuse <= 0 && !t.boom) { t.boom = true; t.burn = 1; this.explode(t.x, t.y + t.h + 0.4, t.z, t.type === 'truck' ? 1.4 : 1, t.vx, t.vz); t.col.setRGB(0.012, 0.011, 0.010); t.charred = true; } }
        const lim = tr.limit + 1.4; if (Math.abs(_loc.d) > lim) { const sd = _loc.d > 0 ? 1 : -1; t.x -= _loc.rx * sd * (Math.abs(_loc.d) - lim); t.z -= _loc.rz * sd * (Math.abs(_loc.d) - lim); const vn = (t.vx * _loc.rx + t.vz * _loc.rz) * sd; if (vn > 0) { t.vx -= 1.5 * vn * _loc.rx * sd; t.vz -= 1.5 * vn * _loc.rz * sd; } }
        if (t.t > (t.boom ? 9 : 4)) t.state = 2;
      } else if (t.state === 2) {
        // respawn well ahead of the leader and out of sight
        t.s = (lead + 520 + Math.random() * 500) % L; t.lane = (Math.random() * 3) | 0; t.d = LANES[t.lane]; t.speed = this.trafficSpeeds[t.lane] * (0.97 + Math.random() * 0.06); t.state = 0; t.h = t.vy = t.roll = t.pitch = t.vRoll = t.vPitch = t.burn = 0; t.boom = false; t.fuse = -1; if (t.charred) { t.charred = false; t.col.copy(lin(TRAFFIC_COLORS[(Math.random() * TRAFFIC_COLORS.length) | 0])); } this._placeTraffic(t);
        const idx = Math.floor(t.s / tr.ds) % tr.N; if (tr.tunnelMask[idx] && false) t.state = 2;
      }
    }
    // racers vs traffic
    for (const v of this.racers) for (const t of T) {
      if (t.state === 2 || t.h > 1.5) continue;
      const dx0 = t.x - v.x, dz0 = t.z - v.z; if (dx0 * dx0 + dz0 * dz0 > 110) continue;
      const tf = Math.sin(t.yaw), tz = Math.cos(t.yaw), nC = Math.max(2, Math.round(t.len * 2 / 1.9));
      let best = 0, bnx = 0, bnz = 0, bx = 0, bz = 0;
      for (const ca of [-1.35, 1.35]) for (let k = 0; k < nC; k++) {
        const off = (k / (nC - 1) - 0.5) * (t.len * 2 - t.r * 1.2);
        const ax = v.x + v.fx * ca, az = v.z + v.fz * ca, cx = t.x + tf * off, cz = t.z + tz * off;
        const dx = cx - ax, dz = cz - az, d = Math.hypot(dx, dz), pen = v.radius + t.r - d;
        if (pen > best) { best = pen; bnx = dx / (d + 1e-4); bnz = dz / (d + 1e-4); bx = (ax + cx) / 2; bz = (az + cz) / 2; }
      }
      if (best <= 0) continue;
      if (t.state === 0) { t.state = 1; t.t = 0; t.spin = 0; }
      const imp = this._resolve(v, t, bnx, bnz, best, bx, bz);
      if (imp > 6.5) this._launch(t, imp);
      if (imp > 1) {
        t.spin += (Math.random() - 0.5) * imp * 0.4;
        const pen = clamp(imp * 0.006 * (t.mass > 2 ? 2 : 1), 0, 0.2) * (v.shieldT > 0 ? 0.3 : 1);
        v.vx *= 1 - pen; v.vz *= 1 - pen;
        if (v.hitCooldown <= 0 && imp > 3) { v.hitCooldown = 0.15; if (imp > 10) this.combat.damage(v, (imp - 6) * 0.5); this._sparks(bx, v.y + 0.6, bz, 8 + imp * 0.5, bnx, bnz, 8 + imp * 0.3); if (v.me) { this.shake = Math.max(this.shake, clamp(imp * 0.03, 0.12, 0.9)); this.emit('hit', { power: imp }); } }
      }
    }
  }

  _obstacleCollisions(h) {
    const O = this.obstacles, tr = this.track, L = tr.length; let dirty = false;
    for (const o of O.list) {
      if (!o.knocked) continue;
      o.t += h; o.x += o.vx * h; o.z += o.vz * h; const k = Math.max(0, 1 - 1.6 * h); o.vx *= k; o.vz *= k; o.yaw += o.spin * h; o.spin *= k; o.vy -= 17 * h; o.h += o.vy * h; o.tilt += o.vTilt * h; if (o.h < 0) { o.h = 0; o.vy *= -0.35; o.vTilt *= 0.55; } dirty = dirty || o.t < 4; if (o.t > 6) o.knocked = false;
    }
    for (const v of this.racers) {
      for (const o of O.list) {
        if (!o.active) continue; let ds = Math.abs(o.s - v.s); ds = Math.min(ds, L - ds); if (ds > 7) continue;
        const shape = o.type === 'block' ? [-1.3, 0, 1.3] : [0];
        for (const off of shape) {
          const ox = o.x + o.rx * off, oz = o.z + o.rz * off;
          for (const ca of [-1.3, 0, 1.3]) {
            const dx = ox - (v.x + v.fx * ca), dz = oz - (v.z + v.fz * ca);
            if (dx * dx + dz * dz < (o.r + 0.95) * (o.r + 0.95)) {
              o.active = false; o.knocked = true; const sp = v.kmh / 3.6;
              o.vx = v.vx * (o.type === 'block' ? 0.45 : 1.0) + (Math.random() - 0.5) * 6; o.vz = v.vz * (o.type === 'block' ? 0.45 : 1.0) + (Math.random() - 0.5) * 6; o.spin = (Math.random() - 0.5) * 14; o.vy = (o.type === 'block' ? 2.5 : 4 + Math.random() * 4) * clamp(sp / 35, 0.3, 1.4); o.vTilt = (Math.random() - 0.5) * (o.type === 'block' ? 3 : 16); if (o.type === 'barrel' && sp > 14) { o.gone = true; this.pending.push([ox, v.y + 0.3, oz, 0.75, v.vx * 0.5, v.vz * 0.5]); } else this._dust(ox, v.y, oz, 3, 1.2);
              const slow = o.type === 'block' ? 0.6 : o.type === 'barrel' ? 0.92 : 0.985; const f = v.shieldT > 0 ? 1 - (1 - slow) * 0.35 : slow;
              v.vx *= f; v.vz *= f; this._sparks(ox, v.y + 0.4, oz, o.type === 'block' ? 22 : 8, v.fx, v.fz, 6 + sp * 0.15);
              if (o.type === 'block') this.combat.damage(v, 7);
              if (o.type === 'barrel' && sp > 14) this.combat.damage(v, 9);
              if (o.type === 'block') { v.yawRate += (Math.random() - 0.5) * 3; if (v.isPlayer) { this.shake = Math.max(this.shake, 0.55); this.emit('hit', { power: 12 }); } }
              else if (v.isPlayer) { this.shake = Math.max(this.shake, 0.12); this.emit('hit', { power: 3 }); }
              dirty = true; break;
            }
          }
          if (!o.active) break;
        }
      }
    }
    O.dirty = dirty || O.dirty;
  }

  _pickupCollect() {
    for (const v of this.racers) for (let i = 0; i < this.pickups.length; i++) {
      const p = this.pickups[i]; if (!p.active) continue;
      const dx = p.x - v.x, dz = p.z - v.z; if (dx * dx + dz * dz > 11 || v.wreckT > 0) continue;
      p.active = false; p.timer = 4.5; this.glow.setActive(i, false); if (v.remote) continue;
      const c = ITEMS[p.type].color, [r, g, b] = hex2rgb(c); this._burst(p.x, p.y, p.z, 26, r, g, b, 9);
      if (p.type === 'nitro') { v.nitro = Math.min(100, v.nitro + 40); if (v.me) this.emit('toast', { text: '+ NITRO', color: '#19c8ff', who: v.me }); }
      else if (v.addItem(p.type)) { if (v.me) this.emit('toast', { text: ITEMS[p.type].name, color: '#' + new THREE.Color(c).getHexString(), who: v.me }); }
      else { v.nitro = Math.min(100, v.nitro + 20); if (v.me) this.emit('toast', { text: 'SLOTS FULL · + NITRO', color: '#19c8ff', who: v.me }); }
      if (v.me) this.emit('pickup', {});
    }
  }

  /* ------------------------------------------------------------ per-frame (render-rate) work */
  _rules(dt) {
    const tr = this.track, L = tr.length;
    // laps + finish
    for (const v of this.racers) {
      const lap = Math.floor(v.prog / L);
      if (lap > v.lap) {
        v.lap = lap;
        if (lap >= 1 && lap <= this.laps) { const lt = this.raceTime - v.lapStart; v.lapTimes.push(lt); v.bestLap = Math.min(v.bestLap, lt); v.lapStart = this.raceTime; if (v.me && lap < this.laps) this.emit('lap', { lap: lap + 1, time: lt, best: lt <= v.bestLap, who: v.me }); if (this.rw && v.me && this.rw.charges < 3) { this.rw.charges++; } }
      } else if (lap < v.lap) v.lap = lap;
      if (!v.finished && v.prog >= this.laps * L && !this.demo && !v.remote) {
        v.finished = true; v.finishTime = this.raceTime;
        if (v.me) { v.autopilot = true; this.ctrl.set(v, new AIDriver(v, tr, 0.88, rng(99))); this.emit('finish', { who: v.me }); if (this.players.every((q) => q.finished)) { this.state = 'finished'; this.finishTimer = 0; } else this.graceT = 30; }
        if (this.net) this.net.finished(v);
      }
    }
    this._sort();
    if (this.graceT > 0 && this.state === 'racing') { this.graceT -= dt; if (this.graceT <= 0) { this.state = 'finished'; this.finishTimer = 0; } }
    if (this.state === 'finished') { this.finishTimer += dt; if (!this.resultsSent && this.finishTimer > 2.6) { this.resultsSent = true; this.emit('results', {}); } }
    // wrong way / stuck for the player
    for (const p of this.players) { if (p.wrongWay) p.wrongT = (p.wrongT || 0) + dt; else p.wrongT = 0; if ((p.stuckT > 4 || p.wrongT > 5) && !p.autopilot) { p.respawn(tr); p.wrongT = 0; } }

  }

  /** Everything that only draws: effects, models, cameras. Also runs while time goes backwards. */
  _visual(dt) {
    const tr = this.track, cam = this.camera, c2 = this.camera2; this.cmin = 1e9; const rew = this.rw && this.rw.on;
    // effects from vehicle events
    if (!rew) for (let i = 0; i < this.racers.length; i++) this._vehicleFx(this.racers[i], dt);
    if (this.obstacles.dirty) { this._writeObstacles(); this.obstacles.dirty = false; }
    for (const q of this.pending) this.explode(...q); this.pending.length = 0; this._debrisStep(dt); this._ambientFx(dt);
    if (!rew) this.combat.social(dt); this._syncTraffic(); this._syncPickups(dt);
    for (let i = 0; i < this.racers.length; i++) { const v = this.racers[i], m = this.models[i], cp = cam.position, d1 = (v.x - cp.x) ** 2 + (v.z - cp.z) ** 2, d2 = c2 ? Math.min(d1, (v.x - c2.position.x) ** 2 + (v.z - c2.position.z) ** 2) : d1; m.setLod(v.me || d2 < this.qcfg.lodNear ** 2 ? 0 : d2 < 3600 ? 1 : 2); m.sync(v, this.time, dt, tr.tunnelMask[v.idx]); }
    this.combat.sync(dt); this.trails.update(dt, this.racers, G.uNight.value);
    this.bolts.update(dt); this.rings.update(dt);
    this.sparks.update(dt, this.viewH, cam.fov); this.smoke.update(dt, this.viewH, cam.fov);
    this.glow.update(this.time, this.viewH, cam.fov);
    this.shake = Math.max(0, this.shake - dt * 2.2); this.flash = Math.max(0, this.flash - dt * 0.9);
    this._camera(dt);
  }

  _vehicleFx(v, dt) {
    const camP = this.camera.position, dx = v.x - camP.x, dz = v.z - camP.z, c2 = this.camera2, dist2 = c2 ? Math.min(dx * dx + dz * dz, (v.x - c2.position.x) ** 2 + (v.z - c2.position.z) ** 2) : dx * dx + dz * dz;
    if (dist2 < this.cmin && !v.isPlayer) this.cmin = dist2;
    const near = dist2 < 160 * 160, ps = this.pscale, fx = v.fx, fz = v.fz, rx = -fz, rz = fx;
    if (v.landed) { v.landed = false; if (near) { this._sparks(v.x, v.y + 0.2, v.z, 12, 0, 0, 7); this._dust(v.x, v.y, v.z, 4, 1.3); } if (v.isPlayer) { this.shake = Math.max(this.shake, 0.4); this.emit('hit', { power: 9 }); } }
    if (v.wreckT > 0 && near && Math.random() < 0.5 * ps + 0.2) { this.smoke.emit(v.x + (Math.random() - 0.5), v.y + 0.8 + (v.hop || 0), v.z + (Math.random() - 0.5), v.vx * 0.4, 2.4, v.vz * 0.4, 0.6, 1.2, 2.4, 0.1, 0.09, 0.08, 0.8, 2, 0.6, 0.9); this.smoke.emit(v.x, v.y + 1.4, v.z, v.vx * 0.3, 3, v.vz * 0.3, 1.8, 1.4, 5, 0.09, 0.08, 0.075, 0.5, 0.4, 0.4); }
    else if (v.health < 35 && near && v.wreckT <= 0 && Math.random() < 0.35) this.smoke.emit(v.x + fx * 1.4, v.y + 0.9, v.z + fz * 1.4, v.vx * 0.55, 1.8, v.vz * 0.55, 0.9, 0.6, 2.4, 0.12, 0.12, 0.12, 0.35, 0.4, 0.6);
    if (v.wallHit > 0) {
      if (v.wallHit > 10) this.combat.damage(v, (v.wallHit - 8) * 0.7);
      if (near) { const side = v.d > 0 ? 1 : -1, wx = v.x + rx * side * 1.0, wz = v.z + rz * side * 1.0; this._sparks(wx, v.y + 0.5, wz, 10 + v.wallHit * 1.4, -rx * side * 0.4, -rz * side * 0.4, 7 + v.wallHit * 0.4); }
      if (v.isPlayer) { this.shake = Math.max(this.shake, clamp(v.wallHit * 0.035, 0.12, 0.85)); this.emit('hit', { power: v.wallHit }); }
      v.wallHit = 0;
    }
    if (!near) return;
    if (v.scrape && Math.random() < 0.8 * ps + 0.2) { const side = v.d > 0 ? 1 : -1; this._sparks(v.x + rx * side * 1.0 + fx * (Math.random() * 2 - 1), v.y + 0.35, v.z + rz * side * 1.0 + fz * (Math.random() * 2 - 1), 2, fx * -0.3 - rx * side * 0.3, fz * -0.3 - rz * side * 0.3, 5); }
    const braking = v.input.brake > 0.5 && v.kmh > 80, dusty = G.uDust.value, wet = G.uWet.value, edge = clamp((Math.abs(v.d) - 5.5) / 4, 0, 1), sp = v.kmh / 3.6;
    // dust (dry) or spray (wet) thrown up by the rear wheels
    if (sp > 12 && (dusty > 0 || wet > 0)) {
      v.dustAcc = (v.dustAcc || 0) + dt * clamp(sp / 45, 0.2, 1.3) * (wet ? 26 : 9 + edge * 26) * ps * (wet || dusty) * (dist2 < 4900 ? 1 : 0.4);
      while (v.dustAcc > 1) { v.dustAcc--; const sd = Math.random() < 0.5 ? -1 : 1, x = v.x - fx * 1.7 + rx * sd * 0.9, z = v.z - fz * 1.7 + rz * sd * 0.9;
        if (wet) this.smoke.emit(x, v.y + 0.25, z, v.vx * 0.35 + (Math.random() - 0.5) * 2, 1 + Math.random() * 1.6, v.vz * 0.35 + (Math.random() - 0.5) * 2, 0.5 + Math.random() * 0.4, 0.5, 2.6, 0.9, 0.95, 1.05, 0.10, -1.5, 1.2);
        else this.smoke.emit(x, v.y + 0.2, z, v.vx * 0.22 + (Math.random() - 0.5) * 2.4 + rx * sd * 0.8, 0.7 + Math.random() * 1.2, v.vz * 0.22 + (Math.random() - 0.5) * 2.4 + rz * sd * 0.8, 1.1 + Math.random() * 1.1, 0.8, 4.2 + edge * 1.6, 0.52, 0.385, 0.25, 0.13 + edge * 0.17, 0.25, 1.1); }
    }
    if ((v.drifting || braking) && v.kmh > 40 && !wet) {
      const amt = v.drifting ? clamp(v.slip / 10, 0.4, 1.3) : 0.5;
      for (const side of [-1, 1]) {
        if (Math.random() > amt * ps) continue; const wx = v.x - fx * 1.35 + rx * side * 0.95, wz = v.z - fz * 1.35 + rz * side * 0.95;
        this.smoke.emit(wx + (Math.random() - 0.5) * 0.4, v.y + 0.25, wz + (Math.random() - 0.5) * 0.4, v.vx * 0.12 + (Math.random() - 0.5) * 1.6, 0.6 + Math.random() * 0.8, v.vz * 0.12 + (Math.random() - 0.5) * 1.6, 1.0 + Math.random() * 0.9, 0.8, 4.0, 0.62, 0.61, 0.60, 0.34 * amt, 0.4, 1.1);
      }
    }
    if (v.nitroOn) {
      for (const side of [-0.3, 0.3]) {
        if (Math.random() > ps) continue;
        const wx = v.x - fx * 2.4 + rx * side, wz = v.z - fz * 2.4 + rz * side;
        this.sparks.emit(wx, v.y + 0.45, wz, -fx * 14 + v.vx * 0.55 + (Math.random() - 0.5) * 2, (Math.random() - 0.5) * 1.5, -fz * 14 + v.vz * 0.55 + (Math.random() - 0.5) * 2, 0.22 + Math.random() * 0.16, 0.20, 0.04, 0.10, 0.28, 0.9, 0.7, 0, 1);
      }
    }
    if (v.zapT > 0) {
      if (Math.random() < 0.5) this.bolts.fireFree(v.x + (Math.random() - 0.5) * 3, v.y + 0.2 + Math.random(), v.z + (Math.random() - 0.5) * 3, v.x + (Math.random() - 0.5) * 3, v.y + 1.8, v.z + (Math.random() - 0.5) * 3, 0.1, 0.4);
      if (Math.random() < ps) this.sparks.emit(v.x + (Math.random() - 0.5) * 2, v.y + 1, v.z + (Math.random() - 0.5) * 2, (Math.random() - 0.5) * 6, 3 + Math.random() * 3, (Math.random() - 0.5) * 6, 0.4, 0.3, 0.05, 1, 0.95, 0.4, 1, -8, 1);
    }
  }

  _dust(x, y, z, n, k = 1) { const w = G.uDust.value, c = w > 0.6 ? [0.50, 0.37, 0.24] : [0.42, 0.40, 0.37]; for (let i = 0; i < n; i++) this.smoke.emit(x + (Math.random() - 0.5) * 2, y + 0.3, z + (Math.random() - 0.5) * 2, (Math.random() - 0.5) * 6, 0.8 + Math.random() * 1.6, (Math.random() - 0.5) * 6, 1 + Math.random() * 0.8, 1.2 * k, 4.4 * k, ...c, 0.34, 0.2, 1.6); }
  /** Burning wrecks: the ones placed beside the track and any vehicle that blew up. */
  _ambientFx(dt) {
    const c = this.camera.position, ps = this.pscale; this.fireAcc = (this.fireAcc || 0) + dt * 16 * ps; let n = Math.floor(this.fireAcc); this.fireAcc -= n; n = Math.min(n, 4);
    const burn = (x, y, z, k, vx = 0, vz = 0) => { const d2 = (x - c.x) ** 2 + (z - c.z) ** 2; if (d2 > 230 * 230) return; for (let i = 0; i < n; i++) { this.smoke.emit(x + (Math.random() - 0.5) * 2.4 * k, y + 0.4 + Math.random() * 0.8, z + (Math.random() - 0.5) * 2.4 * k, vx + (Math.random() - 0.5), 2.2 + Math.random() * 2, vz + (Math.random() - 0.5), 0.6 + Math.random() * 0.5, 1.5 * k, 1.9 * k, 0.1, 0.09, 0.08, 0.8, 2, 0.4, 0.95); if (Math.random() < 0.5) this.smoke.emit(x + (Math.random() - 0.5) * 2, y + 1.6, z + (Math.random() - 0.5) * 2, vx * 0.7 + 1.1 + Math.random(), 3 + Math.random() * 1.6, vz * 0.7 + (Math.random() - 0.5), 4.5 + Math.random() * 2.5, 1.8 * k, 10 * k, 0.085, 0.078, 0.072, 0.5, 0.1, 0.12, 0); } };
    if (n) { for (const f of this.track.fires) burn(f.x, f.y, f.z, 1); for (const t of this.traffic.cars) if (t.burn && t.state === 1) burn(t.x, t.y + t.h, t.z, 0.75, t.vx * 0.6, t.vz * 0.6); }
  }

  _syncTraffic() {
    // only vehicles near the camera are drawn, packed to the front of each instance buffer
    const ims = this.traffic.ims, c = this.camera, c2 = this.camera2, w = c.matrixWorld.elements; for (const k in ims) ims[k].vis = ims[k].visF = 0;
    for (const t of this.traffic.cars) {
      const e = ims[t.type], dx = t.x - c.position.x, dz = t.z - c.position.z, d1 = dx * dx + dz * dz, dd = c2 ? Math.min(d1, (t.x - c2.position.x) ** 2 + (t.z - c2.position.z) ** 2) : d1; if (t.state === 2 || dd > 90000 || (!c2 && dx * w[8] + dz * w[10] > 30 && dd > 3000)) continue;
      if (t.state === 0) { _q.setFromAxisAngle(_up, t.yaw); _p.set(t.x, t.y, t.z); _m4.compose(_p, _q, _s); }
      else { _q.setFromAxisAngle(_up, t.yaw).multiply(_q2.setFromEuler(_e.set(t.pitch, 0, t.roll))); const c = t.h2, up = Math.abs(Math.sin(t.roll)) * 0.25; _p.set(0, -c, 0).applyQuaternion(_q); _p.x += t.x; _p.y += t.y + t.h + c + up; _p.z += t.z; _m4.compose(_p, _q, _s); }
      if (dd < 2600) { e.body.setMatrixAt(e.vis, _m4); e.body.setColorAt(e.vis++, t.col); } else { e.far.setMatrixAt(e.visF, _m4); e.far.setColorAt(e.visF++, t.col); }
    }
    for (const k in ims) for (const [b, n] of [[ims[k].body, ims[k].vis], [ims[k].far, ims[k].visF]]) { b.count = n; b.visible = n > 0; b.instanceMatrix.needsUpdate = b.instanceColor.needsUpdate = true; }
  }

  _syncPickups(dt) {
    const im = this.pickupMesh, t = this.time;
    for (let i = 0; i < this.pickups.length; i++) {
      const p = this.pickups[i];
      if (!p.active) { p.timer -= dt; if (p.timer <= 0) { p.active = true; this.glow.setActive(i, true); } _m4.makeScale(0, 0, 0); }
      else { _q.setFromAxisAngle(_up, t * 2 + p.spin); _p.set(p.x, p.y + Math.sin(t * 3 + p.spin) * 0.25, p.z); _m4.compose(_p, _q, _s); }
      im.setMatrixAt(i, _m4);
    }
    im.instanceMatrix.needsUpdate = true;
  }

  _camera(dt) {
    if (this.demo) { this.cine.update(dt, this.sorted[0], this.track); return; }
    if (this.resultsSent) { this.camCtl.setView(0); this.playerModel.setInside(false); this.playerModel.setShadow(this.qcfg.shadow > 0); this.cine.update(dt, this.player, this.track); return; }
    if (this.split) { this.players.forEach((q, i) => (i ? this.camCtl2 : this.camCtl).update(dt, q, clamp((q.kmh - 120) / 200, 0, 1), q.nitroOn ? 1 : 0, i ? 0 : Math.min(this.shake, 1.1))); return; }
    const v = this.player, sp = clamp((v.kmh - 120) / 200, 0, 1);
    this.camCtl.update(dt, v, sp, v.nitroOn ? 1 : 0, Math.min(this.shake, 1.1));
    const inside = this.camCtl.view === 3; this.playerModel.setInside(inside); this.playerModel.setShadow(this.qcfg.shadow > 0 && !inside); if (inside) this.cockpit.update(dt, v, this, this.camCtl.sk, this.expo || 1);
  }

  /* ------------------------------------------------------------ HUD helpers */
  get speedFx() { const v = this.player; if (!v) return 0; return clamp((v.kmh - 150) / 170, 0, 1) * 0.75 + (v.nitroOn ? 0.45 : 0); }

  results() {
    const L = this.track.length, laps = this.laps, rt = this.raceTime;
    const rows = this.sorted.map((v) => {
      let time = v.finished ? v.finishTime : rt + Math.max(0, laps * L - v.prog) / Math.max(v.kmh / 3.6, 45);
      return { name: v.name, car: v.cfg.name, color: v.color, time, finished: v.finished, best: v.bestLap, isPlayer: v.me > 0, me: v.me, human: v.human, fans: v.fans };
    });
    rows.sort((a, b) => a.time - b.time);
    return rows;
  }

  dispose() {
    this.scene.remove(this.group);
    if (this.cockpit) this.cockpit.dispose(); this.models.forEach((m) => m.dispose());
    this.sparks.dispose(); this.smoke.dispose(); this.glow.dispose(); this.trails.dispose(); for (const k in this.traffic.ims) this.traffic.ims[k].body.material.dispose();
    this.group.traverse((o) => {
      if (o.geometry && !o.geometry.userData.shared) o.geometry.dispose();
      const m = o.material; if (m) for (const mm of Array.isArray(m) ? m : [m]) if (!mm.userData.shared) mm.dispose();
      if (o.isInstancedMesh) o.dispose(); if (m && m.uniforms && m.uniforms.t && m.uniforms.t.value) m.uniforms.t.value.dispose();
    });
  }
}
