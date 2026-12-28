// Arcade vehicle physics shared by the player and the AI (the controller just writes `input`).
import { clamp, damp, wrapAngle } from './util.js';

const _loc = {};

export class Vehicle {
  constructor(cfg, { name, isPlayer = false, index = 0, color = 0xffffff } = {}) {
    this.cfg = cfg; this.name = name; this.isPlayer = isPlayer; this.index = index; this.color = color; this.me = 0; this.human = false; this.remote = false; this.away = false;
    this.x = 0; this.y = 0; this.z = 0; this.yaw = 0; this.vx = 0; this.vz = 0;
    this.speed = 0; this.vF = 0; this.vR = 0; this.yawRate = 0; this.steer = 0; this.steerVis = 0;
    this.pitch = 0; this.roll = 0; this.bodyPitch = 0; this.bodyRoll = 0; this.wheelAngle = 0;
    this.nitro = 35; this.nitroOn = false; this.shieldT = 0; this.stunT = 0; this.spinT = 0; this.spinDir = 1; this.zapT = 0;
    this.drifting = false; this.driftT = 0; this.slip = 0;
    this.items = [null, null, null]; this.sel = 0; this.health = 100; this.wreckT = 0; this.hop = 0; this.hopV = 0; this.flip = 0; this.flipV = 0; this.draft = 0; this.fans = 0; this.wrecks = 0; this.lastHitBy = null; this.locked = true; this.speedMul = 1; this.mass = cfg.mass; this.radius = 1.05;
    this.idx = 0; this.s = 0; this.d = 0; this.lastS = 0; this.prog = 0; this.lap = 0; this.relYaw = 0; this.wrongWay = false; this.wrongT = 0;
    this.finished = false; this.finishTime = 0; this.lapStart = 0; this.lapTimes = []; this.bestLap = Infinity; this.rank = 1;
    this.wallHit = 0; this.scrape = false; this.accelSm = 0;
    this.input = { throttle: 0, brake: 0, steer: 0, nitro: false };
    this.kmh = 0; this.fx = 0; this.fz = 1; this.stuckT = 0; this.autopilot = false; this.hitCooldown = 0;
  }

  get item() { return this.items[this.sel]; }
  addItem(t) { let i = this.items[this.sel] ? this.items.indexOf(null) : this.sel; if (i < 0) return false; this.items[i] = t; if (!this.items[this.sel]) this.sel = i; return true; }
  spendItem() { this.items[this.sel] = null; for (let k = 1; k < 3; k++) { const j = (this.sel + k) % 3; if (this.items[j]) { this.sel = j; break; } } }
  cycleItem() { for (let k = 1; k < 3; k++) { const j = (this.sel + k) % 3; if (this.items[j]) { this.sel = j; return true; } } return false; }
  /** Throw the car into the air with a roll (hits, blasts, wrecks). */
  toss(up, turns) { if (this.hop > 0.4) return; this.hopV = up; this.hop = 0.01; const t = (2 * up) / 17; this.flipV = (turns * Math.PI * 2) / t; this.flip = 0; }

  /** Put the car on the track at (s, d) facing down the road. */
  place(track, s, d, progOffset) {
    const o = track.posAt(s, d, {});
    this.x = o.x; this.z = o.z; this.y = o.y; this.yaw = o.psi; this.vx = this.vz = 0; this.speed = this.vF = this.vR = 0; this.yawRate = 0; this.steer = 0;
    this.idx = o.idx; track.locate(this.x, this.z, this.idx, _loc);
    this.s = _loc.s; this.lastS = this.s; this.d = _loc.d; this.prog = progOffset; this.lap = Math.floor(progOffset / track.length);
    this.pitch = this.bodyPitch = this.bodyRoll = 0;
  }

