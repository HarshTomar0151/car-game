// Track geometry and scenery: worn road, terrain, trees, guardrails, buildings, port, tunnels, sun shadows and sky lighting.
import { THREE, clamp, lerp, rng, makeCanvas, canvasTexture, part, box, mergeGeos, wrapAngle, smoothstep } from './util.js';
import { ROAD_WIDTH, BARRIER_INSET, TRACKS } from './config.js';
import { A } from './assets.js';
import { G, fx, lin, roadMaterial, terrainMaterial, treeMaterials, buildingMaterial, concreteMaterial, vcolor, skyMaterial, projectSky } from './materials.js';

const UP = new THREE.Vector3(0, 1, 0), _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3(1, 1, 1);
const linHex = (h) => lin(h).getHex();                 // colours for vertex-colour parts, converted to linear light

/* Smooth value noise for the terrain height field. */
function makeNoise(seed) {
  const h = (x, y) => { let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + seed * 1013; n = Math.imul(n ^ (n >>> 13), 1274126177); return ((n ^ (n >>> 16)) >>> 0) / 4294967296; };
  const n2 = (x, y) => { const i = Math.floor(x), j = Math.floor(y); let a = x - i, b = y - j; a = a * a * (3 - 2 * a); b = b * b * (3 - 2 * b); return lerp(lerp(h(i, j), h(i + 1, j), a), lerp(h(i, j + 1), h(i + 1, j + 1), a), b); };
  return (x, y, o = 4) => { let s = 0, k = 0.5, t = 0; for (let i = 0; i < o; i++) { s += k * n2(x, y); t += k; x = x * 2.03 + 11.3; y = y * 2.03 + 4.7; k *= 0.5; } return s / t; };
}

export class Track {
  constructor(index, renderer, quality = 2) {
    this.index = index; this.cfg = TRACKS[index]; this.theme = this.cfg.theme; this.kind = this.cfg.kind;
    this.renderer = renderer; this.group = new THREE.Group();
    this.width = ROAD_WIDTH; this.limit = ROAD_WIDTH / 2 - BARRIER_INSET - 1.0;
    this.time = 0; this.lamps = []; this.fires = []; this.glowPos = []; this.glowCol = []; this.glowSize = [];
    this.noise = makeNoise(this.cfg.seed);
    this._sample(); this._sharedUniforms(); this._buildLights(); this._buildSky(); this._buildRoad(); this._buildTunnels();
    if (this.kind === 'ridge') this._buildRidge(); else if (this.kind === 'docks') this._buildDocks(); else this._buildCity(quality);
    this._buildSigns(); this._buildStartGate(); this._flushGlow(); this._buildEnvironmentMap();
  }

  /* ---------------------------------------------------------------- sampling */
  _sample() {
    const pts = this.cfg.pts.map((p) => new THREE.Vector3(p[0], p[2], p[1]));
    const curve = new THREE.CatmullRomCurve3(pts, true, 'centripetal');
    this.length = curve.getLength();
    const N = (this.N = Math.round(this.length / 4)); this.ds = this.length / N;
    const P = curve.getSpacedPoints(N);
    const f = (n) => new Float32Array(n);
    this.px = f(N); this.py = f(N); this.pz = f(N); this.tx = f(N); this.ty = f(N); this.tz = f(N);
    this.rx = f(N); this.rz = f(N); this.psi = f(N); this.kap = f(N); this.vmax = f(N);
    for (let i = 0; i < N; i++) { this.px[i] = P[i].x; this.py[i] = P[i].y; this.pz[i] = P[i].z; }
    for (let i = 0; i < N; i++) {
      const a = (i - 1 + N) % N, b = (i + 1) % N;
      let dx = this.px[b] - this.px[a], dy = this.py[b] - this.py[a], dz = this.pz[b] - this.pz[a];
      const l = Math.hypot(dx, dy, dz); dx /= l; dy /= l; dz /= l;
      this.tx[i] = dx; this.ty[i] = dy; this.tz[i] = dz;
      const h = Math.hypot(dx, dz);
      this.rx[i] = -dz / h; this.rz[i] = dx / h; this.psi[i] = Math.atan2(dx, dz);
    }
    for (let i = 0; i < N; i++) {
      const a = (i - 2 + N) % N, b = (i + 2) % N;
      this.kap[i] = wrapAngle(this.psi[b] - this.psi[a]) / (4 * this.ds);
    }
    // corner speed limit for the AI (lateral accel budget)
    const tmp = new Float32Array(N);
    for (let i = 0; i < N; i++) tmp[i] = Math.min(115, Math.sqrt(34 / Math.max(Math.abs(this.kap[i]), 1e-4)));
    for (let i = 0; i < N; i++) { let m = 1e9; for (let k = -5; k <= 5; k++) m = Math.min(m, tmp[(i + k + N) % N]); this.vmax[i] = m; }
    // tunnels
    this.tunnelMask = new Uint8Array(N);
    this.tunnels = this.cfg.tunnels.map(([a, b]) => [Math.floor(a * N), Math.floor(b * N)]);
    for (const [a, b] of this.tunnels) for (let i = a; i <= b; i++) this.tunnelMask[i % N] = 1;
    // mini-map path
    this.mapPts = []; let minX = 1e9, maxX = -1e9, minZ = 1e9, maxZ = -1e9;
    for (let i = 0; i < N; i += 3) { this.mapPts.push([this.px[i], this.pz[i]]); minX = Math.min(minX, this.px[i]); maxX = Math.max(maxX, this.px[i]); minZ = Math.min(minZ, this.pz[i]); maxZ = Math.max(maxZ, this.pz[i]); }
    this.mapBounds = { minX, maxX, minZ, maxZ };
  }

  /** Project a world position onto the track using a local index hint. */
  locate(x, z, hint, out) {
    const N = this.N; let best = 1e18, bi = hint;
    for (let k = -5; k <= 12; k++) {
      let i = (hint + k) % N; if (i < 0) i += N;
      const dx = x - this.px[i], dz = z - this.pz[i], d2 = dx * dx + dz * dz;
      if (d2 < best) { best = d2; bi = i; }
    }
    return this._finish(x, z, bi, out);
  }
  locateGlobal(x, z, out) {
    let best = 1e18, bi = 0;
    for (let i = 0; i < this.N; i++) { const dx = x - this.px[i], dz = z - this.pz[i], d2 = dx * dx + dz * dz; if (d2 < best) { best = d2; bi = i; } }
    return this._finish(x, z, bi, out);
  }
  _finish(x, z, bi, out) {
    const N = this.N; let a = bi, b = (bi + 1) % N;
    let sx = this.px[b] - this.px[a], sz = this.pz[b] - this.pz[a];
    let t = ((x - this.px[a]) * sx + (z - this.pz[a]) * sz) / (sx * sx + sz * sz);
    if (t < 0) { b = a; a = (a - 1 + N) % N; sx = this.px[b] - this.px[a]; sz = this.pz[b] - this.pz[a]; t = ((x - this.px[a]) * sx + (z - this.pz[a]) * sz) / (sx * sx + sz * sz); }
    t = clamp(t, 0, 1);
    out.idx = a; out.t = t; out.s = (a + t) * this.ds;
    let rx = lerp(this.rx[a], this.rx[b], t), rz = lerp(this.rz[a], this.rz[b], t); const rl = Math.hypot(rx, rz); rx /= rl; rz /= rl;
    const cx = lerp(this.px[a], this.px[b], t), cz = lerp(this.pz[a], this.pz[b], t);
    out.rx = rx; out.rz = rz; out.tx = rz; out.tz = -rx;
    out.y = lerp(this.py[a], this.py[b], t); out.slope = lerp(this.ty[a], this.ty[b], t);
    out.d = (x - cx) * rx + (z - cz) * rz;
    out.psi = Math.atan2(out.tx, out.tz); out.kap = this.kap[a];
    return out;
  }
  /** World position for track coordinate (s, d). */
  posAt(s, d, out) {
    const N = this.N; let u = s / this.ds; u = ((u % N) + N) % N;
    const a = Math.floor(u), b = (a + 1) % N, t = u - a;
    let rx = lerp(this.rx[a], this.rx[b], t), rz = lerp(this.rz[a], this.rz[b], t); const rl = Math.hypot(rx, rz); rx /= rl; rz /= rl;
    out.x = lerp(this.px[a], this.px[b], t) + rx * d; out.z = lerp(this.pz[a], this.pz[b], t) + rz * d;
    out.y = lerp(this.py[a], this.py[b], t); out.psi = Math.atan2(rz, -rx); out.rx = rx; out.rz = rz;
    out.idx = a; return out;
  }
  inTunnel(idx) { return this.tunnelMask[((idx % this.N) + this.N) % this.N] === 1; }

