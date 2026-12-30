// Time rewind: a rolling recording of the whole race (cars, traffic, obstacles, pick-ups) that can be played backwards and resumed from.
import { clamp, lerp, wrapAngle } from './util.js';
import { ITEMS } from './config.js';

const CONT = ['x', 'y', 'z', 'vx', 'vz', 'hop', 'flip', 'pitch', 'bodyPitch', 'bodyRoll', 'steerVis', 'wheelAngle', 'kmh', 'prog', 'd', 'nitro', 'health'];   // blended between two recorded moments
const STEP = ['yaw', 'vF', 'vR', 'speed', 'yawRate', 'steer', 'hopV', 'flipV', 'stunT', 'spinT', 'spinDir', 'zapT', 'shieldT', 'wreckT', 's', 'lastS', 'relYaw', 'fx', 'fz', 'accelSm', 'draft', 'idx', 'lap', 'sel', 'finishTime', 'driftT', 'slip', 'lapStart'];
const TRAF = ['x', 'y', 'z', 'yaw', 's', 'd', 'lane', 'speed', 'state', 'vx', 'vz', 'h', 'vy', 'roll', 'pitch', 'vRoll', 'vPitch', 'burn', 't', 'spin', 'fuse'];
const OBST = ['x', 'z', 'h', 'yaw', 'tilt', 'vx', 'vz', 'vy', 'spin', 'vTilt', 't'];
const KEYS = Object.keys(ITEMS), RV = CONT.length + STEP.length + 5, HZ = 30, KEEP = 6.5, USE = 5;

export class Rewind {
  constructor(race) {
    this.race = race; this.charges = 3; this.on = false; this.acc = 0; this.frames = []; this.head = 0; this.back = 0; this.slow = 0; this.k = 0; this.used = 0;
    this.size = 2 + race.racers.length * RV + race.traffic.cars.length * (TRAF.length + 2) + race.obstacles.list.length * (OBST.length + 1) + race.pickups.length * 2;
  }
  get seconds() { return this.frames.length / HZ; }
  get ready() { return !this.on && this.charges > 0 && this.seconds > 1 && this.race.state === 'racing' && !this.race.player.finished; }

  record(dt) {
    this.acc += dt; if (this.acc < 1 / HZ) return; this.acc = Math.min(this.acc - 1 / HZ, 1 / HZ);
    const max = Math.round(KEEP * HZ), a = this.frames.length >= max ? this.frames.shift() : new Float32Array(this.size), R = this.race; let i = 0;
    a[i++] = R.raceTime; a[i++] = R.finishTimer;
    for (const v of R.racers) { for (const k of CONT) a[i++] = v[k]; for (const k of STEP) a[i++] = v[k]; for (let j = 0; j < 3; j++) a[i++] = v.items[j] ? KEYS.indexOf(v.items[j]) : -1; a[i++] = v.finished ? 1 : 0; a[i++] = v.nitroOn ? 1 : 0; }
    for (const t of R.traffic.cars) { for (const k of TRAF) a[i++] = t[k] || 0; a[i++] = t.boom ? 1 : 0; a[i++] = t.charred ? 1 : 0; }
    for (const o of R.obstacles.list) { for (const k of OBST) a[i++] = o[k]; a[i++] = (o.active ? 1 : 0) + (o.knocked ? 2 : 0) + (o.gone ? 4 : 0); }
    for (const p of R.pickups) { a[i++] = p.active ? 1 : 0; a[i++] = p.timer; }
    this.frames.push(a);
  }

  start() { if (!this.ready) return false; this.on = true; this.charges--; this.back = 0; this.used++; this.race.flash = 0; this.race.shake = 0; const C = this.race.combat; C.shots.length = C.volleys.length = 0; C.warn = 0; return true; }

