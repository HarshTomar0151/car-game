// Online rooms. Every computer drives its own car and tells the others where it is; the host also drives the computer-controlled cars.
// Everything that arrives from another player is treated as untrusted: numbers are clamped, names are filtered.
import { clamp, damp, wrapAngle } from './util.js';
import { relayJoin } from './relay.js';
import { CARS, PAINTS, TRACKS, ITEMS, AI_NAMES, DIFFICULTY } from './config.js';

const KEYS = Object.keys(ITEMS), HZ = 20, GRID = 8, LAG = 0.05, _l = {};
const num = (x, a, b, d = 0) => (typeof x === 'number' && isFinite(x) ? clamp(x, a, b) : d), int = (x, a, b, d = 0) => Math.round(num(x, a, b, d));
const sec = () => performance.now() / 1000;
export const cleanName = (n) => (String(n || '').normalize('NFKC').replace(/[^\p{L}\p{N} _.\-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 12) || 'PLAYER').toUpperCase();
export const cleanCode = (c) => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
const ABC = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789', newCode = () => Array.from({ length: 4 }, () => ABC[(Math.random() * ABC.length) | 0]).join('');

export class Net {
  constructor(cb) { this.cb = cb; this.room = null; this.r = null; this.code = ''; this.me = null; this.host = null; this.info = new Map(); this.race = null; this.go = null; this.seq = 0; this.ev = []; this.mine = {}; this.cfg = { t: 0, l: 3, d: 1, b: 0 }; }
  get inRoom() { return !!this.r; }
  get isHost() { return !!this.me && this.host === this.me; }

  /** Ask for the live connection. Resolves false where it is not available (signed out, public link, offline copy). */
  async connect() {
    if (this.room) return true;
    if (window.claude && window.claude.use) {   // inside Claude: its own room, for signed-in people
      const room = await Promise.race([window.claude.use('room').catch(() => null), new Promise((r) => setTimeout(() => r(null), 8000))]); if (room) { this.room = room; return true; }
    }
    this.room = { join: relayJoin }; return true;   // anywhere else: the public relay
  }
  async open(code, profile, creating) {
    if (!(await this.connect())) return 'offline'; const name = creating ? newCode() : cleanCode(code); if (name.length !== 4) return 'code';
    let r, tried = false;
    for (;;) {
      try { r = await this.room.join('ns-' + name.toLowerCase()); break; }
      catch (e) { const c = e && e.code; if (c === 'not_granted' || c === 'not_permitted' || c === 'revoked') { if (!tried && this.room.join !== relayJoin) { tried = true; this.room = { join: relayJoin }; continue; } this.room = null; return 'offline'; } return 'busy'; }
    }
    this.r = r; this.code = name; this.me = this.host = null; this.info.clear(); this.go = null; this.ev = []; this.seq = 0; this.joined = sec(); this.creating = !!creating; this.mine = { n: cleanName(profile.name), c: profile.car, p: profile.paint, r: 0, h: 0, rd: 0 };
    this.send({ ...this.mine, s: null, e: null, go: null, st: null, fin: null, cfg: this.creating ? this.cfg : null });
    const dead = () => { if (this.r === r) { this._drop(); this.cb.closed('CONNECTION LOST'); } }; this.off = r.onPeers((c) => { if (this.r === r) this._peers(c); }, dead); return 'ok';
  }
  _drop() { this.r = null; const R = this.race; if (R) { for (const v of R.racers) if (v.remote) { v.remote = v.away = v.human = false; v.baseSkill = R.diff.skill; v.locked = R.state === 'countdown'; } R.hold = false; }   // carry on against computer drivers
    if (this.off) this.off(); this.off = null; this.race = null; this.go = null; this.info.clear(); this.me = this.host = null; }
  leave() { const r = this.r; if (!r) return; this._drop(); r.leave().catch(() => {}); }
  send(p) { if (this.r) this.r.presence(p).catch(() => {}); }
  set(p) { Object.assign(this.mine, p); this.send(p); }
  setCfg(p) { if (!this.isHost) return; Object.assign(this.cfg, p); this.send({ cfg: this.cfg }); this.cb.lobby(); }

  /* ------------------------------------------------------------ who is here */
  _peers(c) {
    for (const p of c.peers) if (p.sameTab) this.me = p.peer; if (!this.me) return;
    for (const p of c.peers) { if (p.kind === 'agent') continue; const q = p.presence || {}, I = this.info.get(p.peer) || { peer: p.peer, seen: -1, sseq: -1, off: null }; I.name = cleanName(q.n); I.named = q.n !== undefined; I.car = int(q.c, 0, CARS.length - 1); I.paint = int(q.p, 0, PAINTS.length - 1); I.ready = !!q.r; I.claims = !!q.h; I.rd = int(q.rd, 0, 2e9); I.raw = q; this.info.set(p.peer, I); }
    for (const p of c.left) { const I = this.info.get(p.peer); if (!I) continue; this.info.delete(p.peer); if (I.named) this.cb.left(I.name); }
    this._elect(); this._host(); for (const I of this.info.values()) if (I.peer !== this.me) this._hear(I);
    if (this.race) this._assign(); this.cb.lobby();
  }
  /** One player hosts. Whoever made the room starts as host; if they leave, the first remaining player takes over. */
  _elect() {
    const ids = [...this.info.values()].filter((i) => i.named || i.peer === this.me).map((i) => i.peer).sort(), claim = ids.filter((i) => (i === this.me ? this.mine.h : this.info.get(i).claims)); let h = claim[0] || null;
    if (!h && (this.creating || (this.host && !this.info.has(this.host)) || sec() - this.joined > 2.5)) h = this.creating && !this.host ? this.me : ids[0];
    if (!h) { clearTimeout(this.again); this.again = setTimeout(() => { if (this.r) { this._elect(); this.cb.lobby(); } }, 2700); }
    if (h !== this.host) { this.host = h; if (h === this.me && !this.mine.h) { this.creating = false; this.set({ h: 1 }); this.send({ cfg: this.cfg, go: this.race ? this.go : null, st: this.race && !this.race.hold ? this.go.id : null }); if (this.race) this.cb.note('YOU ARE NOW THE HOST'); } }
    if (this.mine.h && this.host !== this.me) this.set({ h: 0 });
  }
  /** Follow what the host has decided. */
  _host() {
    const I = this.info.get(this.host); if (!I || this.isHost) return; const q = I.raw, k = q.cfg; if (k && typeof k === 'object') { this.cfg.t = int(k.t, 0, TRACKS.length - 1); this.cfg.l = int(k.l, 1, 8, 3); this.cfg.d = int(k.d, 0, DIFFICULTY.length - 1, 1); this.cfg.b = k.b ? 1 : 0; }
    const g = q.go; if (g && typeof g === 'object' && Array.isArray(g.g) && (!this.go || this.go.id !== g.id)) {
      const go = { id: int(g.id, 1, 2e9, 1), seed: int(g.seed, 0, 2e9), t: int(g.t, 0, TRACKS.length - 1), l: int(g.l, 1, 8, 3), d: int(g.d, 0, DIFFICULTY.length - 1, 1), g: g.g.slice(0, GRID).map((c) => { c = Array.isArray(c) ? c : []; return [typeof c[0] === 'string' ? c[0].slice(0, 64) : int(c[0], 0, AI_NAMES.length - 1), int(c[1], 0, CARS.length - 1), int(c[2], 0, PAINTS.length - 1)]; }) };
      if (go.g.length > 1 && go.g.some((c) => c[0] === this.me)) { this.go = go; this.cb.start(go); } else this.watch = go.id;
    }
    if (!g) this.watch = 0; if (this.go && this.race && this.race.hold && q.st === this.go.id) this.race.hold = false;
  }
  players() { return [...this.info.values()].filter((i) => i.named).map((i) => ({ name: i.name, car: i.car, paint: i.paint, ready: i.ready || i.peer === this.host, host: i.peer === this.host, me: i.peer === this.me })).sort((a, b) => b.host - a.host || b.me - a.me || (a.name < b.name ? -1 : 1)); }

  /** Host only: line everyone up and send the plan. Free places are filled by computer drivers. */
  launch() {
    if (!this.isHost) return; const P = [...this.info.values()].filter((i) => i.named).slice(0, GRID), g = P.map((i) => [i.peer, i.car, i.paint]), used = new Set(g.map((c) => c[2])), free = PAINTS.map((_, i) => i).filter((i) => !used.has(i)), first = (Math.random() * AI_NAMES.length) | 0;
    for (let i = 0; this.cfg.b && g.length < GRID; i++) g.push([(first + i) % AI_NAMES.length, (i + P.length) % CARS.length, free.length ? free[i % free.length] : i % PAINTS.length]);
    for (let i = g.length - 1; i > 0; i--) { const j = (Math.random() * (i + 1)) | 0; [g[i], g[j]] = [g[j], g[i]]; }
    this.go = { id: 1 + ((Math.random() * 1e9) | 0), seed: (Math.random() * 1e9) | 0, ...this.cfg, g }; this.send({ go: this.go, st: null }); this.cb.start(this.go);
  }
  /** Host only: the race is over, everybody back to the lobby. */
  finishAll() { this.go = null; this.race = null; this.set({ r: 0, rd: 0 }); this.send({ s: null, e: null, fin: null, ...(this.isHost ? { go: null, st: null } : {}) }); this.ev = []; }
  waiting() { if (!this.race) return 0; let n = 0; this.race.racers.forEach((v) => { if (v.peer && v.peer !== this.me && this.info.has(v.peer) && !v.finished && !v.away) n++; }); return n; }

  /* ------------------------------------------------------------ racing */
  grid(go) { return go.g.map(([who, car, paint]) => { const human = typeof who === 'string', I = human && this.info.get(who); return { name: human ? (who === this.me ? this.mine.n : I ? I.name : 'PLAYER') : AI_NAMES[who], car, paint: PAINTS[paint], me: who === this.me, peer: human ? who : null }; }); }
  begin(race) {
    this.race = race; this.acc = 0; this.t0 = sec(); this.fin = []; this.ev = []; this.named = false; for (const v of race.racers) v.net = { on: false, since: 0, x: v.x, z: v.z, yaw: v.yaw, vx: 0, vz: 0, yr: 0, st: 0, hop: 0, flip: 0, prog: v.prog };
    for (const I of this.info.values()) { I.seen = this._last(I); I.off = null; } this._assign(); this.set({ rd: this.go.id }); this.send({ fin: null, e: null }); this._host();
  }
  _last(I) { const e = I.raw && I.raw.e; let m = -1; if (Array.isArray(e)) for (const q of e) if (Array.isArray(q)) m = Math.max(m, num(q[0], 0, 1e9, -1)); return m; }
  owner(v) { return v.peer && this.info.has(v.peer) ? v.peer : this.host; }
  _assign() { for (const v of this.race.racers) { const o = this.owner(v), mine = o === this.me; if (v.remote === mine) { v.remote = !mine; if (mine && !v.me) { v.away = false; v.human = false; v.baseSkill = this.race.diff.skill; v.locked = this.race.state === 'countdown'; if (v.net.on) { v.health = Math.max(v.health, 20); if (v.wreckT > 0) v.wreckT = 0.6; } } } } }

  /** Once per frame: start the race when everyone has loaded, and send out our cars 20 times a second. */
  tick(dt, race) {
    if (!this.r || !this.go || this.race !== race) return;
    if (race.hold && this.isHost) { let all = true; for (const v of race.racers) if (v.peer && v.peer !== this.me) { const I = this.info.get(v.peer); if (I && I.rd !== this.go.id) all = false; } if (all || sec() - this.t0 > 25) { race.hold = false; this.send({ st: this.go.id }); } }
    this.acc += dt; if (this.acc < 1 / HZ) return; this.acc = Math.min(this.acc - 1 / HZ, 1 / HZ); const s = [++this.sq || (this.sq = 1), Math.round(performance.now()) % 1e9], R = Math.round;
    race.racers.forEach((v, i) => { if (v.remote) return; const fl = (v.nitroOn ? 1 : 0) + (v.shieldT > 0 ? 2 : 0) + (v.wreckT > 0 ? 4 : 0) + (v.zapT > 0 ? 8 : 0) + (v.input.brake > 0.5 ? 16 : 0); s.push([i, R(v.x * 20), R(v.z * 20), R(v.yaw * 1000) % 6283, R(v.vx * 10), R(v.vz * 10), R(v.yawRate * 100), R(v.steer * 100), fl, R(v.health), R(v.hop * 50), R(v.flip * 100), R(v.prog)]); }); this.send({ s });
  }
  _event(e) { this.ev.push([++this.seq, ...e]); if (this.ev.length > 14) this.ev.shift(); this.send({ e: this.ev }); }
  fired(v, it, back, pts, aim) { this._event([1, v.index, KEYS.indexOf(it), back === true ? 1 : back === 'ahead' ? 2 : 0, pts ? pts.flatMap((p) => [Math.round(p[0]), Math.round(p[1] * 10)]) : 0, aim ? aim.index : -1]); }
  wrecked(v, by) { this._event([2, v.index, by ? by.index : -1]); }
  finished(v) { this.fin.push([v.index, Math.round(v.finishTime * 1000), isFinite(v.bestLap) ? Math.round(v.bestLap * 1000) : 0]); this.send({ fin: this.fin }); }

  _hear(I) {
    const R = this.race, q = I.raw; if (!R || !Array.isArray(q.s) && !Array.isArray(q.e) && !Array.isArray(q.fin)) return; const own = (i) => { const v = R.racers[i]; return v && v.remote && this.owner(v) === I.peer ? v : null; };
    if (Array.isArray(q.s) && q.s[0] !== I.sseq && q.rd === this.go.id) {
      I.sseq = q.s[0]; const t = num(q.s[1], 0, 1e9) / 1000, lag = sec() - t; I.off = I.off === null || lag < I.off || lag > I.off + 3 ? lag : Math.min(I.off + 0.004, lag); const age = clamp(lag - I.off + LAG, 0, 0.5);
      for (let k = 2; k < Math.min(q.s.length, 2 + GRID); k++) {
        const a = q.s[k]; if (!Array.isArray(a)) continue; const v = own(int(a[0], 0, GRID)); if (!v) continue; const n = v.net, yr = num(a[6], -900, 900) / 100; n.vx = num(a[4], -1500, 1500) / 10; n.vz = num(a[5], -1500, 1500) / 10; n.yaw = num(a[3], -6300, 6300) / 1000 + yr * age; n.yr = yr;
        n.x = num(a[1], -2e5, 2e5) / 20 + n.vx * age; n.z = num(a[2], -2e5, 2e5) / 20 + n.vz * age; n.st = num(a[7], -100, 100) / 100; n.fl = int(a[8], 0, 31); n.hp = num(a[9], 0, 100); n.hop = num(a[10], 0, 500) / 50; n.flip = num(a[11], -1500, 1500) / 100; n.prog = num(a[12], -2000, 1e6); n.since = 0; n.on = true;
      }
    }
    if (Array.isArray(q.e)) for (const e of q.e.slice(-14)) {
      if (!Array.isArray(e) || !(num(e[0], 0, 1e9, -1) > I.seen)) continue; I.seen = e[0]; const v = own(int(e[2], 0, GRID)); if (!v) continue;
      if (e[1] === 1) { const it = KEYS[int(e[3], 0, KEYS.length - 1)], b = e[4], L = R.track.length; let pts = null; if (Array.isArray(e[5])) { pts = []; for (let i = 0; i + 1 < Math.min(e[5].length, 6); i += 2) pts.push([num(e[5][i], 0, L - 1), num(e[5][i + 1], -120, 120) / 10]); } v.items[0] = it; v.sel = 0; R.combat.use(v, b === 1 ? true : b === 2 ? 'ahead' : false, { pts: it === 'shock' ? pts || [] : null, target: R.racers[int(e[6], -1, GRID, -1)] || null }); v.items[0] = null; }
      else if (e[1] === 2) { v.wreckT = 2.5; R.explode(v.x, v.y + 0.6, v.z, 1.15, v.vx * 0.55, v.vz * 0.55); const by = R.racers[int(e[3], -1, GRID, -1)]; if (by) { by.wrecks++; if (by.me) R.combat.fans(500, 'WRECKED ' + v.name); } }
    }
    if (Array.isArray(q.fin) && q.rd === this.go.id) for (const f of q.fin.slice(0, GRID)) { if (!Array.isArray(f)) continue; const v = own(int(f[0], 0, GRID)); if (!v || v.finished) continue; v.finished = true; v.finishTime = num(f[1], 0, 1e8) / 1000; if (f[2]) v.bestLap = num(f[2], 1, 1e8) / 1000; if (v.peer) this.cb.note(v.name + ' FINISHED'); }
  }

  /** Move a car that is driven on another computer: carry on from its last known position and glide out the difference. */
  move(v, h, tr) {
    const n = v.net; n.since += h; const fade = n.since > 0.6 ? Math.exp(-(n.since - 0.6) * 2.5) : 1, L = tr.length; v.away = n.on && n.since > 3; if (v.hitCooldown > 0) v.hitCooldown -= h;
    const turn = n.yr * h * (n.since > 0.4 ? 0 : 1), c = Math.cos(turn), s = Math.sin(turn), vx = n.vx * c + n.vz * s, vz = n.vz * c - n.vx * s; n.vx = vx; n.vz = vz; n.yaw += turn; n.x += vx * fade * h; n.z += vz * fade * h;
    const ex = n.x - v.x, ez = n.z - v.z, jump = ex * ex + ez * ez > 400, k = 1 - Math.exp(-9 * h), v0 = v.vF; if (jump) { v.x = n.x; v.z = n.z; v.yaw = n.yaw; v.idx = Math.floor((((n.prog % L) + L) % L) / tr.ds) % tr.N; } else { v.x += vx * fade * h + (ex - vx * fade * h) * k; v.z += vz * fade * h + (ez - vz * fade * h) * k; v.yaw += turn + wrapAngle(n.yaw - v.yaw - turn) * (1 - Math.exp(-12 * h)); }
    v.vx = vx * fade; v.vz = vz * fade; v.yawRate = n.yr; v.fx = Math.sin(v.yaw); v.fz = Math.cos(v.yaw); v.vF = v.speed = v.vx * v.fx + v.vz * v.fz; v.vR = -v.vx * v.fz + v.vz * v.fx; v.kmh = Math.hypot(v.vx, v.vz) * 3.6; v.accelSm = damp(v.accelSm, clamp((v.vF - v0) / h, -30, 30), 4, h);
    tr.locate(v.x, v.z, v.idx, _l); if (Math.abs(_l.d) > tr.limit) { const o = _l.d - Math.sign(_l.d) * tr.limit; v.x -= _l.rx * o; v.z -= _l.rz * o; _l.d -= o; } v.idx = _l.idx; v.s = v.lastS = _l.s; v.d = _l.d; v.y = _l.y; v.relYaw = wrapAngle(v.yaw - _l.psi); if (n.on) v.prog = _l.s + L * Math.round((n.prog - _l.s) / L); n.prog += v.kmh / 3.6 * h * Math.cos(v.relYaw);
    v.pitch = damp(v.pitch, -Math.asin(clamp(_l.slope, -0.5, 0.5)) * Math.cos(v.relYaw), 8, h); v.bodyRoll = damp(v.bodyRoll, clamp(n.yr * Math.min(Math.abs(v.vF), 70) * 0.0011, -0.075, 0.075), 7, h); v.bodyPitch = damp(v.bodyPitch, clamp(-v.accelSm * 0.0042, -0.05, 0.05), 6, h); v.wheelAngle += (v.vF / 0.36) * h; v.steer = damp(v.steer, n.st, 12, h); v.steerVis = v.steer;
    v.hop = damp(v.hop, n.hop, 16, h); if (n.hop === 0 && v.hop < 0.04) v.hop = 0; v.flip = Math.abs(n.flip - v.flip) > 3.5 || n.flip === 0 ? n.flip : damp(v.flip, n.flip, 16, h);
    const f = n.fl || 0; v.nitroOn = !!(f & 1); v.shieldT = f & 2 ? 1 : 0; if (n.on) v.wreckT = f & 4 ? 1 : Math.max(0, n.since < 0.3 && v.wreckT > 1 ? v.wreckT - h * 4 : 0); v.zapT = f & 8 ? 0.3 : 0; v.input.brake = f & 16 ? 1 : 0; if (n.hp !== undefined) v.health = n.hp; v.slip = Math.abs(v.vR); v.drifting = v.slip > 5.5 && v.kmh > 86; v.wrongWay = false;
  }
}