  update(dt, track) {
    const inp = this.input, cfg = this.cfg, L = track.length;
    if (this.shieldT > 0) this.shieldT -= dt;
    if (this.stunT > 0) this.stunT -= dt;
    if (this.zapT > 0) this.zapT -= dt;
    if (this.hitCooldown > 0) this.hitCooldown -= dt;
    if (this.hop > 0 || this.hopV > 0) { this.hopV -= 17 * dt; this.hop += this.hopV * dt; this.flip += this.flipV * dt; if (this.hop <= 0) { this.hop = this.hopV = this.flip = this.flipV = 0; this.landed = true; } }
    const wrecked = this.wreckT > 0;

    // ---- steering / yaw
    let fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
    const vF0 = this.vx * fx + this.vz * fz, sp = Math.abs(vF0);
    const target = this.locked || wrecked ? 0 : inp.steer;
    this.steer = damp(this.steer, target, Math.abs(target) > Math.abs(this.steer) ? 9 : 13, dt);
    this.steerVis = damp(this.steerVis, this.steer, 14, dt);
    const stunned = this.stunT > 0, braking = inp.brake > 0 && !this.locked;
    const hand = braking && sp > 22 && Math.abs(this.steer) > 0.3;
    const steerLoad = Math.abs(this.steer) * clamp((sp - 26) / 42, 0, 1);
    let wt = this.steer * cfg.handling * (clamp(sp / 9, 0, 1) / (1 + (sp / 60) * (sp / 60))) * (vF0 < -0.5 ? -1 : 1);
    if (hand || steerLoad > 0.6) wt *= 1.2;
    this.yawRate = damp(this.yawRate, wt, 9, dt);
    if (this.spinT > 0) { this.spinT -= dt; this.yawRate = this.spinDir * 8.5 * clamp(this.spinT / 0.8, 0.2, 1); }
    this.yaw += this.yawRate * dt;

    // ---- velocity in the new heading frame (slip appears because the velocity vector lags the heading)
    fx = Math.sin(this.yaw); fz = Math.cos(this.yaw); this.fx = fx; this.fz = fz;
    const rx = -fz, rz = fx;
    let vF = this.vx * fx + this.vz * fz, vR = this.vx * rx + this.vz * rz;

    const vmaxBase = (cfg.topKmh / 3.6) * this.speedMul * (1 + 0.07 * this.draft);
    const nitroOn = !this.locked && !wrecked && inp.nitro && this.nitro > 0.5 && !stunned && this.spinT <= 0;
    this.nitroOn = nitroOn;
    const vmax = vmaxBase * (nitroOn ? 1.27 : 1);
    let a = 0;
    const thr = this.locked || wrecked ? 0 : stunned ? inp.throttle * 0.15 : inp.throttle;
    if (thr > 0) {
      if (vF < -1) a = 26 * thr;
      else { const k = clamp(vF / vmax, 0, 1.3); a = cfg.accel * thr * Math.max(0, 1 - k * k); }
    }
    if (nitroOn) { const k = clamp(vF / vmax, 0, 1.3); a += 15 * cfg.nitro * Math.max(0.15, 1 - k * k); }
    if (braking) { if (vF > 1.5) a -= 32 * inp.brake; else a -= 11 * inp.brake * (vF < -13 ? 0 : 1); }
    if (thr === 0 && !braking) a -= (vF > 0 ? 1 : -1) * Math.min(Math.abs(vF) * 6, 2.4) + vF * 0.045;
    if (this.locked) a = -vF * 8; else if (wrecked) a = -vF * 0.9; else if (this.draft > 0.3 && vF > 0) a += 2.6 * this.draft;
    a -= 0.00055 * vF * Math.abs(vF);
    vF += a * dt;
    this.accelSm = damp(this.accelSm, a, 6, dt);

    // ---- lateral grip (lower while hard-cornering at speed or handbraking => controllable drift)
    let grip = 7.4 * cfg.grip * (1 - 0.55 * steerLoad);
    if (hand) grip *= 0.42;
    if (stunned) grip *= 0.6;
    const slipAmt = Math.abs(vR);
    vR *= Math.exp(-grip * dt);
    vF -= (vF > 0 ? 1 : -1) * Math.min(slipAmt, 20) * 0.16 * dt * (vF > 0 || vF < 0 ? 1 : 0); // scrub
    this.drifting = slipAmt > 5.5 && sp > 24;
    this.slip = slipAmt;
    if (this.drifting) { this.driftT += dt; this.nitro = Math.min(100, this.nitro + (this.human ? 7 : 4) * dt * clamp(slipAmt / 12, 0.5, 1.5)); } else this.driftT = Math.max(0, this.driftT - dt * 2);
    if (nitroOn) { this.nitro = Math.max(0, this.nitro - 27 * dt); }

    this.vx = fx * vF + rx * vR; this.vz = fz * vF + rz * vR;
    this.vF = vF; this.vR = vR; this.speed = vF; this.kmh = Math.hypot(this.vx, this.vz) * 3.6;

    // ---- integrate + track projection
    this.x += this.vx * dt; this.z += this.vz * dt;
    track.locate(this.x, this.z, this.idx, _loc);
    let d = _loc.d; const lim = track.limit; this.scrape = false;
    if (Math.abs(d) > lim) {
      const side = d > 0 ? 1 : -1, pen = Math.abs(d) - lim;
      this.x -= _loc.rx * side * pen; this.z -= _loc.rz * side * pen;
      const vn = (this.vx * _loc.rx + this.vz * _loc.rz) * side;
      const spd = Math.hypot(this.vx, this.vz) + 0.01;
      if (vn > 0.5) {
        const sinA = clamp(vn / spd, 0, 1);
        this.vx -= (1.2) * vn * _loc.rx * side; this.vz -= (1.2) * vn * _loc.rz * side;
        const loss = 1 - clamp(0.02 + sinA * 0.55, 0, 0.6) * (this.shieldT > 0 ? 0.4 : 1);
        this.vx *= loss; this.vz *= loss;
        this.yaw += wrapAngle(_loc.psi - this.yaw) * clamp(sinA * 1.6, 0.05, 0.55);
        this.wallHit = Math.max(this.wallHit, vn);
      } else { this.vx *= 1 - 0.55 * dt; this.vz *= 1 - 0.55 * dt; }
      this.scrape = spd > 8;
      d = side * lim;
    }
    this.d = d; this.idx = _loc.idx;
    // lap progress
    let dsN = _loc.s - this.lastS; if (dsN < -L / 2) dsN += L; else if (dsN > L / 2) dsN -= L;
    this.prog += dsN; this.lastS = _loc.s; this.s = _loc.s;
    this.y = _loc.y;
    this.relYaw = wrapAngle(this.yaw - _loc.psi);
    const slope = Math.asin(clamp(_loc.slope, -0.5, 0.5));
    this.pitch = damp(this.pitch, -slope * Math.cos(this.relYaw), 8, dt);
    this.roll = 0;
    this.bodyRoll = damp(this.bodyRoll, clamp(this.yawRate * Math.min(sp, 70) * 0.0011, -0.075, 0.075), 7, dt);
    this.bodyPitch = damp(this.bodyPitch, clamp(-this.accelSm * 0.0042, -0.05, 0.05), 6, dt);
    this.wheelAngle += (vF / 0.36) * dt;
    this.wrongWay = Math.abs(this.relYaw) > 2.0 && this.kmh > 15;
    // stuck detection (used for auto respawn)
    this.stuckT = this.kmh < 6 && !this.locked && !wrecked && (inp.throttle > 0 || !this.human) ? this.stuckT + dt : 0;
  }

  /** Reset onto the centre line facing forward (stuck / wrong way). */
  respawn(track) {
    const o = track.posAt(this.s, 0, {});
    this.x = o.x; this.z = o.z; this.y = o.y; this.yaw = o.psi; this.vx = this.vz = 0; this.yawRate = 0; this.spinT = 0; this.stunT = 0; this.stuckT = 0;
    this.hop = this.hopV = this.flip = this.flipV = 0; this.idx = o.idx; track.locate(this.x, this.z, this.idx, _loc); this.lastS = _loc.s; this.shieldT = Math.max(this.shieldT, 2.5);
  }
}
