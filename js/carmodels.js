// Car models: high-detail meshes (derived from the CC-BY "Car Concept" model by Eric Chadwick / DGG) with PBR paint, two detail levels and a light shadow proxy.
import { THREE, clamp, damp, part, box, mergeGeos, canvasTexture, makeCanvas } from './util.js';
import { A } from './assets.js';
import { G, fx, lin, carMaterial, glassMaterial, finish } from './materials.js';

const cyl = (r1, r2, h, seg = 12) => new THREE.CylinderGeometry(r1, r2, h, seg);
const EXHAUST = { vortex: [[0.38, 0.31, -2.0]], raptor: [[0.58, 0.27, -2.08]], phantom: [[0.67, 0.26, -2.14]], stinger: [[0.52, 0.28, -2.05]], nova: [[0.53, 0.32, -2.1]], aurora: [[0.37, 0.31, -2.02]], spectre: [[0.51, 0.32, -2.1]] };

let SH = null;
function shared() {
  if (SH) return SH;
  const mk = (m) => { m.userData.shared = true; return m; };
  const tex = (w, h, draw) => { const [c, x] = makeCanvas(w, h); draw(x); const t = canvasTexture(c, { repeat: false }); t.userData = { shared: true }; return t; };
  // soft contact shadow under the body
  const contact = tex(128, 256, (x) => { x.filter = 'blur(13px)'; x.fillStyle = '#fff'; x.fillRect(30, 30, 68, 196); x.filter = 'blur(5px)'; for (const [a, b] of [[26, 52], [86, 52], [26, 178], [86, 178]]) x.fillRect(a, b, 16, 30); });
  const pool = tex(128, 256, (x) => { x.filter = 'blur(9px)'; for (const cx of [48, 80]) { const g = x.createLinearGradient(0, 250, 0, 0); g.addColorStop(0, 'rgba(255,255,255,.75)'); g.addColorStop(0.35, 'rgba(255,255,255,.32)'); g.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = g; x.beginPath(); x.moveTo(cx - 8, 244); x.lineTo(cx + 8, 244); x.lineTo(cx + 34, 14); x.lineTo(cx - 34, 14); x.fill(); } });
  SH = {
    contact: mk(fx(new THREE.MeshBasicMaterial({ map: contact, color: 0x000000, alphaMap: contact, transparent: true, opacity: 0.8, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), 'contact')),
    pool: mk(new THREE.MeshBasicMaterial({ map: pool, color: new THREE.Color(1.0, 0.93, 0.8), transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 })),
    proxy: mk(new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false })),
    flameCore: mk(new THREE.MeshBasicMaterial({ color: new THREE.Color(5, 7, 12), transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false })),
    flameOuter: mk(new THREE.MeshBasicMaterial({ color: new THREE.Color(0.35, 1.0, 3.6), transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false })),
    shield: mk(new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      uniforms: { uTime: G.uTime, uColor: { value: new THREE.Color(0.1, 1.0, 0.42) } },
      vertexShader: 'varying vec3 vN,vV,vP; void main(){ vec4 mv=modelViewMatrix*vec4(position,1.); vN=normalize(normalMatrix*normal); vV=normalize(-mv.xyz); vP=position; gl_Position=projectionMatrix*mv; }',
      fragmentShader: 'uniform float uTime; uniform vec3 uColor; varying vec3 vN,vV,vP; void main(){ float f=pow(1.-abs(dot(vN,vV)),3.); float h=.5+.5*sin(vP.y*14.+uTime*5.); gl_FragColor=vec4(uColor*(f*1.6+h*.05),1.); }',
    })),
    shieldGeo: new THREE.SphereGeometry(1, 24, 16), planeGeo: new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
    core: new THREE.ConeGeometry(0.045, 0.8, 8).rotateX(-Math.PI / 2).translate(0, 0, -0.4), outer: new THREE.ConeGeometry(0.10, 1.2, 8).rotateX(-Math.PI / 2).translate(0, 0, -0.6),
  };
  for (const k of ['shieldGeo', 'planeGeo', 'core', 'outer']) SH[k].userData.shared = true;
  return SH;
}