  /* ---------------------------------------------------------------- light, haze, sky */
  _sharedUniforms() {
    G.uGreen.value = Number(this.theme.green) || 0;
    G.uRefKind.value = { ridge: 0, docks: 1, city: 2 }[this.kind] ?? 0;
    const th = this.theme;
    G.uSunDir.value.set(...th.sunDir).normalize(); G.uFogSunDir.value.copy(G.uSunDir.value); G.uFogSunCol.value.setRGB(...th.fogSun);
    G.uSunCol.value.copy(lin(th.sun)).multiplyScalar(th.sunI); G.uAmbTop.value.setRGB(...th.ambTop); G.uAmbBot.value.setRGB(...th.ambBot);
    G.uNight.value = th.night; G.uWet.value = th.wet; G.uDust.value = th.dust; G.uHead.value = th.night ? 1 : 0.12;
    if (!this.sh) this.sh = this._skyProbe(); G.uSH.value = this.sh; G.uAmbK.value = th.fill; G.uSpecK.value = th.spec; this.sunDir = G.uSunDir.value.clone();
  }

  /** Average the sky photo and the lit ground into a soft fill light. */
  _skyProbe() {
    const th = this.theme, W = 128, H = 32, [c, x] = makeCanvas(W, H); x.drawImage(A.tex[th.sky].image, 0, 0, W, H); const px = x.getImageData(0, 0, W, H).data;
    const g = th.night ? [0.05, 0.035, 0.025] : this.kind === 'ridge' ? [0.20, 0.135, 0.085] : [0.26, 0.25, 0.23];
    return projectSky((d) => { if (d.y < -0.02) return g; const t = (-0.65 + Math.sqrt(0.4225 + (1.4 * (Math.asin(Math.min(1, d.y)) + 0.06)) / 1.6308)) / 0.7, u = Math.atan2(d.x, d.z) / 6.2831853 + 0.5, q = (Math.min(H - 1, Math.floor((1 - t) * H)) * W + Math.min(W - 1, Math.floor(u * W))) * 4; return [0, 1, 2].map((k) => Math.pow(px[q + k] / 255, 2.2) * th.skyK); });
  }

  _buildLights() {
    const sun = (this.sun = new THREE.DirectionalLight(0xffffff, 1)); sun.color.copy(lin(this.theme.sun)); sun.intensity = this.theme.sunI;
    const sh = sun.shadow, c = sh.camera; c.left = c.bottom = -48; c.right = c.top = 48; c.near = 40; c.far = 330; sh.bias = -0.0006; sh.normalBias = 0.06; sh.radius = 1.6;
    this.group.add(sun, sun.target);
  }
  setShadow(size) {
    const s = this.sun; s.castShadow = this.theme.sunI > 1; this.shadowOn = size > 0 && s.castShadow; G.uShadow.value = this.shadowOn ? 1 : 0; size = size || 256;
    if (size > 0 && s.shadow.mapSize.x !== size) { s.shadow.mapSize.set(size, size); if (s.shadow.map) { s.shadow.map.dispose(); s.shadow.map = null; } }
  }

  _buildSky() {
    const th = this.theme, sky = new THREE.Mesh(new THREE.SphereGeometry(2600, 48, 24), skyMaterial(A.tex[th.sky], th.skyK, th));
    sky.renderOrder = 20; sky.frustumCulled = false; this.sky = sky; this.group.add(sky);
  }