  /** One displayed frame of going backwards. Speeds up as the button is held. */
  play(dt) {
    this.k = Math.min(1, this.k + dt * 5); const lim = Math.min(USE, this.seconds - 0.1); this.back = Math.min(lim, this.back + dt * (0.8 + Math.min(this.back, 1.4) * 0.75)); const pos = clamp(this.frames.length - 1 - this.back * HZ, 0, this.frames.length - 1); this._apply(pos); return this.back >= lim;
  }
  _apply(pos) {
    const F = this.frames, a = F[Math.floor(pos)], b = F[Math.min(F.length - 1, Math.floor(pos) + 1)], k = pos - Math.floor(pos), N = k < 0.5 ? a : b, R = this.race; let i = 0; if (!a) return;
    R.raceTime = lerp(a[i], b[i], k); i++; R.finishTimer = a[i++];
    for (const v of R.racers) {
      const far = Math.abs(a[i] - b[i]) + Math.abs(a[i + 2] - b[i + 2]) > 14; for (const q of CONT) { v[q] = far ? N[i] : lerp(a[i], b[i], k); i++; }
      const y0 = a[i], y1 = b[i]; for (const q of STEP) v[q] = N[i++]; v.yaw = far ? v.yaw : y0 + wrapAngle(y1 - y0) * k; v.fx = Math.sin(v.yaw); v.fz = Math.cos(v.yaw); v.idx = Math.round(v.idx); v.sel = Math.round(v.sel);
      for (let j = 0; j < 3; j++) { const q = N[i++]; v.items[j] = q < 0 ? null : KEYS[Math.round(q)]; } v.finished = N[i++] > 0.5; v.nitroOn = N[i++] > 0.5; v.wallHit = 0; v.scrape = false; v.landed = false; v.drifting = false;
    }
    for (const t of R.traffic.cars) {
      const far = Math.abs(a[i] - b[i]) + Math.abs(a[i + 2] - b[i + 2]) > 14, i0 = i; for (const q of TRAF) t[q] = N[i++]; if (!far) { t.x = lerp(a[i0], b[i0], k); t.z = lerp(a[i0 + 2], b[i0 + 2], k); t.h = lerp(a[i0 + 11], b[i0 + 11], k); } t.lane = Math.round(t.lane); t.state = Math.round(t.state);
      t.boom = N[i++] > 0.5; const ch = N[i++] > 0.5; if (!ch && t.charred) t.col.setRGB(0.24, 0.24, 0.25); t.charred = ch;
    }
    for (const o of R.obstacles.list) { for (const q of OBST) o[q] = N[i++]; const f = N[i++]; o.active = (f & 1) > 0; o.knocked = (f & 2) > 0; o.gone = (f & 4) > 0; } R.obstacles.dirty = true;
    R.pickups.forEach((p, j) => { const on = N[i++] > 0.5; if (on !== p.active) R.glow.setActive(j, on); p.active = on; p.timer = N[i++]; });
  }

  /** Let go: drop everything after this moment, tidy up and ease back into real time. */
  stop() {
    if (!this.on) return; this.on = false; this.slow = 1; const R = this.race, n = Math.max(1, Math.ceil(this.frames.length - this.back * HZ)); this.frames.length = n; this.acc = 0;
    for (const v of R.racers) { const laps = Math.max(0, v.lap); if (v.lapTimes.length > laps) { v.lapTimes.length = laps; v.bestLap = v.lapTimes.length ? Math.min(...v.lapTimes) : Infinity; } v.stuckT = v.wrongT = 0; v.lastHitBy = null; if (v.health <= 0 && v.wreckT <= 0) v.health = 1; }
    const C = R.combat; C.shots.length = C.volleys.length = 0; for (const L of [C.mines, C.fields]) for (let j = L.length - 1; j >= 0; j--) { L[j].t -= this.back; if (L[j].t < 0) L.splice(j, 1); } C.lastRank = 0; R._sort(); const p = R.player; p.shieldT = Math.max(p.shieldT, 0.8);
  }
  /** Time scale right after a rewind. */
  scale(dt) { this.k = this.on ? this.k : Math.max(0, this.k - dt * 3.5); if (this.slow <= 0) return 1; this.slow = Math.max(0, this.slow - dt * 1.25); return 1 - this.slow * 0.7; }
}