export function buildCarModel(cfg, paintHex, accentHex = cfg.accent) {
  const S = shared(), id = cfg.id, I = A.cars[id], g0 = A.mesh[id + '_0'], g1 = A.mesh[id + '_1'], g2 = A.mesh[id + '_2'], bb = g0.boundingBox, L = bb.max.z - bb.min.z, H = bb.max.y, W = 2.0;
  const root = new THREE.Group(), chassis = new THREE.Group(); root.rotation.order = 'YXZ'; root.add(chassis);
  // body, wheels, cabin and windows: the same shader with different dirt and tint
  const mat = carMaterial(paintHex, accentHex), U = mat.userData.u, matW = carMaterial(paintHex, accentHex), matIn = carMaterial(paintHex, accentHex), matG = glassMaterial(); matW.userData.u.uTail = matIn.userData.u.uTail = U.uTail; matIn.userData.u.uDirtAmt.value = 0; matIn.userData.u.uFlake.value = 0;
  const hi = new THREE.Mesh(g0, mat), lo = new THREE.Mesh(g1, mat), far = new THREE.Mesh(g2, mat), proxy = new THREE.Mesh(g2, S.proxy); far.visible = false; far.receiveShadow = true; proxy.castShadow = true; hi.receiveShadow = lo.receiveShadow = true; lo.visible = false; chassis.add(hi, lo, far, proxy);
  // see-through windows with a driver, seat and cabin behind them (showroom detail only)
  const E = A.cockpit[id].eye, cabin = new THREE.Group(), glass = new THREE.Mesh(A.mesh[id + '_g'], matG), tub = new THREE.Mesh(A.mesh[id + '_cx'], matIn), crew = new THREE.Mesh(A.mesh.crew, matIn), helmet = new THREE.Mesh(A.mesh.helmet, matIn); glass.renderOrder = 4; crew.position.set(E[0], E[1], E[2]); helmet.position.set(E[0], E[1] + 0.012, E[2] - 0.085); tub.receiveShadow = crew.receiveShadow = helmet.receiveShadow = true; cabin.add(tub, crew, helmet); chassis.add(cabin, glass); let inside = false;
  const wheels = [];
  for (const [x, z, front] of [[I.fx, I.fz, 1], [-I.fx, I.fz, 1], [I.rx, I.rz, 0], [-I.rx, I.rz, 0]]) {
    const pivot = new THREE.Group(), flip = new THREE.Group(), spin = new THREE.Group(); pivot.position.set(x, I.r, z); if (x < 0) flip.rotation.y = Math.PI; pivot.add(flip); flip.add(spin);
    const a = new THREE.Mesh(A.mesh[id + '_w0'], matW), b = new THREE.Mesh(A.mesh[id + '_w1'], matW); a.receiveShadow = b.receiveShadow = true; b.visible = false; spin.add(a, b); root.add(pivot); wheels.push({ pivot, spin, front: !!front, dir: x < 0 ? -1 : 1, a, b });
  }
  const contact = new THREE.Mesh(S.planeGeo, S.contact); contact.scale.set(3.0, 1, L * 1.30); contact.position.set(0, 0.025, (bb.max.z + bb.min.z) / 2); contact.renderOrder = 1; root.add(contact);
  const pool = new THREE.Mesh(S.planeGeo, S.pool); pool.scale.set(9, 1, 26); pool.position.set(0, 0.05, L / 2 + 12.4); pool.renderOrder = 2; pool.visible = false; root.add(pool);
  const flames = []; for (const [x, y, z] of EXHAUST[id]) for (const sd of id === 'stinger' ? [1] : [1, -1]) { const g = new THREE.Group(); g.position.set(x * sd, y, z); g.add(new THREE.Mesh(S.core, S.flameCore), new THREE.Mesh(S.outer, S.flameOuter)); g.visible = false; chassis.add(g); flames.push(g); }
  const shield = new THREE.Mesh(S.shieldGeo, S.shield); shield.scale.set(1.55, 1.15, L * 0.6); shield.position.y = 0.6; shield.visible = false; root.add(shield);
  let lod = 0, dark = 0, dirt = 0.16 + Math.random() * 0.08;
  return {
    root, chassis, wheels, flames, shield, dims: { L, H, W }, wheelR: I.r, uniforms: U, wheelUniforms: matW.userData.u, contact, proxy,
    setPaint(hex) { for (const m of [mat, matIn]) m.color.copy(lin(hex)); U.uFlake.value = finish(hex); },
    /** The driver's own view draws its own cabin, so this one steps aside. */
    setInside(on) { inside = on; cabin.visible = glass.visible = lod === 0 && !on; },
    setShieldColor() {},
    /** 0 = showroom mesh, 1 = race mesh, 2 = single light mesh for the distance. */
    setLod(n) { if (n === lod) return; lod = n; hi.visible = n === 0; cabin.visible = glass.visible = n === 0 && !inside; lo.visible = n === 1; far.visible = n === 2; for (const w of wheels) { w.pivot.visible = n < 2; w.a.visible = n === 0; w.b.visible = n === 1; } },
    setShadow(on) { proxy.visible = on; },
    /** Push vehicle state into the scene graph. inTunnel dims the sky reflections. */
    sync(v, time, dt, inTunnel) {
      const hop = v.hop || 0; root.position.set(v.x, v.y + hop, v.z); contact.position.y = 0.025 - hop; contact.visible = lod < 2 && hop < 1.5; root.rotation.set(v.pitch, v.yaw, v.roll); chassis.rotation.set(v.bodyPitch, 0, v.bodyRoll); if (hop > 0) { root.rotation.z += v.flip; const k = (1 - Math.cos(v.flip)) * 0.55; root.position.y += k; }
      for (const w of wheels) { w.spin.rotation.x = v.wheelAngle * w.dir; if (w.front) w.pivot.rotation.y = v.steerVis * 0.42; }
      dark = damp(dark, inTunnel ? 1 : 0, 5, dt || 0.016); mat.envMapIntensity = matW.envMapIntensity = matG.envMapIntensity = 1 - dark * 0.72; matIn.envMapIntensity = 0.7 - dark * 0.4;
      helmet.rotation.set(v.bodyPitch * 1.5, v.steerVis * 0.38, v.steerVis * 0.10);
      // dirt builds up slowly with distance, faster off the racing line; damage leaves scorch marks
      dirt = Math.min(0.62, dirt + (dt || 0) * (v.kmh / 200) * (Math.abs(v.d) > 9 ? 0.012 : 0.0028)); U.uDirtAmt.value = dirt; matW.userData.u.uDirtAmt.value = dirt * 0.45; U.uHurt.value = damp(U.uHurt.value, v.wreckT > 0 ? 1 : clamp((70 - v.health) / 85, 0, 0.8), 4, dt || 0.016);
      const night = G.uNight.value; U.uTail.value = v.wreckT > 0 ? 0.05 : v.input.brake > 0.2 ? 7 : 0.7 + night * 1.6 + dark; pool.visible = night > 0.5 || dark > 0.5;
      const f = v.nitroOn, k = f ? 1.3 + Math.sin(time * 70) * 0.25 + Math.random() * 0.4 : 0; for (const fl of flames) { fl.visible = f; if (f) fl.scale.set(1, 1, k); }
      shield.visible = v.shieldT > 0 && !(v.shieldT < 1.2 && ((time * 14) | 0) % 2);
    },
    dispose() { mat.dispose(); matW.dispose(); matIn.dispose(); matG.dispose(); },
  };
}