  /** Reflection and ambient light come from the same sky the player sees, plus a ground plane and a dark horizon line. */
  _buildEnvironmentMap() {
    const th = this.theme, es = new THREE.Scene(), rand = rng(5), sky = new THREE.Mesh(new THREE.SphereGeometry(500, 48, 24), skyMaterial(A.tex[th.sky], th.skyK * 1.0, th)); sky.material.uniforms.uDisc.value.multiplyScalar(0.12);
    es.add(sky);
    const gc = th.night ? new THREE.Color(0.02, 0.018, 0.018) : lin(th.dirt).multiplyScalar(this.kind === 'ridge' ? 0.42 : 0.5), gr = new THREE.Mesh(new THREE.CircleGeometry(480, 40).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: gc })); gr.position.y = -3; es.add(gr);
    const road = new THREE.Mesh(new THREE.PlaneGeometry(24, 900).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: gc.clone().multiplyScalar(0.4) })); road.position.y = -2.9; es.add(road);
    for (let i = 0; i < 90; i++) { // silhouettes on the horizon
      const a = (i / 90) * Math.PI * 2, r = 90 + rand() * 60, tall = this.kind === 'city' ? 20 + rand() * 90 : this.kind === 'docks' ? 6 + rand() * 24 : 8 + rand() * 20;
      const col = th.night ? new THREE.Color(0.012, 0.012, 0.016) : this.kind === 'ridge' ? new THREE.Color(0.05, 0.05, 0.022).multiplyScalar(0.6 + rand()) : new THREE.Color(0.16, 0.17, 0.18).multiplyScalar(0.5 + rand());
      const b = new THREE.Mesh(new THREE.BoxGeometry(14 + rand() * 10, tall, 2), new THREE.MeshBasicMaterial({ color: col })); b.position.set(Math.cos(a) * r, tall / 2 - 3, Math.sin(a) * r); b.lookAt(0, b.position.y, 0); es.add(b);
      if (th.night) { const w = new THREE.Mesh(new THREE.BoxGeometry(3 + rand() * 9, 1.5 + rand() * 5, 1), new THREE.MeshBasicMaterial({ color: new THREE.Color().setHSL([0.08, 0.1, 0.55, 0.95][i % 4], 0.75, 0.55).multiplyScalar(1.4 + rand() * 2.2) })); w.position.set(Math.cos(a) * (r - 4), 3 + rand() * tall * 0.7, Math.sin(a) * (r - 4)); w.lookAt(0, w.position.y, 0); es.add(w); }
    }
    if (th.night) for (let i = 0; i < 10; i++) { const l = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.4, 1.2), new THREE.MeshBasicMaterial({ color: lin(th.lamp).multiplyScalar(26) })); l.position.set(i % 2 ? 9 : -9, 9, (i - 5) * 26); es.add(l); }
    const pm = new THREE.PMREMGenerator(this.renderer); this.envRT = pm.fromScene(es, 0, 0.1, 1200); pm.dispose();
    es.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); });
  }

  /* ---------------------------------------------------------------- ribbons that follow the road */
  /** Sweep a profile [[lateral, height, hex], ...] along the track. sides: 1 right, -1 left. */
  _ribbon(prof, sides, mat, { skipTunnel = false, onlyTunnel = false, shadow = false, chunks = 14 } = {}) {
    const N = this.N, per = Math.ceil(N / chunks);
    for (let c = 0; c < chunks; c++) {
      const pos = [], uv = [], col = [], idx = [], i0 = c * per, i1 = Math.min(N, i0 + per); let v = 0;
      for (const side of sides) {
        let acc = 0;
        for (let f = 0; f < prof.length - 1; f++) {
          const a = prof[f], b = prof[f + 1], len = Math.hypot(b[0] - a[0], b[1] - a[1]), ca = lin(a[2]), cb = lin(b[2]), base = v;
          for (let i = i0; i <= i1; i++) {
            const k = i % N, sHere = i * this.ds;
            for (const [p, u, cc] of [[a, acc, ca], [b, acc + len, cb]]) { pos.push(this.px[k] + this.rx[k] * side * p[0], this.py[k] + p[1], this.pz[k] + this.rz[k] * side * p[0]); uv.push(sHere, u); col.push(cc.r, cc.g, cc.b); v++; }
            if (i < i1) { const t = this.tunnelMask[k]; if ((skipTunnel && t) || (onlyTunnel && !t)) continue; const q = base + (i - i0) * 2; if (side < 0) idx.push(q, q + 2, q + 1, q + 1, q + 2, q + 3); else idx.push(q, q + 1, q + 2, q + 1, q + 3, q + 2); }
          }
          acc += len;
        }
      }
      if (!idx.length) continue;
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      g.setIndex(idx); g.computeVertexNormals(); g.computeBoundingSphere(); const m = new THREE.Mesh(g, mat); m.castShadow = shadow; m.receiveShadow = true; this.group.add(m);
    }
  }
  _instances(geo, mat, list, { shadow = false, receive = true, chunk = 0 } = {}) {
    // list: {x,y,z,yaw,sx,sy,sz,i}; chunk > 0 splits by track index so off-screen parts are culled
    const groups = new Map(); for (const o of list) { const k = chunk ? Math.floor(o.i / chunk) : 0; (groups.get(k) || groups.set(k, []).get(k)).push(o); }
    const out = [];
    for (const arr of groups.values()) {
      const g = new THREE.BufferGeometry(); for (const k in geo.attributes) g.setAttribute(k, geo.attributes[k]); if (geo.index) g.setIndex(geo.index);
      const im = new THREE.InstancedMesh(g, mat, arr.length), bb = new THREE.Box3(); let rad = 0; if (!geo.boundingSphere) geo.computeBoundingSphere();
      arr.forEach((o, n) => { _q.setFromAxisAngle(UP, o.yaw || 0); _p.set(o.x, o.y, o.z); _s.set(o.sx ?? 1, o.sy ?? 1, o.sz ?? 1); _m.compose(_p, _q, _s); im.setMatrixAt(n, _m); bb.expandByPoint(_p); rad = Math.max(rad, (geo.boundingSphere.radius + geo.boundingSphere.center.length()) * Math.max(_s.x, _s.y, _s.z)); });
      g.boundingSphere = bb.getBoundingSphere(new THREE.Sphere()); g.boundingSphere.radius += rad; im.castShadow = shadow; im.receiveShadow = receive; im.userData.items = arr; this.group.add(im); out.push(im);
    }
    _s.set(1, 1, 1); return out;
  }

  _buildRoad() {
    const N = this.N, W = this.width / 2, chunks = 16, per = Math.ceil(N / chunks), mat = roadMaterial(this.theme), vLen = Math.max(1, Math.round(this.length / 48)) * 48, X = [-W, -W * 0.5, 0, W * 0.5, W];
    for (let c = 0; c < chunks; c++) {
      const pos = [], uv = [], tun = [], idx = [], i0 = c * per, i1 = Math.min(N, i0 + per), M = X.length;
      for (let i = i0; i <= i1; i++) { const k = i % N, v = (i / N) * vLen; for (const x of X) { pos.push(this.px[k] + this.rx[k] * x, this.py[k] - 0.0009 * x * x, this.pz[k] + this.rz[k] * x); uv.push(x, v); tun.push(this.tunnelMask[k]); } }
      for (let i = 0; i < i1 - i0; i++) for (let j = 0; j < M - 1; j++) { const a = i * M + j; idx.push(a, a + 1, a + M, a + 1, a + M + 1, a + M); }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('aTun', new THREE.Float32BufferAttribute(tun, 1)); g.setIndex(idx); g.computeVertexNormals();
      const m = new THREE.Mesh(g, mat); m.receiveShadow = true; this.group.add(m);
    }
  }

  /* ---------------------------------------------------------------- tunnels */
  _buildTunnels() {
    if (!this.tunnels.length) return;
    const N = this.N, D = 0x6e6a64, L = 0x9b968d, arch = [[13.6, -0.6, 0x55524d], [13.6, 1.2, 0x77736b], [13.6, 1.25, L], [13.6, 3.4, L], [12.6, 5.8, D], [9.6, 7.6, D], [4.6, 8.6, D], [0, 8.9, D]];
    const mat = concreteMaterial({ side: THREE.DoubleSide, envMapIntensity: 0.22, roughness: 0.8 }, 4); this._ribbon(arch, [1, -1], mat, { onlyTunnel: true, shadow: true, chunks: 20 });
    const outer = [[14.8, -2, 0x8a857b], [14.8, 4, 0x8a857b], [13.4, 7, 0x8a857b], [9.8, 9.2, 0x7d786f], [0, 10.2, 0x7d786f]]; this._ribbon(outer, [1, -1], concreteMaterial({ side: THREE.DoubleSide }, 6), { onlyTunnel: true, chunks: 20 });
    // portal faces
    const shp = new THREE.Shape(); shp.moveTo(-19, -3); shp.lineTo(-19, 9.5); shp.lineTo(-15, 12.2); shp.lineTo(15, 12.2); shp.lineTo(19, 9.5); shp.lineTo(19, -3); shp.lineTo(-19, -3);
    const hole = new THREE.Path(); hole.moveTo(-13.6, -3); hole.lineTo(-13.6, 3.4); hole.lineTo(-12.6, 5.8); hole.lineTo(-9.6, 7.6); hole.lineTo(-4.6, 8.6); hole.lineTo(0, 8.9); hole.lineTo(4.6, 8.6); hole.lineTo(9.6, 7.6); hole.lineTo(12.6, 5.8); hole.lineTo(13.6, 3.4); hole.lineTo(13.6, -3); shp.holes.push(hole);
    const pg = new THREE.ExtrudeGeometry(shp, { depth: 1.6, bevelEnabled: true, bevelSize: 0.12, bevelThickness: 0.12, bevelSegments: 1 }); pg.translate(0, 0, -0.8); pg.setAttribute('color', new THREE.BufferAttribute(new Float32Array(pg.attributes.position.count * 3).fill(0.62), 3));
    const list = []; for (const [a, b] of this.tunnels) for (const i of [a, b]) { const k = i % N; list.push({ x: this.px[k], y: this.py[k], z: this.pz[k], yaw: this.psi[k], i: k }); }
    this._instances(pg, concreteMaterial({}, 7), list, { shadow: true });
    // ceiling lamps
    const lamps = []; for (const [a, b] of this.tunnels) for (let i = a + 1; i < b; i += 3) for (const sd of [-1, 1]) { const k = i % N; lamps.push({ x: this.px[k] + this.rx[k] * sd * 5, y: this.py[k] + 8.25, z: this.pz[k] + this.rz[k] * sd * 5, yaw: this.psi[k], i: k }); if (sd > 0 && i % 2) this._lamp(this.px[k], this.py[k] + 8, this.pz[k], [1, 0.72, 0.42], 16, k, true); }
    this._instances(new THREE.BoxGeometry(0.5, 0.12, 2.6), new THREE.MeshBasicMaterial({ color: new THREE.Color(5.2, 3.6, 2.0) }), lamps, { receive: false });
  }

  _lamp(x, y, z, col, power, i, tunnel = false) { this.lamps.push({ x, y, z, c: col, w: power, i, tunnel }); }
  _glowPoint(x, y, z, r, g, b, size) { this.glowPos.push(x, y, z); this.glowCol.push(r, g, b); this.glowSize.push(size); }
  _flushGlow() {
    if (!this.glowPos.length) return;
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(this.glowPos, 3)); g.setAttribute('aCol', new THREE.Float32BufferAttribute(this.glowCol, 3)); g.setAttribute('aSize', new THREE.Float32BufferAttribute(this.glowSize, 1));
    this.glowMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uScale: { value: 600 }, uFogD: { value: this.theme.fogDensity } },
      vertexShader: 'attribute vec3 aCol; attribute float aSize; uniform float uScale,uFogD; varying vec3 vC; void main(){ vec4 mv=modelViewMatrix*vec4(position,1.); float d=-mv.z; vC=aCol*exp(-uFogD*d*1.3); gl_PointSize=min(aSize*uScale/max(d,1.),110.); gl_Position=projectionMatrix*mv; }',
      fragmentShader: 'varying vec3 vC; void main(){ float d=length(gl_PointCoord-.5)*2.; float a=pow(max(1.-d,0.),3.2); gl_FragColor=vec4(vC*a,1.); }',
    });
    const pts = new THREE.Points(g, this.glowMat); pts.frustumCulled = false; this.group.add(pts);
  }

  /* ---------------------------------------------------------------- shared roadside kit */
  _guardrail() {
    const W = this.width / 2 - BARRIER_INSET + 0.25, c = 0xb9b7b0, d = 0x8d8b85;
    this._ribbon([[W + 0.10, 0.40, d], [W + 0.02, 0.46, c], [W - 0.02, 0.52, c], [W + 0.10, 0.60, d], [W - 0.02, 0.68, c], [W + 0.02, 0.74, c], [W + 0.10, 0.80, d]], [1, -1], vcolor({ roughness: 0.42, metalness: 0.85, side: THREE.DoubleSide }), { skipTunnel: true, shadow: true });
    const posts = []; for (let i = 0; i < this.N; i++) if (!this.tunnelMask[i]) for (const sd of [-1, 1]) posts.push({ x: this.px[i] + this.rx[i] * sd * (W + 0.2), y: this.py[i], z: this.pz[i] + this.rz[i] * sd * (W + 0.2), yaw: this.psi[i], i });
    this._instances(mergeGeos([box(0.12, 1.3, 0.16, linHex(0x77746d), 0, 0.2, 0)]), vcolor({ roughness: 0.6, metalness: 0.6 }), posts, { chunk: 60 });
    this._ribbon([[W - 0.2, -0.1, 0x8a857b], [W - 0.15, 0.55, 0x9a958b], [W, 0.95, 0x9a958b], [W + 2.0, 0.95, 0x8a857b]], [1, -1], concreteMaterial({ envMapIntensity: 0.4 }), { onlyTunnel: true, chunks: 20 });
  }
  _jersey(top = 0xa9a59c) {
    const W = this.width / 2 - BARRIER_INSET;
    this._ribbon([[W - 0.05, -0.05, 0x5b5852], [W, 0.10, 0x77736b], [W + 0.16, 0.36, 0x9a968d], [W + 0.26, 0.98, top], [W + 0.50, 0.98, top], [W + 0.62, 0.3, 0x8a867d], [W + 0.75, -0.1, 0x6b6861]], [1, -1], concreteMaterial({}, 3.5), { shadow: true });
    const refl = []; for (let i = 0; i < this.N; i += 3) for (const sd of [-1, 1]) refl.push({ x: this.px[i] + this.rx[i] * sd * (W + 0.19), y: this.py[i] + 0.72, z: this.pz[i] + this.rz[i] * sd * (W + 0.19), yaw: this.psi[i], i });
    this._instances(new THREE.BoxGeometry(0.05, 0.12, 0.2), new THREE.MeshBasicMaterial({ color: new THREE.Color(1.3, 0.5, 0.05) }), refl, { receive: false });
  }
  /** Fewer trees on slower machines. The order is random, so thinning looks even. */
  setDensity(k) { for (const im of this.treeIms || []) im.count = Math.max(1, Math.round(im.userData.full * k)); }
  _trees(list) {
    for (let i = list.length - 1; i > 0; i--) { const j = (Math.random() * (i + 1)) | 0, t = list[i]; list[i] = list[j]; list[j] = t; }
    const near = list.filter((t) => t.cast), rest = list.filter((t) => !t.cast); if (near.length) this._treeBatch(near, true); if (rest.length) this._treeBatch(rest, false);
  }
  _treeBatch(list, cast) { // list: {x,y,z,s (height m),cell,tint,flip,i}
    const [mat, dep] = treeMaterials(), geo = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0); geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.5, 0), 0.8);
    for (const im of this._instances(geo, mat, list.map((t) => ({ ...t, sx: t.s, sy: t.s, sz: t.s })), { shadow: cast, receive: false, chunk: 45 })) {
      const a = new Float32Array(im.count * 4); im.userData.items.forEach((t, n) => a.set([t.cell, t.flip, t.tint, 0], n * 4)); im.geometry.setAttribute('aT', new THREE.InstancedBufferAttribute(a, 4)); im.customDepthMaterial = dep; im.userData.full = im.count; (this.treeIms || (this.treeIms = [])).push(im);
    }
  }
  _roadDist() { // coarse nearest-road lookup on a grid
    const c = 24, b = this.mapBounds, pad = 560, x0 = b.minX - pad, z0 = b.minZ - pad, nx = Math.ceil((b.maxX - b.minX + 2 * pad) / c) + 1, nz = Math.ceil((b.maxZ - b.minZ + 2 * pad) / c) + 1, idx = new Int32Array(nx * nz);
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { const x = x0 + i * c, z = z0 + j * c; let best = 1e18, bi = 0; for (let k = 0; k < this.N; k += 3) { const dx = x - this.px[k], dz = z - this.pz[k], d = dx * dx + dz * dz; if (d < best) { best = d; bi = k; } } idx[j * nx + i] = bi; }
    return (x, z) => { const i = clamp(Math.round((x - x0) / c), 0, nx - 1), j = clamp(Math.round((z - z0) / c), 0, nz - 1), g = idx[j * nx + i]; let best = 1e18, bi = g; for (let k = -10; k <= 10; k++) { const q = (g + k + this.N) % this.N, dx = x - this.px[q], dz = z - this.pz[q], d = dx * dx + dz * dz; if (d < best) { best = d; bi = q; } } return [Math.sqrt(best), bi]; };
  }
  _grid(height, cell, pad, mat, edge) { // terrain height field split into culled chunks
    const b = this.mapBounds, x0 = b.minX - pad, z0 = b.minZ - pad, nx = Math.ceil((b.maxX - b.minX + 2 * pad) / cell), nz = Math.ceil((b.maxZ - b.minZ + 2 * pad) / cell), H = new Float32Array((nx + 3) * (nz + 3)), E = new Float32Array((nx + 3) * (nz + 3)), w = nx + 3;
    for (let j = 0; j < nz + 3; j++) for (let i = 0; i < w; i++) { const r = height(x0 + (i - 1) * cell, z0 + (j - 1) * cell); H[j * w + i] = r[0]; E[j * w + i] = edge(r[1]); }
    const C = 24;
    for (let cj = 0; cj < nz; cj += C) for (let ci = 0; ci < nx; ci += C) {
      const pos = [], nor = [], ed = [], idx = [], mi = Math.min(C, nx - ci), mj = Math.min(C, nz - cj);
      for (let j = 0; j <= mj; j++) for (let i = 0; i <= mi; i++) { const q = (cj + j + 1) * w + ci + i + 1; pos.push(x0 + (ci + i) * cell, H[q], z0 + (cj + j) * cell); _p.set(H[q - 1] - H[q + 1], 2 * cell, H[q - w] - H[q + w]).normalize(); nor.push(_p.x, _p.y, _p.z); ed.push(E[q]); }
      for (let j = 0; j < mj; j++) for (let i = 0; i < mi; i++) { const a = j * (mi + 1) + i, c = a + mi + 1; idx.push(a, c, a + 1, a + 1, c, c + 1); }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('aEdge', new THREE.Float32BufferAttribute(ed, 1)); g.setIndex(idx); const m = new THREE.Mesh(g, mat); m.receiveShadow = true; this.group.add(m);
    }
  }

  /* ================================================================ SUNSET RIDGE */
  _buildRidge() {
    const N = this.N, W = this.width / 2, rand = rng(this.cfg.seed), near = this._roadDist(), nz = this.noise;
    const deep = (i) => { let k = 0; while (k < 8 && this.tunnelMask[(i + k + 1) % N] && this.tunnelMask[(i - k - 1 + N) % N]) k++; return k; }; // samples inside a tunnel
    const tunDepth = Float32Array.from({ length: N }, (_, i) => (this.tunnelMask[i] ? deep(i) : 0));
    this.heightAt = (x, z) => {
      const [d, i] = near(x, z), y = this.py[i], side = (x - this.px[i]) * this.rx[i] + (z - this.pz[i]) * this.rz[i] > 0 ? 1 : -1;
      const big = nz(x * 0.0042, z * 0.0042, 4), mid = nz(x * 0.017 + 9, z * 0.017, 4), cut = nz(i * 0.021 + side * 40, side * 7.7, 3);
      const out = smoothstep(20, 90, d), wall = smoothstep(0.50, 0.66, cut) * smoothstep(17, 34, d) * (10 + mid * 16), drop = smoothstep(0.44, 0.30, cut) * smoothstep(18, 60, d) * 16;
      let h = y - 0.35 - smoothstep(12, 15, d) * 0.1 + (mid - 0.5) * smoothstep(15, 40, d) * 7 + out * (Math.pow(big, 1.6) * 120 - 26) * smoothstep(20, 260, d) + wall - drop;
      if (d > 300) h += smoothstep(300, 560, d) * 60 * big;
      const td = tunDepth[i]; if (td > 1.5) h = Math.max(h, y + 11.5 + smoothstep(1.5, 8, td) * 14 + mid * 6 + smoothstep(20, 60, d) * 14); else if (d < 30) h = Math.min(h, y - (d < 13 ? 1.2 : 0.35) + smoothstep(16, 30, d) * 7);
      return [h, d];
    };
    // coarse grid sinks slightly beneath a finer verge strip that hugs the road edge
    const tm = terrainMaterial(this.theme);
    this._grid((x, z) => { const r = this.heightAt(x, z); const i = near(x, z)[1]; if (r[1] < 34 && tunDepth[i] <= 1.5) r[0] -= 1.4 * smoothstep(36, 24, r[1]); return r; }, 11, 520, tm, (d) => smoothstep(26, 13, d));
    this._verge(tm, [11.4, 13, 15.5, 19, 24, 30, 37], (x, z, off, k) => (off < 12.5 ? this.py[k] - 0.14 : this.heightAt(x, z)[0] + (off > 33 ? -0.5 : 0)), tunDepth);
    this._guardrail();
    // forest
    const T = []; const put = (i, side, off, cell, s, sink = 0.2) => { const x = this.px[i] + this.rx[i] * side * off + this.tx[i] * (rand() - 0.5) * 8, z = this.pz[i] + this.rz[i] * side * off + this.tz[i] * (rand() - 0.5) * 8, [d, bi] = near(x, z); if (d < 14.2 || tunDepth[bi] > 0) return; T.push({ x, y: this.heightAt(x, z)[0] - sink, z, s, cell, flip: rand() < 0.5 ? 1 : 0, tint: rand(), i, cast: cell < 6 && off < 46 }); };
    for (let i = 0; i < N; i++) for (const side of [-1, 1]) {
      const dens = nz(i * 0.035 + side * 13, side * 3.1, 3), wood = smoothstep(0.36, 0.60, dens);
      if (rand() < 0.30 + wood * 0.5) put(i, side, 16.5 + rand() * 9, [0, 1, 1, 3, 5, 0][(rand() * 6) | 0], 9 + rand() * 9);
      for (let r = 0; r < 3; r++) if (rand() < 0.22 + wood * 0.6) put(i, side, 27 + r * 17 + rand() * 16, [1, 0, 1, 2, 3, 4, 1][(rand() * 7) | 0], 11 + rand() * 13);
      if (rand() < 0.75) put(i, side, 14.6 + rand() * 7, rand() < 0.55 ? 6 : 7, 1.1 + rand() * 1.9, 0.12);
      if (rand() < 0.5) put(i, side, 19 + rand() * 20, rand() < 0.5 ? 6 : 7, 1.6 + rand() * 2.6, 0.15);
    }
    for (let k = 0; k < 1500; k++) { const a = rand() * 6.283, b = this.mapBounds, x = (b.minX + b.maxX) / 2 + Math.cos(a) * (200 + rand() * 850), z = (b.minZ + b.maxZ) / 2 + Math.sin(a) * (200 + rand() * 850), [d, bi] = near(x, z); if (d < 80 || tunDepth[bi] > 0) continue; T.push({ x, y: this.heightAt(x, z)[0] - 0.6, z, s: 13 + rand() * 12, cell: [1, 0, 1, 2, 4][(rand() * 5) | 0], flip: rand() < 0.5 ? 1 : 0, tint: rand(), i: bi }); }
    this._trees(T);
    // boulders
    const rg = new THREE.IcosahedronGeometry(1, 2), rp = rg.attributes.position, rn = makeNoise(3); for (let i = 0; i < rp.count; i++) { _p.fromBufferAttribute(rp, i); const k = 0.72 + rn(_p.x * 1.4 + 5, _p.y * 1.4 + _p.z * 2.1, 3) * 0.6; rp.setXYZ(i, _p.x * k, _p.y * k * 0.72, _p.z * k); } rg.computeVertexNormals(); rg.setAttribute('aEdge', new THREE.BufferAttribute(new Float32Array(rp.count).fill(1), 1));
    const R = []; for (let i = 0; i < N; i++) for (const side of [-1, 1]) if (rand() < 0.34 && !this.tunnelMask[i]) { const off = 14.5 + rand() * 16, x = this.px[i] + this.rx[i] * side * off, z = this.pz[i] + this.rz[i] * side * off, s = 0.25 + rand() * rand() * 2.4; if (near(x, z)[0] > 14) R.push({ x, y: this.heightAt(x, z)[0], z, yaw: rand() * 6, sx: s, sy: s, sz: s * (0.8 + rand() * 0.5), i }); }
    this._instances(rg, fx(new THREE.MeshStandardMaterial({ color: lin(0xa8866a), roughness: 0.95, map: null }), 'std'), R, { shadow: true, chunk: 90 });
    // utility poles with wires
    const P = [], wires = []; let prev = null; for (let i = 6; i < N; i += 12) { if (this.tunnelMask[i] || this.tunnelMask[(i + 12) % N]) { prev = null; continue; } const x = this.px[i] + this.rx[i] * 17.5, z = this.pz[i] + this.rz[i] * 17.5, y = this.heightAt(x, z)[0]; P.push({ x, y, z, yaw: this.psi[i], i }); if (prev) for (const o of [-1, 0, 1]) for (let s = 0; s < 6; s++) for (const t of [s / 6, (s + 1) / 6]) wires.push(lerp(prev[0], x, t) + this.rx[i] * o, lerp(prev[1], y, t) + 9.3 - 4 * 0.9 * t * (1 - t), lerp(prev[2], z, t) + this.rz[i] * o); prev = [x, y, z]; }
    this._instances(mergeGeos([part(new THREE.CylinderGeometry(0.12, 0.17, 10.4, 7), linHex(0x5b4632), 0, 4.8, 0), box(2.4, 0.14, 0.14, linHex(0x4d3b2a), 0, 9.1, 0), ...[-1, 0, 1].map((o) => part(new THREE.CylinderGeometry(0.05, 0.07, 0.2, 6), linHex(0x8a9a9a), o, 9.27, 0))]), vcolor({ roughness: 0.9 }), P, { shadow: true, chunk: 120 });
    const wg = new THREE.BufferGeometry(); wg.setAttribute('position', new THREE.Float32BufferAttribute(wires, 3)); this.group.add(new THREE.LineSegments(wg, fx(new THREE.LineBasicMaterial({ color: 0x0a0806 }), 'line')));
    // roadside wreck fires (smoke is emitted by the race while the player is close)
    for (const f of [0.10, 0.31, 0.52, 0.74]) { const i = Math.floor(f * N), sd = f < 0.4 ? 1 : -1, x = this.px[i] + this.rx[i] * sd * 15.6, z = this.pz[i] + this.rz[i] * sd * 15.6; if (!this.tunnelMask[i]) { this.fires.push({ x, y: this.heightAt(x, z)[0] + 0.2, z, i, yaw: this.psi[i] + 0.7 }); this._lamp(x, this.py[i] + 2.2, z, [1, 0.45, 0.12], 20, i); } }
    const wreck = A.mesh.sedan_1; if (wreck) this._instances(wreck, fx(new THREE.MeshStandardMaterial({ color: 0x0b0908, roughness: 0.95, metalness: 0.3 }), 'std'), this.fires.map((f) => ({ ...f, y: f.y - 0.35 })), { shadow: true });
  }

  /** Fine strip beside the road that carries the terrain right up to the asphalt. */
  _verge(mat, offs, hAt, tunDepth) {
    const N = this.N, chunks = 16, per = Math.ceil(N / chunks), M = offs.length;
    for (const side of [-1, 1]) for (let c = 0; c < chunks; c++) {
      const pos = [], ed = [], idx = [], i0 = c * per, i1 = Math.min(N, i0 + per);
      for (let i = i0; i <= i1; i++) { const k = i % N; for (const o of offs) { const tight = Math.abs(this.kap[k]) > 1e-4 && Math.sign(this.kap[k]) !== side ? Math.min(o, 0.8 / Math.abs(this.kap[k])) : o, x = this.px[k] + this.rx[k] * side * tight, z = this.pz[k] + this.rz[k] * side * tight; pos.push(x, hAt(x, z, tight, k), z); ed.push(smoothstep(22, 13, o)); } }
      for (let i = 0; i < i1 - i0; i++) { if (tunDepth && tunDepth[(i0 + i) % N] > 1) continue; for (let j = 0; j < M - 1; j++) { const a = i * M + j; if (side < 0) idx.push(a, a + M, a + 1, a + 1, a + M, a + M + 1); else idx.push(a, a + 1, a + M, a + 1, a + M + 1, a + M); } }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('aEdge', new THREE.Float32BufferAttribute(ed, 1)); g.setIndex(idx); g.computeVertexNormals(); const m = new THREE.Mesh(g, mat); m.receiveShadow = true; this.group.add(m);
    }
  }

  /* ================================================================ buildings (docks + city) */
  _buildingMesh(list) { // {x,z,y0,w,h,d,yaw,tile,lit,shop,tint,i}
    const geo = new THREE.BoxGeometry(1, 1, 1), mat = buildingMaterial(); geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 0.87);
    for (const im of this._instances(geo, mat, list.map((b) => ({ ...b, y: b.y0 + b.h / 2, sx: b.w, sy: b.h, sz: b.d })), { shadow: true, chunk: 90 })) {
      const n = im.count, a = new Float32Array(n * 4), t = new Float32Array(n * 3); im.userData.items.forEach((b, k) => { a.set([b.tile, b.seed, b.lit || 0, b.shop || 0], k * 4); t.set(b.tint, k * 3); });
      im.geometry.setAttribute('aB', new THREE.InstancedBufferAttribute(a, 4)); im.geometry.setAttribute('aTint', new THREE.InstancedBufferAttribute(t, 3));
    }
  }
  _placer() { const grid = new Map(), c = 40, near = (x, z, r) => { const i = Math.floor(x / c), j = Math.floor(z / c); for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) for (const p of grid.get((i + a) + ',' + (j + b)) || []) if (Math.hypot(p[0] - x, p[1] - z) < p[2] + r) return true; return false; }; return { near, add: (x, z, r) => { const k = Math.floor(x / c) + ',' + Math.floor(z / c); (grid.get(k) || grid.set(k, []).get(k)).push([x, z, r]); } }; }
  _flatGround(mat, y, size) { const g = new THREE.PlaneGeometry(size, size, 8, 8).rotateX(-Math.PI / 2), n = g.attributes.position.count; g.setAttribute('aEdge', new THREE.BufferAttribute(new Float32Array(n).fill(1), 1)); g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3).fill(0.5), 3)); const uv = g.attributes.uv; for (let i = 0; i < n; i++) uv.setXY(i, uv.getX(i) * size, uv.getY(i) * size); const b = this.mapBounds, m = new THREE.Mesh(g, mat); m.position.set((b.minX + b.maxX) / 2, y, (b.minZ + b.maxZ) / 2); m.receiveShadow = true; this.group.add(m); return m; }

  _streetLights(step, color, power, on) {
    const L = [], N = this.N; for (let i = 3, n = 0; i < N; i += step, n++) { if (this.tunnelMask[i] || this.tunnelMask[(i + 3) % N]) continue; const sd = n % 2 ? 1 : -1, off = this.width / 2 + 1.0; L.push({ x: this.px[i] + this.rx[i] * sd * off, y: this.py[i], z: this.pz[i] + this.rz[i] * sd * off, yaw: this.psi[i] + (sd > 0 ? 0 : Math.PI), i, sd }); }
    const c = linHex(0x4b4e52); // local -x points back over the road for either side
    this._instances(mergeGeos([part(new THREE.CylinderGeometry(0.09, 0.16, 9, 8), c, 0, 4.5, 0), part(new THREE.CylinderGeometry(0.06, 0.07, 3.2, 6), c, 1.5, 9.2, 0, 0, 0, Math.PI / 2 - 0.18), box(1.0, 0.14, 0.36, c, 3.1, 9.42, 0), part(new THREE.CylinderGeometry(0.26, 0.3, 0.5, 8), c, 0, 0.25, 0)]), vcolor({ roughness: 0.5, metalness: 0.6 }), L, { shadow: true, chunk: 120 });
    if (on) { this._instances(box(0.8, 0.05, 0.28, 0xffffff, 3.1, 9.33, 0), new THREE.MeshBasicMaterial({ color: lin(color).multiplyScalar(9) }), L, { receive: false }); const k = lin(color); for (const l of L) { const x = l.x - this.rx[l.i] * l.sd * 3.1, z = l.z - this.rz[l.i] * l.sd * 3.1; this._lamp(x, l.y + 9.2, z, [k.r, k.g, k.b], power, l.i); this._glowPoint(x, l.y + 9.25, z, k.r * 1.3, k.g * 1.3, k.b * 1.3, 3.4); } }
  }

  /* ================================================================ MIDNIGHT DOWNTOWN */
  _buildCity(quality) {
    const N = this.N, W = this.width / 2, rand = rng(this.cfg.seed), near = this._roadDist(), pl = this._placer(), B = [], th = this.theme, tints = [[1, 1, 1], [0.85, 0.82, 0.8], [1.1, 1.02, 0.92], [0.8, 0.86, 0.95]];
    this._jersey(); this._ribbon([[W - 0.5, -0.02, 0x55524d], [W + 0.7, 0.16, 0x8d8a83], [W + 6.5, 0.16, 0x85827b], [W + 6.6, -8, 0x55524d]], [1, -1], concreteMaterial({ roughness: 0.42, envMapIntensity: 0.8 }, 3), { skipTunnel: true });
    this._flatGround(concreteMaterial({ roughness: 0.5 }, 9), -0.5, 4200);
    const add = (x, z, w, d, h, yaw, y0, tile, i, shop = 1) => B.push({ x, z, w, d, h, yaw, y0, tile, lit: 0.30 + rand() * 0.35, shop, seed: rand(), tint: tints[(rand() * 4) | 0], i });
    for (let row = 0; row < (quality >= 1 ? 3 : 2); row++) for (let i = 0; i < N; i += row ? 5 : 3) for (const side of [-1, 1]) {
      if (this.tunnelMask[i] && row === 0) continue; const w = 3.5 * (3 + ((rand() * 5) | 0)), d = 3.5 * (3 + ((rand() * 4) | 0)), r = Math.hypot(w, d) / 2, off = W + 7.5 + w / 2 + row * 34 + (row ? rand() * 12 : 0), x = this.px[i] + this.rx[i] * side * off, z = this.pz[i] + this.rz[i] * side * off, [rd, bi] = near(x, z);
      if (rd < W + 6.6 + w / 2 - 0.5 || pl.near(x, z, r * 0.70)) continue; pl.add(x, z, r * 0.70);
      const h = 3.5 * Math.round((row === 0 ? 5 + rand() * 13 : 9 + rand() * 26)), tile = [0, 1, 2, 3, 4, 6, 2, 0][(rand() * 8) | 0], y0 = Math.min(0, this.py[bi]) - 0.2 + Math.max(0, this.py[bi]) * (row ? 0 : 1); add(x, z, w, d, h, this.psi[i], y0, tile, i);
      if (rand() < 0.8) add(x + rand() * 3, z, w * 0.34, d * 0.34, h + 3.2, this.psi[i], y0, -1, i, 0); if (h > 70 && rand() < 0.5) add(x, z, w * 0.66, d * 0.66, h + 3.5 * (3 + ((rand() * 6) | 0)), this.psi[i], y0, tile, i, 0);
      if (h > 60) this._glowPoint(x, y0 + h + 5, z, 1.6, 0.06, 0.04, 2.6);
    }
    const b = this.mapBounds, cx = (b.minX + b.maxX) / 2, cz = (b.minZ + b.maxZ) / 2; for (let k = 0; k < 230; k++) { const a = rand() * 6.283, r = 620 + rand() * 800, x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r; if (near(x, z)[0] < 120) continue; add(x, z, 28 + ((rand() * 5) | 0) * 7, 28 + ((rand() * 5) | 0) * 7, 3.5 * Math.round(16 + rand() * 60), rand() * 3, -1, [2, 6, 1, 4][(rand() * 4) | 0], near(x, z)[1], 0); }
    this._buildingMesh(B); this._streetLights(9, th.lamp, 30, true);
    // blade signs (invented names) on the front row
    const [c, x2] = makeCanvas(1024, 512), words = ['HOTEL', 'NOODLES', 'CINEMA', 'BAR 24', 'KARAOKE', 'PHARMACY', 'ARCADE', 'COFFEE'], hue = ['#ff4b5c', '#ffd166', '#4fc3f7', '#ff7ad1', '#7af0c0', '#58e07a', '#c79bff', '#ffb066']; x2.textAlign = 'center'; x2.textBaseline = 'middle'; x2.fillStyle = '#000'; x2.fillRect(0, 0, 1024, 512);
    words.forEach((w, i) => { const px = (i % 4) * 256 + 128, py = Math.floor(i / 4) * 256 + 128; x2.font = '700 54px "Arial Narrow", Arial, sans-serif'; x2.strokeStyle = hue[i]; x2.lineWidth = 7; x2.strokeRect(px - 112, py - 52, 224, 104); x2.fillStyle = i % 2 ? '#fff' : hue[i]; x2.fillText(w, px, py + 3, 196); });
    const sg = new THREE.PlaneGeometry(1, 1), S = []; for (const q of B) { if (S.length > 90) break; if (!q.shop || rand() > 0.45) continue; const [rd, i] = near(q.x, q.z); if (rd > 45) continue; const sd = (q.x - this.px[i]) * this.rx[i] + (q.z - this.pz[i]) * this.rz[i] > 0 ? 1 : -1, off = W + 6.2; S.push({ x: this.px[i] + this.rx[i] * sd * off, y: this.py[i] + 6 + rand() * 7, z: this.pz[i] + this.rz[i] * sd * off, yaw: this.psi[i] + Math.PI, sx: 4.2, sy: 2.1, sz: 1, i, cell: (rand() * 8) | 0 }); }
    if (S.length) { const cell = new Float32Array(S.length), m = new THREE.ShaderMaterial({ side: THREE.DoubleSide, uniforms: { uMap: { value: canvasTexture(c, { repeat: false }) } }, vertexShader: 'attribute float aCell; varying vec2 vUv; void main(){ vUv=vec2((uv.x+mod(aCell,4.))/4.,(uv.y*.5+.25+1.-floor(aCell/4.))/2.); gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.); }', fragmentShader: 'uniform sampler2D uMap; varying vec2 vUv; void main(){ vec3 t=pow(texture2D(uMap,gl_FrontFacing?vUv:vUv).rgb,vec3(2.2)); gl_FragColor=vec4(t*4.5+.004,1.); }' });
      const im = this._instances(sg, m, S, { receive: false })[0]; S.forEach((s, n) => { cell[n] = s.cell; const k = lin(parseInt(hue[s.cell].slice(1), 16)); this._lamp(s.x, s.y, s.z, [k.r, k.g, k.b], 13, s.i); }); im.geometry.setAttribute('aCell', new THREE.InstancedBufferAttribute(cell, 1)); }
    const T = []; for (let i = 0; i < N; i += 5) for (const sd of [-1, 1]) if (!this.tunnelMask[i] && rand() < 0.5) T.push({ x: this.px[i] + this.rx[i] * sd * (W + 4), y: this.py[i], z: this.pz[i] + this.rz[i] * sd * (W + 4), s: 6 + rand() * 3, cell: [2, 4, 5][(rand() * 3) | 0], flip: rand() < 0.5 ? 1 : 0, tint: rand() * 0.6, i }); this._trees(T);
  }

  /* ================================================================ IRONPORT DOCKS */
  _buildDocks() {
    const N = this.N, W = this.width / 2, rand = rng(this.cfg.seed), near = this._roadDist(), pl = this._placer(), B = [], C = [];
    this._jersey(0xb8b3a8); this._ribbon([[W - 0.6, -0.03, 0x7d786f], [W + 8, -0.05, 0x8d887e]], [1, -1], concreteMaterial({}, 6), { skipTunnel: true }); this._flatGround(concreteMaterial({}, 11), -0.12, 1500);
    const water = this._flatGround(fx(new THREE.MeshStandardMaterial({ color: new THREE.Color(0.012, 0.035, 0.045), roughness: 0.12, metalness: 0, envMapIntensity: 1.1 }), 'std'), -3, 5200); water.receiveShadow = false;
    const cols = [[0.30, 0.055, 0.03], [0.03, 0.10, 0.24], [0.05, 0.17, 0.10], [0.42, 0.20, 0.03], [0.36, 0.36, 0.34], [0.20, 0.03, 0.03], [0.04, 0.19, 0.24], [0.30, 0.28, 0.22]];
    const cont = (x, z, y0, yaw, len, i) => C.push({ x, z, w: 2.44, d: len, h: 2.6, yaw, y0, tile: -2, seed: rand(), tint: cols[(rand() * cols.length) | 0].map((v) => v * (0.7 + rand() * 0.6)), i });
    for (let i = 0; i < N; i += 4) for (const sd of [-1, 1]) {
      if (this.tunnelMask[i]) continue; const t = rand(), yaw = this.psi[i];
      const at = (off, along) => [this.px[i] + this.rx[i] * sd * off + this.tx[i] * along, this.pz[i] + this.rz[i] * sd * off + this.tz[i] * along];
      if (t < 0.60) { for (let r = 0; r < 4; r++) { const [x, z] = at(W + 5 + r * 2.8, 0); if (near(x, z)[0] < W + 4 || pl.near(x, z, 1.0)) continue; const h = 1 + ((rand() * (r ? 5 : 3.4)) | 0); for (let k = 0; k < h; k++) cont(x, z, this.py[i] - 0.05 + k * 2.6, yaw, 12.1, i); pl.add(x, z, 1.3); } }
      else if (t < 0.76) { const w = 21 + ((rand() * 4) | 0) * 7, d = 28, off = W + 9 + w / 2, [x, z] = at(off, 0), r = Math.hypot(w, d) / 2; if (near(x, z)[0] > W + 5 + w / 2 && !pl.near(x, z, r * 0.8)) { pl.add(x, z, r * 0.85); B.push({ x, z, w, d, h: 14, yaw, y0: this.py[i] - 0.1, tile: 5, lit: 0, shop: 0, seed: rand(), tint: [[1.3, 1.3, 1.25], [1, 1.05, 1.1], [1.35, 1.1, 0.9]][(rand() * 3) | 0], i }); } }
    }
    for (let k = 0; k < 420; k++) { const a = rand() * 6.283, b = this.mapBounds, x = (b.minX + b.maxX) / 2 + Math.cos(a) * rand() * 520, z = (b.minZ + b.maxZ) / 2 + Math.sin(a) * rand() * 620, [d, i] = near(x, z); if (d < 46 || d > 260 || pl.near(x, z, 9)) continue; pl.add(x, z, 8); const h = 2 + ((rand() * 5) | 0); for (let r = 0; r < 4; r++) for (let q = 0; q < h - ((rand() * 2) | 0); q++) cont(x + r * 2.7, z, q * 2.6 - 0.1, 0, 12.1, i); }
    const b = this.mapBounds; for (let k = 0; k < 90; k++) { const x = b.minX - 900 + rand() * (b.maxX - b.minX + 1800), z = b.minZ - 900 + rand() * (b.maxZ - b.minZ + 1800), [d, i] = near(x, z); if (d < 480) continue; B.push({ x, z, w: 28 + rand() * 40, d: 28 + rand() * 40, h: 20 + rand() * 70, yaw: rand() * 3, y0: -3, tile: [1, 2, 3, 4][(rand() * 4) | 0], lit: 0, shop: 0, seed: rand(), tint: [1, 1, 1], i }); }
    this._buildingMesh(B.concat(C));
    // ship-to-shore cranes
    const R = linHex(0xc2452a), Y = linHex(0xd9d5cc), D = linHex(0x3b3f44), cr = []; for (const [x, z] of [[-9, -7], [9, -7], [-9, 7], [9, 7]]) cr.push(box(1.3, 34, 1.3, R, x, 17, z)); for (const z of [-7, 7]) cr.push(box(19, 1.2, 1.1, R, 0, 13, z), box(19, 1.6, 1.3, R, 0, 34, z)); for (const x of [-9, 9]) cr.push(box(1.1, 1.2, 14, R, x, 13, 0), box(1.1, 1.4, 14, R, x, 34, 0), box(0.8, 24, 0.8, R, x, 23, 0, 0.55, 0, 0));
    cr.push(box(78, 1.6, 1.4, R, 14, 36, -2.4), box(78, 1.6, 1.4, R, 14, 36, 2.4), box(6, 4.2, 6, Y, -13, 38.5, 0), box(4.2, 3, 3, Y, 16, 33.6, 0), box(1.0, 22, 1.0, R, 4, 46, -2.4), box(1.0, 22, 1.0, R, 4, 46, 2.4), box(1.2, 1.2, 6, R, 4, 57, 0)); for (const z of [-2.4, 2.4]) cr.push(box(50, 0.3, 0.3, D, 27, 46.6, z, 0, 0, -0.44), box(26, 0.3, 0.3, D, -9, 46.5, z, 0, 0, 0.9)); for (let k = -5; k < 11; k++) cr.push(box(0.25, 0.25, 4.8, R, k * 4.6, 36, 0)); for (const x of [-9, 9]) for (const z of [-7, 7]) cr.push(box(2.0, 1.6, 4.2, D, x, 0.8, z));
    const L = []; for (let i = 20; i < N; i += 46) for (const sd of [1, -1]) { const off = 74 + rand() * 20, x = this.px[i] + this.rx[i] * sd * off, z = this.pz[i] + this.rz[i] * sd * off; if (near(x, z)[0] < 60 || pl.near(x, z, 14)) continue; pl.add(x, z, 16); L.push({ x, y: -0.1, z, yaw: this.psi[i] + (sd > 0 ? 0 : Math.PI), i }); }
    this._instances(mergeGeos(cr), vcolor({ roughness: 0.55, metalness: 0.25 }), L, { shadow: true });
    this._streetLights(14, 0xfff0d0, 0, false);
    const T = []; for (let i = 0; i < N; i++) for (const sd of [-1, 1]) if (rand() < 0.10 && !this.tunnelMask[i]) { const o = W + 3 + rand() * 2; T.push({ x: this.px[i] + this.rx[i] * sd * o, y: this.py[i] - 0.1, z: this.pz[i] + this.rz[i] * sd * o, s: 1 + rand() * 1.4, cell: rand() < 0.5 ? 6 : 7, flip: 0, tint: rand(), i }); } if (T.length) this._trees(T);
  }

  /* ---------------------------------------------------------------- corner chevrons, start gantry */
  _buildSigns() {
    const N = this.N, L = []; for (let i = 0; i < N; i += 5) { const k = this.kap[(i + 6) % N]; if (Math.abs(k) < 0.0052 || this.tunnelMask[i]) continue; const sd = k > 0 ? 1 : -1, o = this.width / 2 + 0.9; L.push({ x: this.px[i] + this.rx[i] * sd * o, y: this.py[i], z: this.pz[i] + this.rz[i] * sd * o, yaw: this.psi[i] + Math.PI + sd * 0.35, sx: -sd, i }); }
    if (!L.length) return; const [c, x] = makeCanvas(128, 128); x.fillStyle = '#e8b417'; x.fillRect(0, 0, 128, 128); x.fillStyle = '#14130f'; x.beginPath(); for (const [a, b] of [[34, 14], [66, 14], [100, 64], [66, 114], [34, 114], [66, 64]]) x.lineTo(a, b); x.fill(); x.strokeStyle = '#14130f'; x.lineWidth = 5; x.strokeRect(4, 4, 120, 120);
    const t = canvasTexture(c, { repeat: false }); t.encoding = THREE.sRGBEncoding; this._instances(new THREE.PlaneGeometry(1.5, 1.5).translate(0, 1.9, 0), fx(new THREE.MeshStandardMaterial({ map: t, side: THREE.DoubleSide, roughness: 0.5, emissive: 0xffffff, emissiveMap: t, emissiveIntensity: this.theme.night ? 0.5 : 0.03 }), 'chev'), L, { shadow: true });
    this._instances(mergeGeos([box(0.09, 2.0, 0.09, linHex(0x77746d), 0, 0.7, -0.06)]), vcolor({ metalness: 0.6 }), L.map((l) => ({ ...l, sx: 1 })), {});
  }

  _buildStartGate() {
    const W = this.width, g = new THREE.Group(), S = linHex(0x2b2d31), R = linHex(0xb8bcc2), parts = [];
    for (const sd of [-1, 1]) { const x = sd * (W / 2 + 1.6); for (const [a, b] of [[-0.45, -0.45], [0.45, -0.45], [-0.45, 0.45], [0.45, 0.45]]) parts.push(box(0.12, 9.6, 0.12, R, x + a, 4.8, b)); for (let k = 0; k < 9; k++) parts.push(box(0.9, 0.07, 0.07, R, x, 0.5 + k * 1.06, -0.45, 0, 0, k % 2 ? 0.8 : -0.8, 1), box(0.07, 0.07, 0.9, R, x - 0.45, 0.5 + k * 1.06, 0, k % 2 ? 0.8 : -0.8, 0, 0)); parts.push(box(1.8, 0.5, 1.8, linHex(0x8a857b), x, 0.2, 0)); }
    for (const [y, z] of [[9.5, -0.45], [9.5, 0.45], [8.6, -0.45], [8.6, 0.45]]) parts.push(box(W + 4.2, 0.12, 0.12, R, 0, y, z)); for (let k = 0; k < 24; k++) parts.push(box(1.35, 0.06, 0.06, R, -W / 2 - 1 + (k + 0.5) * 1.09, 9.05, -0.45, 0, 0, k % 2 ? 0.72 : -0.72)); parts.push(box(W * 0.62, 2.0, 0.24, S, 0, 7.7, -0.62));
    const fr = new THREE.Mesh(mergeGeos(parts), vcolor({ roughness: 0.4, metalness: 0.75 })); fr.castShadow = true; g.add(fr);
    const [c, x] = makeCanvas(1024, 128); x.fillStyle = '#101114'; x.fillRect(0, 0, 1024, 128); for (let i = 0; i < 8; i++) for (let j = 0; j < 4; j++) for (const o of [0, 768]) { x.fillStyle = (i + j) % 2 ? '#f2f2ee' : '#101114'; x.fillRect(o + i * 32, j * 32, 32, 32); } x.fillStyle = '#f7f4ec'; x.font = 'italic 900 78px "Arial Black", Arial, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText('START', 512, 68);
    const t = canvasTexture(c, { repeat: false }); t.encoding = THREE.sRGBEncoding; const ban = new THREE.Mesh(new THREE.PlaneGeometry(W * 0.61, 1.85), fx(new THREE.MeshStandardMaterial({ map: t, roughness: 0.5, emissive: 0xffffff, emissiveMap: t, emissiveIntensity: this.theme.night ? 1.4 : 0.12 }), 'chev')); ban.position.set(0, 7.7, -0.76); ban.rotation.y = Math.PI; g.add(ban);
    const [c2, x2] = makeCanvas(384, 64); for (let i = 0; i < 24; i++) for (let j = 0; j < 4; j++) { x2.fillStyle = (i + j) % 2 ? 'rgba(226,222,208,.88)' : 'rgba(18,18,19,.8)'; x2.fillRect(i * 16, j * 16, 16, 16); } const t2 = canvasTexture(c2, { repeat: false }); t2.encoding = THREE.sRGBEncoding;
    const line = new THREE.Mesh(new THREE.PlaneGeometry(W - 3.4, 3).rotateX(-Math.PI / 2), fx(new THREE.MeshStandardMaterial({ map: t2, transparent: true, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }), 'std')); line.position.y = 0.02; line.receiveShadow = true; g.add(line);
    g.position.set(this.px[0], this.py[0], this.pz[0]); g.rotation.y = this.psi[0]; this.group.add(g);
  }

  /* ---------------------------------------------------------------- per-frame */
  update(dt, camera, viewH, focus) {
    this.time += dt; G.uTime.value = this.time; this.sky.position.copy(camera.position);
    if (this.glowMat) this.glowMat.uniforms.uScale.value = viewH / (2 * Math.tan((camera.fov * Math.PI) / 360));
    const f = focus || camera.position;
    // shadow window: snapped to whole texels so edges do not crawl
    if (this.sun.castShadow) { camera.getWorldDirection(_p); const l = Math.hypot(_p.x, _p.z) || 1, tx = camera.position.x + (_p.x / l) * 36, tz = camera.position.z + (_p.z / l) * 36, q = 96 / this.sun.shadow.mapSize.x * 4, sx = Math.round(tx / q) * q, sz = Math.round(tz / q) * q; this.sun.target.position.set(sx, f.y, sz); this.sun.position.copy(this.sunDir).multiplyScalar(200).add(this.sun.target.position); this.sun.target.updateMatrixWorld(); }
    // nearest ten lamps light the road
    G.uLampN.value = 0; if (this.lamps.length) { const near = this._near || (this._near = []); near.length = 0; const LN = G.uHQ.value > 0.5 ? 10 : 6; for (const l of this.lamps) { const dx = l.x - camera.position.x, dz = l.z - camera.position.z, fwd = dx * camera.matrixWorld.elements[8] + dz * camera.matrixWorld.elements[10], d = dx * dx + dz * dz; if (fwd > 25 || d > 40000) continue; near.push([d, l]); } near.sort((a, b) => a[0] - b[0]); G.uLampN.value = Math.min(near.length, LN); for (let i = 0; i < LN; i++) { const n = near[i], P = G.uLampPos.value[i], K = G.uLampCol.value[i]; if (n) { const l = n[1], fade = clamp((40000 - n[0]) / 16000, 0, 1), fl = l.w === 20 ? 0.75 + Math.random() * 0.5 : 1; P.set(l.x, l.y, l.z, l.w * fade * fl); K.set(...l.c); } else { P.w = 0; K.set(0, 0, 0); } } }
  }

  dispose() {
    this.group.traverse((o) => {
      if (o.geometry && !o.geometry.userData.shared) o.geometry.dispose(); if (o.isInstancedMesh) o.dispose(); if (o.customDepthMaterial) o.customDepthMaterial.dispose();
      const m = o.material; if (!m) return;
      for (const mm of Array.isArray(m) ? m : [m]) { for (const k in mm) { const t = mm[k]; if (t && t.isTexture && !(t.userData && t.userData.shared)) t.dispose(); } if (mm.uniforms) for (const k in mm.uniforms) { const t = mm.uniforms[k].value; if (t && t.isTexture && !(t.userData && t.userData.shared)) t.dispose(); } mm.dispose(); }
    });
    if (this.sun.shadow.map) this.sun.shadow.map.dispose(); if (this.envRT) this.envRT.dispose();
  }
}
