// Power-up combat: three-slot inventory, homing shots, bolts, mines, electric fields, blasts, damage, wrecks and fan points.
import { THREE, clamp, damp, makeCanvas, canvasTexture, part, mergeGeos } from './util.js';
import { ITEMS } from './config.js';
import { G, lin, vcolor } from './materials.js';

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0), _o = {}, ZERO = new THREE.Matrix4().makeScale(0, 0, 0), _c = new THREE.Color();
const css = (h) => '#' + new THREE.Color(h).getHexString();
const HDR = {}; for (const k in ITEMS) HDR[k] = lin(ITEMS[k].color).multiplyScalar(6);

/* ------------------------------------------------------------------ icons: original glyphs in a rounded frame, 4 x 3 atlas (cell 8 = empty slot) */
let ATLAS = null;
function atlas() {
  if (ATLAS) return ATLAS; const [c, x] = makeCanvas(1024, 768); x.lineJoin = x.lineCap = 'round';
  const L = (...p) => { x.moveTo(p[0], p[1]); for (let i = 2; i < p.length; i += 2) x.lineTo(p[i], p[i + 1]); };
  const glyph = [
    () => { for (const o of [-34, 6, 46]) L(-40, o + 14, 0, o - 22, 40, o + 14); },
    () => { L(16, -62, -30, 8, 8, 8, -14, 62, 34, -12, -2, -12); x.closePath(); x.fillStyle = '#fff'; x.fill(); },
    () => { L(0, -60, 48, -42, 44, 14); x.quadraticCurveTo(30, 48, 0, 64); x.quadraticCurveTo(-30, 48, -44, 14); x.lineTo(-48, -42); x.closePath(); },
    () => { x.arc(0, 0, 13, 0, 7); x.moveTo(52, 0); x.arc(0, 0, 52, 0, 7); for (let a = 0; a < 6; a++) { const k = (a * Math.PI) / 3; L(Math.cos(k) * 26, Math.sin(k) * 26, Math.cos(k) * 40, Math.sin(k) * 40); } },
    () => { x.arc(0, 8, 32, 0, 7); for (const k of [-2.5, -1.57, -0.64, 0.4, 2.74]) L(Math.cos(k) * 34, 8 + Math.sin(k) * 34, Math.cos(k) * 56, 8 + Math.sin(k) * 56); },
    () => { x.arc(0, 0, 36, 0, 7); L(0, -62, 0, -20); L(0, 62, 0, 20); L(-62, 0, -20, 0); L(62, 0, 20, 0); },
    () => { for (const o of [-34, 0, 34]) { L(o, 44, o, -30); L(o - 13, -16, o, -36, o + 13, -16); } },
    () => { x.lineWidth = 26; L(0, -46, 0, 46); L(-46, 0, 46, 0); },
    () => {},
  ];
  glyph.forEach((g, i) => {
    x.save(); x.translate((i % 4) * 256 + 128, Math.floor(i / 4) * 256 + 128); x.strokeStyle = '#fff'; x.fillStyle = i === 8 ? 'rgba(255,255,255,.05)' : 'rgba(255,255,255,.16)'; x.lineWidth = i === 8 ? 6 : 12; if (i === 8) x.globalAlpha = 0.6;
    const r = 28, w = 100; x.beginPath(); x.moveTo(-w + r, -w); x.arcTo(w, -w, w, w, r); x.arcTo(w, w, -w, w, r); x.arcTo(-w, w, -w, -w, r); x.arcTo(-w, -w, w, -w, r); x.closePath(); x.fill(); x.stroke(); x.lineWidth = 17; x.beginPath(); g(); x.stroke(); x.restore();
  });
  ATLAS = canvasTexture(c, { repeat: false }); ATLAS.userData = { shared: true }; return ATLAS;
}
/** Camera-facing lit plates, used for pick-ups on the road and for the slots behind the player's car. */
export function plateMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: { tIcon: { value: atlas() }, uTime: G.uTime },
    vertexShader: 'attribute float aCell; varying vec2 vUv; varying vec3 vCol; void main(){ vUv=vec2((mod(aCell,4.)+uv.x)/4.,(2.-floor(aCell/4.)+uv.y)/3.); vCol=instanceColor; vec4 c=modelMatrix*instanceMatrix*vec4(0.,0.,0.,1.); float s=length(instanceMatrix[0].xyz); vec2 f=normalize(cameraPosition.xz-c.xz); vec3 r=vec3(f.y,0.,-f.x); gl_Position=projectionMatrix*viewMatrix*vec4(c.xyz+(r*position.x+vec3(0.,1.,0.)*position.y)*s,1.); }',
    fragmentShader: 'uniform sampler2D tIcon; uniform float uTime; varying vec2 vUv; varying vec3 vCol; void main(){ vec4 k=texture2D(tIcon,vUv); if(k.a<.02) discard; float l=smoothstep(.3,.9,k.a); gl_FragColor=vec4(mix(vCol*.9,vCol*2.6+min(vCol*4.,vec3(.9)),l)*(.92+.08*sin(uTime*5.)),k.a*(.55+.45*l)); }',
  });
}