/* ------------------------------------------------------------------ traffic + props */
export function trafficGeometries() { return { geo: { sedan: A.mesh.sedan_1, van: A.mesh.suv_1, truck: A.mesh.truck_1 }, far: { sedan: A.mesh.sedan_2, van: A.mesh.suv_2, truck: A.mesh.truck_2 }, radius: { sedan: 1.05, van: 1.1, truck: 1.3 }, len: { sedan: 2.2, van: 2.3, truck: 3.8 }, h: { sedan: 0.7, van: 0.85, truck: 1.6 } }; }
const toLinear = (g) => { const c = g.attributes.color.array; for (let i = 0; i < c.length; i++) c[i] = Math.pow(c[i], 2.2); return g; };
export function buildObstacleGeometries() {
  const O = 0xe8541a, Wt = 0xe9e6de, K = 0x1b1b1c;
  const cone = mergeGeos([part(cyl(0.035, 0.17, 0.72, 16), O, 0, 0.39, 0), part(cyl(0.085, 0.118, 0.13, 16), Wt, 0, 0.46, 0), part(cyl(0.125, 0.145, 0.09, 16), Wt, 0, 0.27, 0), part(new THREE.BoxGeometry(0.42, 0.05, 0.42), K, 0, 0.025, 0)]);
  const sh = new THREE.Shape(); [[-0.34, 0], [-0.30, 0.10], [-0.17, 0.36], [-0.11, 0.86], [0.11, 0.86], [0.17, 0.36], [0.30, 0.10], [0.34, 0]].forEach((p, i) => (i ? sh.lineTo(...p) : sh.moveTo(...p)));
  const jb = new THREE.ExtrudeGeometry(sh, { depth: 3.2, bevelEnabled: true, bevelSize: 0.02, bevelThickness: 0.02, bevelSegments: 1 }).translate(0, 0, -1.6).rotateY(Math.PI / 2), jg = part(jb, 0xb6b0a4), st = [0, 1, 2, 3].map((i) => box(0.36, 0.20, 0.31, i % 2 ? Wt : 0xb8231a, -1.05 + i * 0.7, 0.70, 0));
  const block = mergeGeos([jg, ...st]);
  const barrel = mergeGeos([part(cyl(0.29, 0.29, 0.88, 20), 0xa8261c, 0, 0.44, 0), ...[0.02, 0.30, 0.58, 0.87].map((y) => part(cyl(0.305, 0.305, 0.035, 20), 0x8a1d15, 0, y, 0)), part(cyl(0.294, 0.294, 0.17, 20), 0xd8a21a, 0, 0.44, 0), part(cyl(0.04, 0.04, 0.04, 8), K, 0.14, 0.90, 0)]);
  return { cone: toLinear(cone), block: toLinear(block), barrel: toLinear(barrel) };
}
