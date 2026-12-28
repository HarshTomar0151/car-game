// AI driver: pure pursuit on a lateral line, corner-speed braking, lane changes around hazards, item usage.
import { clamp, damp, wrapAngle } from './util.js';

const OFFS = [-8, -4, 0, 4, 8];

export class AIDriver {
  constructor(v, track, skill, rand) {
    this.v = v; this.track = track; this.skill = skill; this.rand = rand;
    this.lineOff = (rand() - 0.5) * 12; this.dTarget = this.lineOff; this.dGoal = this.lineOff;
    this.holdT = 0; this.itemT = 2 + rand() * 4; this.nitroPlan = 0; this.nitroCool = 4 + rand() * 6;
    this.blockedSpeed = 1e9;
  }

  update(dt, race) {
    const v = this.v, tr = this.track, N = tr.N, ds = tr.ds, L = tr.length, inp = v.input;
    const sp = Math.hypot(v.vx, v.vz);
    const topV = (v.cfg.topKmh / 3.6) * v.speedMul;

    // ---- hazard scan (cars, traffic, obstacles) -> choose a free lateral target
    const scan = 22 + sp * 0.75;
    let blocked = false, hazSpeed = 1e9; const used = [false, false, false, false, false];
    const check = (hs, hd, hspeed, hr) => {
      let rel = hs - v.s; rel = ((rel % L) + L) % L;
      if (rel < 3 || rel > scan) return;
      for (let k = 0; k < 5; k++) if (Math.abs(hd - OFFS[k]) < 3.3 + hr) used[k] = true;
      if (Math.abs(hd - this.dTarget) < 3.3 + hr) { blocked = true; if (hspeed < hazSpeed) hazSpeed = hspeed; }
    };
    for (const o of race.racers) if (o !== v) { const os = Math.hypot(o.vx, o.vz), gap = (((o.s - v.s) % L) + L) % L; if (gap < 9 + Math.max(sp - os, 0) * 1.6) check(o.s, o.d, os, -0.6); }
    for (const t of race.traffic.cars) if (t.state === 0) check(t.s, t.d, t.speed, 0.4);
    for (const ob of race.obstacles.list) if (ob.active && !ob.knocked) check(ob.s, ob.d, 0, ob.r * 0.4);
    for (const m of race.combat.mines) if (!m.fly && m.owner !== v) check(m.s, m.d, 0, 0.2);
    for (const f of race.combat.fields) if (!f.hit.has(v)) check(f.s, f.d, 0, 1.6);
    this.holdT -= dt;
    if (blocked && this.holdT <= 0) {
      let best = -1, bestCost = 1e9;
      for (let k = 0; k < 5; k++) { if (used[k]) continue; const c = Math.abs(OFFS[k] - this.lineOff) + Math.abs(OFFS[k] - v.d) * 0.6; if (c < bestCost) { bestCost = c; best = k; } }
      if (best >= 0) { this.dGoal = OFFS[best]; this.holdT = 0.9 + this.rand() * 0.6; }
    } else if (!blocked && this.holdT <= 0) {
      let free = true; for (const k of [0, 1, 2, 3, 4]) if (used[k] && Math.abs(OFFS[k] - this.lineOff) < 2) free = false;
      let goal = this.lineOff;
      if (v.items.includes(null)) { let bd = 9; for (const p of race.pickups) { if (!p.active || p.type === 'nitro' && v.nitro > 80) continue; const gap = (((p.s - v.s) % L) + L) % L; if (gap < 14 || gap > 80) continue; const c = Math.abs(p.d - v.d) + gap * 0.02; if (c < bd) { bd = c; goal = p.d; free = true; } } }
      if (free) this.dGoal = goal;
    }
    this.dTarget = damp(this.dTarget, this.dGoal, 2.6, dt);
    this.blockedSpeed = blocked && this.holdT > 0.2 ? hazSpeed : 1e9;

    // ---- steering
    const look = 11 + sp * 0.42, li = (v.idx + Math.max(2, Math.round(look / ds))) % N;
    const tx = tr.px[li] + tr.rx[li] * this.dTarget, tz = tr.pz[li] + tr.rz[li] * this.dTarget;
    const err = wrapAngle(Math.atan2(tx - v.x, tz - v.z) - v.yaw);
    inp.steer = clamp(err * 2.3, -1, 1);

    // ---- speed plan
    let target = topV * this.skill;
    const steps = Math.ceil((sp * sp) / (2 * 20) / ds) + 6;
    for (let k = 0; k <= steps; k += 2) {
      const dist = k * ds, corner = tr.vmax[(v.idx + k) % N] * (0.93 + this.skill * 0.07);
      const allowed = Math.sqrt(corner * corner + 2 * 24 * dist);
      if (allowed < target) target = allowed;
    }
    if (this.blockedSpeed < 1e8) target = Math.min(target, Math.max(this.blockedSpeed - 0.5, 16));
    if (v.stunT > 0) target *= 0.5;
    const diff = target - sp;
    inp.throttle = clamp(diff / 5 + 0.25, 0, 1);
    inp.brake = diff < -3 ? clamp(-diff / 12, 0, 1) : 0;
    if (diff < -3) inp.throttle = 0;

    // ---- nitro on clear straights
    this.nitroCool -= dt;
    if (!inp.nitro && this.nitroCool <= 0 && v.nitro > 40 && !v.locked) {
      let clear = true; for (let k = 4; k < 70; k += 6) if (tr.vmax[(v.idx + k) % N] < topV * 0.82) { clear = false; break; }
      if (clear && !blocked) { inp.nitro = true; this.nitroPlan = 1.4 + this.rand() * 1.8; }
    }
    if (inp.nitro) { this.nitroPlan -= dt; if (this.nitroPlan <= 0 || v.nitro < 6 || blocked) { inp.nitro = false; this.nitroCool = 3 + this.rand() * 6; } }

    // ---- power-ups: look through the slots for one that helps right now
    this.itemT -= dt;
    if (this.itemT <= 0 && v.wreckT <= 0) {
      this.itemT = 0.5 + this.rand() * 0.5; const C = race.combat, ag = race.diff.aggro, fair = (o) => o && (!o.human || this.rand() < ag * 0.7);
      for (let i = 0; i < 3; i++) {
        const it = v.items[i]; if (!it) continue; let use = false, back = false;
        if (it === 'seeker') { const t = C.target(v, 1, 150); use = fair(t) && this.rand() < 0.6; if (!t && fair(C.target(v, -1, 60))) { use = this.rand() < 0.3; back = true; } }
        else if (it === 'bolt') { const t = C.target(v, 1, 60); use = !!t && Math.abs(t.d - v.d) < 1.6 && fair(t); }
        else if (it === 'mine') { const t = C.target(v, -1, 34); use = fair(t) && Math.abs(t.d - v.d) < 3.5; }
        else if (it === 'blast') use = race.racersNear(v, 12) > 0 && this.rand() < 0.5;
        else if (it === 'shock') use = v.rank > 1 && this.rand() < 0.2;
        else if (it === 'shield') use = C.shots.some((b) => b.target === v) ? this.rand() < 0.5 : v.health < 40 && this.rand() < 0.3;
        else if (it === 'repair') use = v.health < 50;
        if (use) { v.sel = i; race.useItem(v, back); this.itemT = 1.6 + this.rand() * 2.6; break; }
      }
    }
    if (v.stuckT > 2.5 || v.wrongWay) { v.wrongT = (v.wrongT || 0) + dt; if (v.wrongT > 2.5 || v.stuckT > 2.5) { v.respawn(tr); v.wrongT = 0; } } else v.wrongT = 0;
  }
}