export class Combat {
  constructor(race) {
    this.race = race; this.shots = []; this.mines = []; this.fields = []; this.volleys = []; this.warn = 0;
    const add = (geo, mat, n, cast) => { const im = new THREE.InstancedMesh(geo, mat, n); im.frustumCulled = false; im.castShadow = !!cast; for (let i = 0; i < n; i++) { im.setMatrixAt(i, ZERO); im.setColorAt(i, _c.setRGB(1, 1, 1)); } im.count = 0; race.group.add(im); return im; };
    this.orbs = add(new THREE.IcosahedronGeometry(1, 2), new THREE.MeshBasicMaterial({ color: 0xffffff }), 40); for (let i = 0; i < 40; i++) this.orbs.setColorAt(i, HDR.seeker);
    const K = 0x1d1e20, M = 0x4a4d52, mine = [part(new THREE.CylinderGeometry(0.62, 0.74, 0.2, 18), K, 0, 0.1, 0), part(new THREE.CylinderGeometry(0.4, 0.55, 0.16, 18), M, 0, 0.27, 0)]; for (let i = 0; i < 6; i++) { const a = (i * Math.PI) / 3; mine.push(part(new THREE.ConeGeometry(0.09, 0.34, 6), M, Math.cos(a) * 0.72, 0.24, Math.sin(a) * 0.72, 0, 0, -0.9 * Math.cos(a))); }
    this.mineIm = add(mergeGeos(mine), vcolor({ roughness: 0.4, metalness: 0.7 }), 28, true);
    this.domeIm = add(new THREE.SphereGeometry(1, 26, 12, 0, 6.2832, 0, 1.5708), new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, uniforms: { uTime: G.uTime },
      vertexShader: 'varying vec3 vN,vV,vP; void main(){ vec4 mv=viewMatrix*modelMatrix*instanceMatrix*vec4(position,1.); vN=normalize(mat3(viewMatrix)*mat3(instanceMatrix)*normal); vV=normalize(-mv.xyz); vP=position; gl_Position=projectionMatrix*mv; }',
      fragmentShader: 'uniform float uTime; varying vec3 vN,vV,vP; void main(){ float f=pow(1.-abs(dot(vN,vV)),2.2); float a=atan(vP.x,vP.z); float w=abs(sin(a*7.+sin(vP.y*16.+uTime*9.)*1.6+uTime*2.)); float arc=smoothstep(.10,.0,w)*(.4+.6*fract(sin(floor(uTime*18.)+floor(a*3.))*437.5)); gl_FragColor=vec4(vec3(2.6,2.0,.35)*(f*.8+.04)+vec3(5.,4.6,2.6)*arc,1.); }' }), 12);
    // the three slots shown behind the player's car
    const g = new THREE.PlaneGeometry(1, 1); this.slotCell = new THREE.InstancedBufferAttribute(new Float32Array([8, 8, 8]), 1); g.setAttribute('aCell', this.slotCell); this.slotIm = add(g, plateMaterial(), 3); this.slotIm.renderOrder = 7; for (let i = 0; i < 3; i++) this.slotIm.setColorAt(i, _c.setRGB(0.4, 0.45, 0.5));
    this.slotScale = [0.4, 0.4, 0.4];
  }

  /* ------------------------------------------------------------ firing */
  /** Use the selected power-up. back = fire it behind the car instead. */
  use(v, back = false, echo = false) {
    const R = this.race, tr = R.track, L = tr.length, it = v.item, say = (text, color = css(ITEMS[it].color)) => v.me && R.emit('toast', { text, color, who: v.me }); if (!it || v.wreckT > 0 && !echo || v.locked) return false; let pts = echo && echo.pts || null, aim = null;
    if (it === 'shock' && pts) { for (const [s, d] of pts) this._field(s, d, v); R.emit('zap', {}); }
    else if (it === 'shock') {
      pts = [];
      let T = R.sorted.filter((o) => o !== v && o.rank < v.rank && !o.finished).slice(0, 3); const ahead = T.length > 0; if (!ahead) T = R.sorted.slice(1, 4);
      const n = Math.max(T.length, 1); for (let i = 0; i < 3; i++) { const o = T[i % n]; if (!o) continue; const s = ahead ? o.s + 60 + (o.kmh / 3.6) * 0.45 + i * 9 : v.s - 14 - i * 12, d = clamp((ahead ? o.d : v.d) + (i ? (i - 1.5) * 7 : 0), -9, 9); const w = ((s % L) + L) % L; pts.push([w, d]); this._field(w, d, v); }
      R.emit('zap', {}); say('SHOCK FIELDS SET');
    } else if (it === 'shield') { v.shieldT = 7; R.emit('shieldOn', {}); say('SHIELD UP'); }
    else if (it === 'repair') { v.health = 100; R.emit('repair', { me: v.me > 0 }); R._burst(v.x, v.y + 1, v.z, 24, 0.5, 1, 0.8, 5); say('CAR REPAIRED'); }
    else if (it === 'mine') {
      if (this.mines.length > 26) this.mines.shift(); const s = v.s + (back ? -4.5 : -4.5), m = { s: ((s % L) + L) % L, d: v.d, t: 0, owner: v, fly: 0 };
      if (back === 'ahead') { m.s = (v.s + 6) % L; m.fly = 42 + (v.kmh / 3.6) * 0.25; m.v = v.kmh / 3.6 + 34; }
      this.mines.push(m); R.emit('drop', { me: v.me > 0 });
    } else if (it === 'seeker') {
      const dir = back === true ? -1 : 1, t = echo ? echo.target : this.target(v, dir, 260); aim = t; this.shots.push({ type: 'seeker', s: (v.s + dir * 3 + L) % L, d: v.d, dir, v: Math.max(v.kmh / 3.6 + 26, 70), owner: v, target: t, life: 6.5, y: 0.9 }); R.emit('launch', { me: v.me > 0 }); if (!t) say('NO LOCK — FIRED STRAIGHT', '#ffb347');
    } else if (it === 'bolt') this.volleys.push({ v, n: 3, t: 0, dir: back === true ? -1 : 1 });
    else if (it === 'blast') this._blast(v);
    else return false;
    if (R.net && !echo) R.net.fired(v, it, back, pts, aim); v.spendItem(); return true;
  }
  target(v, dir, range) { const L = this.race.track.length; let best = null, bd = range; for (const o of this.race.racers) { if (o === v || o.wreckT > 0 || o.finished || o.away) continue; let r = (((o.s - v.s) * dir) % L + L) % L; if (r > 2 && r < bd) { bd = r; best = o; } } return best; }
  _field(s, d, owner) { this.race.track.posAt(s, d, _o); if (this.fields.length > 11) this.fields.shift(); this.fields.push({ s, d, x: _o.x, y: _o.y, z: _o.z, t: 0, life: 7.5, owner, hit: new Set([owner]) }); }
  _blast(v) {
    const R = this.race, Rg = 17; R.rings.fire(v.x, v.y, v.z, Rg * 1.5, 0xff3d8b, 0.6); R.rings.fire(v.x, v.y, v.z, Rg, 0xffffff, 0.42); R._burst(v.x, v.y + 0.8, v.z, 50, 1, 0.3, 0.6, 22); R._dust(v.x, v.y, v.z, 8, 1.6); R.emit('wave', {}); if (v.me === 1) R.shake = Math.max(R.shake, 0.45);
    let n = 0; for (const o of R.racers) { if (o === v || o.wreckT > 0) continue; const dx = o.x - v.x, dz = o.z - v.z, d = Math.hypot(dx, dz) + 0.01; if (d > Rg) continue; const f = 1 - (d / Rg) * 0.6; if (this.hit(o, v, 18 * f, { up: 3.6 * f, turns: Math.random() < 0.35 ? 1 : 0, spin: 0.35, slow: 0.8 }) !== 'blocked') { o.vx += (dx / d) * 19 * f; o.vz += (dz / d) * 19 * f; n++; } }
    for (const t of R.traffic.cars) { if (t.state === 2) continue; const dx = t.x - v.x, dz = t.z - v.z, d = Math.hypot(dx, dz) + 0.01; if (d < Rg) R._knockTraffic(t, (dx / d) * 24 + v.vx * 0.4, (dz / d) * 24 + v.vz * 0.4); }
    for (const m of this.mines) { R.track.posAt(m.s, m.d, _o); if (Math.hypot(_o.x - v.x, _o.z - v.z) < Rg && m.owner !== v) m.dead = true; } if (n && v.me) R.emit('toast', { text: `BLAST · ${n} HIT`, color: '#ff3d8b', who: v.me });
  }

  /* ------------------------------------------------------------ damage */
  hit(o, src, dmg, { up = 0, turns = 0, spin = 0, slow = 1, zap = 0 } = {}) {
    const R = this.race; if (o.wreckT > 0) return 'none';
    // a car driven on another computer takes its own damage there; here we only see the hit
    if (o.remote) { if (o.shieldT > 0) return 'blocked'; if (src && src.me) this.fans(100, 'HIT ' + o.name); return 'hit'; }
    if (o.shieldT > 0) { o.shieldT = Math.max(o.shieldT - 2.5, 0.01); R._burst(o.x, o.y + 1, o.z, 22, 0.3, 1, 0.6); if (o.me) R.emit('toast', { text: 'BLOCKED', color: '#3dff7a', who: o.me }); return 'blocked'; }
    o.vx *= slow; o.vz *= slow; if (up) o.toss(up, turns); if (spin) { o.spinT = spin; o.spinDir = Math.random() < 0.5 ? -1 : 1; } if (zap) { o.stunT = Math.max(o.stunT, zap); o.zapT = zap + 0.3; }
    if (o.me === 1) { R.shake = Math.max(R.shake, 0.35 + dmg * 0.012); R.flash = Math.max(R.flash, 0.16); }
    if (src && src !== o) { o.lastHitBy = src; o.lastHitT = R.time; if (src.me === 1) this.fans(100, 'HIT ' + o.name); }
    this.damage(o, dmg); return 'hit';
  }
  /** Decoy flare: burns the closest homing missile that is locked on to this racer. */
  flare(v) {
    const R = this.race; if (v.flareCd > 0 || v.wreckT > 0 || R.state === 'countdown') return false;
    let best = null, bd = 1e9; for (const b of this.shots) if (b.type === 'seeker' && b.target === v) { const rel = ((b.dir * (v.s - b.s)) % R.track.length + R.track.length) % R.track.length; if (rel < bd) { bd = rel; best = b; } }
    if (!best) return false;
    this.shots.splice(this.shots.indexOf(best), 1); v.flareCd = 9;
    for (let i = 0; i < 6; i++) R._burst(v.x + (Math.random() - 0.5) * 3, v.y + 1.2 + Math.random(), v.z + (Math.random() - 0.5) * 3, 10, 1, 0.75, 0.25, 9);
    R._burst(best.x, best.wy, best.z, 30, 1, 0.6, 0.2, 12); R.emit('shieldOn', {});
    if (v.me) R.emit('toast', { text: 'FLARE - MISSILE BURNED', color: '#ffb84a', who: v.me });
    return true;
  }
  damage(o, amt) { if (o.remote || o.finished && o.human || o.wreckT > 0 || o.shieldT > 0 || this.race.state === 'countdown' || this.race.demo && amt < 15) return; o.health -= amt; if (o.health <= 0) this.wreck(o); }
  wreck(o) {
    const R = this.race; o.health = 0; o.wreckT = 2.5; o.nitroOn = false; o.toss(7.4, Math.random() < 0.5 ? 1 : -1); o.vx *= 0.55; o.vz *= 0.55; R.explode(o.x, o.y + 0.6, o.z, 1.15, o.vx, o.vz);
    const by = o.lastHitBy && R.time - o.lastHitT < 5 ? o.lastHitBy : null; if (by) by.wrecks++; if (by && by.me === 1) this.fans(500, 'WRECKED ' + o.name); if (R.net) R.net.wrecked(o, by); if (o.me) R.emit('wrecked', { who: o.me });
  }
  fans(n, text) { const p = this.race.player; if (!p || p.autopilot) return; p.fans += n; this.race.emit('fans', { n, text }); }

  /* ------------------------------------------------------------ physics-rate step */
  step(h) {
    const R = this.race, tr = R.track, L = tr.length, wrap = (a) => { a %= L; if (a > L / 2) a -= L; else if (a < -L / 2) a += L; return a; };
    for (let i = this.volleys.length - 1; i >= 0; i--) { const q = this.volleys[i]; q.t -= h; if (q.t <= 0) { q.t = 0.13; q.n--; const v = q.v; this.shots.push({ type: 'bolt', s: (v.s + q.dir * 3 + L) % L, d: v.d + (q.n - 1) * 0.35, dir: q.dir, v: q.dir > 0 ? v.kmh / 3.6 + 62 : 55, dd: Math.sin(v.relYaw || 0) * -v.kmh / 3.6 * 0.8, owner: v, life: 1.5, y: 0.75 }); R.emit('bolt', { me: v.me > 0 }); if (q.n <= 0) this.volleys.splice(i, 1); } }
    // shots follow the road, so they never leave the track
    this.warn = 0; for (const p of R.players) if (p.flareCd > 0) p.flareCd = Math.max(0, p.flareCd - h);
    for (let i = this.shots.length - 1; i >= 0; i--) {
      const b = this.shots[i]; b.life -= h; b.s = (b.s + b.dir * b.v * h + L) % L; let gone = b.life <= 0;
      if (b.type === 'seeker') { const t = b.target; if (t && t.wreckT <= 0) { const rel = wrap(t.s - b.s) * b.dir; b.d = damp(b.d, t.d, rel < 45 ? 3.4 : 1.2, h); if (rel < -6) b.target = null; b.v = damp(b.v, Math.max(t.kmh / 3.6 + 22, 66), 1.5, h); if (t.me === 1) this.warn = Math.max(this.warn, 1 - clamp(rel / 160, 0, 0.95)); } }
      else { b.d += (b.dd || 0) * h; if (Math.abs(b.d) > tr.limit + 1) gone = true; }
      tr.posAt(b.s, b.d, _o); b.x = _o.x; b.z = _o.z; b.wy = _o.y + b.y;
      if (!gone) for (const o of R.racers) { if (o === b.owner || o.wreckT > 0 || o.hop > 1.8) continue; if (Math.abs(wrap(o.s - b.s)) < 2.9 && Math.abs(o.d - b.d) < 1.7) { gone = true; if (b.type === 'seeker') { this.hit(o, b.owner, 34, { up: 6.2, turns: Math.random() < 0.5 ? 1 : -1, slow: 0.55 }); R.explode(b.x, b.wy - 0.4, b.z, 0.8, o.vx * 0.6, o.vz * 0.6); } else { this.hit(o, b.owner, 11, { up: 1.6, slow: 0.86 }); o.yawRate += (Math.random() - 0.5) * 3; R._burst(b.x, b.wy, b.z, 18, 0.7, 0.45, 1, 12); } break; } }
      if (!gone) for (const t of R.traffic.cars) { if (t.state !== 0 || t === b) continue; if (Math.abs(wrap(t.s - b.s)) < t.len + 1.2 && Math.abs(t.d - b.d) < 1.9) { gone = true; const f = b.dir * (b.type === 'seeker' ? 22 : 10); R._knockTraffic(t, t.vx + Math.sin(t.yaw) * f, t.vz + Math.cos(t.yaw) * f); if (b.type === 'seeker') R.explode(b.x, b.wy - 0.4, b.z, 0.8, t.vx, t.vz); else R._burst(b.x, b.wy, b.z, 14, 0.7, 0.45, 1, 10); break; } }
      if (!gone && b.type === 'seeker') for (const m of this.mines) if (!m.fly && Math.abs(wrap(m.s - b.s)) < 2 && Math.abs(m.d - b.d) < 1.4) { m.dead = gone = true; break; }
      if (gone) this.shots.splice(i, 1);
    }
    for (let i = this.mines.length - 1; i >= 0; i--) {
      const m = this.mines[i]; m.t += h; if (m.fly > 0) { const q = m.v * h; m.fly -= q; m.s = (m.s + q) % L; if (m.fly <= 0) m.fly = 0; }
      if (!m.dead && m.t > 0.35 && !m.fly) for (const o of R.racers) { if (o.wreckT > 0 || o.hop > 1 || (o === m.owner && m.t < 2.5)) continue; if (Math.abs(wrap(o.s - m.s)) < 2.7 && Math.abs(o.d - m.d) < 1.65) { m.dead = true; this.hit(o, m.owner, 28, { up: 5.4, turns: Math.random() < 0.6 ? 1 : 0, spin: 0.25, slow: 0.6 }); break; } }
      if (m.dead || m.t > 45) { if (m.dead) { tr.posAt(m.s, m.d, _o); R.explode(_o.x, _o.y + 0.3, _o.z, 0.85); } this.mines.splice(i, 1); }
    }
    for (let i = this.fields.length - 1; i >= 0; i--) { const f = this.fields[i]; f.t += h; if (f.t > f.life) { this.fields.splice(i, 1); continue; } if (f.t > 0.25) for (const o of R.racers) { if (f.hit.has(o) || o.hop > 1.5) continue; if (Math.hypot(o.x - f.x, o.z - f.z) < 4.1) { f.hit.add(o); if (this.hit(o, f.owner, 14, { slow: 0.5, zap: 1.0, spin: 0.22 }) === 'hit' && o.me) R.emit('toast', { text: 'SHOCKED!', color: '#ffd21f', who: o.me }); R.emit('zap', {}); } } }
    for (const o of R.racers) if (o.wreckT > 0 && !o.remote) { o.wreckT -= h; if (o.wreckT <= 0) { o.wreckT = 0; const s = o.shieldT; o.respawn(tr); o.shieldT = Math.max(s, 2.5); o.vx = o.fx * 26; o.vz = o.fz * 26; o.vx = Math.sin(o.yaw) * 26; o.vz = Math.cos(o.yaw) * 26; o.health = 100; } }
  }

  /** Slipstream, near misses and overtakes. Once per frame. */
  social(dt) {
    const R = this.race, L = R.track.length;
    for (const v of R.racers) { let k = 0; if (v.kmh > 110 && v.wreckT <= 0) for (const o of R.racers) { if (o === v) continue; let r = ((o.s - v.s) % L + L) % L; if (r > 4 && r < 24 && Math.abs(o.d - v.d) < 1.8 && o.kmh > 100) k = Math.max(k, 1 - (r - 4) / 30); } v.draft = damp(v.draft, k, k > v.draft ? 2.2 : 3.5, dt); if (k > 0 && v.me) v.nitro = Math.min(100, v.nitro + 7 * dt); }
    const p = R.player; if (!p || p.autopilot || R.state !== 'racing') return;
    if (p.draft > 0.55) { this.draftT = (this.draftT || 0) + dt; if (this.draftT > 1.2) { this.draftT = -3; this.fans(40, 'SLIPSTREAM'); } } else if (this.draftT > 0) this.draftT = 0;
    if (p.driftT > 1.1 && !this.drifted) { this.drifted = true; this.fans(60, 'DRIFT'); } if (p.driftT < 0.1) this.drifted = false;
    if (this.lastRank && p.rank < this.lastRank && R.raceTime > 6) this.fans(30 * (this.lastRank - p.rank), 'OVERTAKE'); this.lastRank = p.rank;
    for (const t of R.traffic.cars) { if (t.state !== 0) continue; const r = t.s - p.s, w = Math.sign(r); if (Math.abs(r) < 8 && t._sg === 1 && w <= 0) { const gap = Math.abs(t.d - p.d); if (gap < 3.1 && gap > 1.7 && p.kmh / 3.6 - t.speed > 16) this.fans(50, 'NEAR MISS'); } t._sg = Math.abs(r) < 40 ? w : 0; }
  }

  /* ------------------------------------------------------------ visuals */
  sync(dt) {
    const R = this.race, tr = R.track, S = R.smoke, P = R.sparks; let n = 0; const orb = (x, y, z, s, col) => { if (n >= 40) return; _m.makeScale(s, s, s); _m.setPosition(x, y, z); this.orbs.setMatrixAt(n, _m); this.orbs.setColorAt(n++, col); };
    for (const b of this.shots) {
      if (b.x === undefined) continue; const big = b.type === 'seeker'; orb(b.x, b.wy, b.z, big ? 0.34 : 0.17, HDR[b.type]); const c = big ? [1, 0.18, 0.1] : [0.55, 0.35, 1];
      for (let k = 0; k < (big ? 3 : 2); k++) P.emit(b.x + (Math.random() - 0.5) * 0.4, b.wy + (Math.random() - 0.5) * 0.3, b.z + (Math.random() - 0.5) * 0.4, (Math.random() - 0.5) * 2, (Math.random() - 0.5) * 2, (Math.random() - 0.5) * 2, 0.35, big ? 0.55 : 0.3, 0.05, ...c, 0.7, 0, 1); if (big && Math.random() < 0.7) S.emit(b.x, b.wy, b.z, 0, 0.3, 0, 0.8, 0.5, 1.9, 0.3, 0.28, 0.27, 0.22, 0.3, 0.6);
    }
    let k = 0; for (const m of this.mines) { tr.posAt(m.s, m.d, _o); const up = m.fly > 0 ? Math.min(m.fly * 0.12, 2) : 0; _q.setFromAxisAngle(_up, m.s); _m.compose(_p.set(_o.x, _o.y + 0.03 + up, _o.z), _q, _s.set(1, 1, 1)); if (k < 28) this.mineIm.setMatrixAt(k++, _m); if (((R.time * 4 + m.s) | 0) % 2) orb(_o.x, _o.y + 0.42 + up, _o.z, 0.13, HDR.mine); }
    this.mineIm.count = k; this.mineIm.instanceMatrix.needsUpdate = true;
    k = 0; for (const f of this.fields) { const g = Math.min(1, f.t * 4) * Math.min(1, (f.life - f.t) * 3) * 4.1; _m.makeScale(g, g * 0.85, g); _m.setPosition(f.x, f.y, f.z); this.domeIm.setMatrixAt(k++, _m); if (Math.random() < 0.25) { const a = Math.random() * 6.28; R.bolts.fireFree(f.x, f.y + 3, f.z, f.x + Math.cos(a) * 4, f.y + 0.1, f.z + Math.sin(a) * 4, 0.08, 0.5); } }
    this.domeIm.count = k; this.domeIm.visible = k > 0; this.domeIm.instanceMatrix.needsUpdate = true;
    this.orbs.count = n; this.orbs.visible = n > 0; this.orbs.instanceMatrix.needsUpdate = this.orbs.instanceColor.needsUpdate = true;
    // slots behind the car
    const p = R.player, im = this.slotIm; if (!p || R.demo || R.split || p.autopilot || p.wreckT > 0 || R.camCtl.view >= 2) { im.visible = false; return; } im.visible = true; im.count = 3;
    for (let i = 0; i < 3; i++) { const it = p.items[i], on = it && i === p.sel, o = (i - 1) * 0.66, z = -2.75; this.slotScale[i] = damp(this.slotScale[i], on ? 0.66 : 0.46, 12, dt); const s = this.slotScale[i]; _m.makeScale(s, s, s); _m.setPosition(p.x + p.fx * z - p.fz * o, p.y + 0.34 + (p.hop || 0), p.z + p.fz * z + p.fx * o); im.setMatrixAt(i, _m); this.slotCell.array[i] = it ? ITEMS[it].cell : 8; _c.copy(it ? lin(ITEMS[it].color) : _c.setRGB(0.10, 0.12, 0.14)); if (it && !on) _c.multiplyScalar(0.42); im.setColorAt(i, _c); }
    this.slotCell.needsUpdate = im.instanceMatrix.needsUpdate = im.instanceColor.needsUpdate = true;
  }
}
