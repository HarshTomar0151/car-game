// Loads every binary asset once: textures and the packed car meshes (built from the CC-BY "Car Concept" model).
import { THREE } from './util.js';
import { MOBILE } from './device.js';

export const A = { tex: {}, mesh: {}, cars: {}, cockpit: {}, ready: false };
const TEX = {
  asphaltC: ['asphalt_c.jpg', 1, 16], asphaltN: ['asphalt_n.jpg', 1, 8], road: ['road_m.jpg', 1, 16], dirtC: ['dirt_c.jpg', 1, 8], dirtN: ['dirt_n.jpg', 1, 4], grassC: ['grass_c.jpg', 1, 8],
  rockC: ['rock_c.jpg', 1, 8], rockN: ['rock_n.jpg', 1, 4], concrete: ['concrete_c.jpg', 1, 8], facade: ['facade.webp', 0, 8], trees: ['trees.webp', 0, 4], smoke: ['smoke.webp', 0, 1],
  sky_gold: ['sky_gold.jpg', 2, 1], sky_day: ['sky_day.jpg', 2, 1], sky_night: ['sky_night.jpg', 2, 1],
};

function image(url) {
  return new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('Could not load ' + url)); i.src = url; });
}

export async function loadAssets(progress) {
  if (A.ready) return;
  const names = Object.keys(TEX), total = names.length + 4; let done = 0;
  const tick = () => progress && progress(++done / total);
  const jobs = names.map(async (k) => {
    const [file, wrap, aniso] = TEX[k], img = await image('assets/' + file), t = new THREE.Texture(img);
    t.wrapS = wrap ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping; t.wrapT = wrap === 1 ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
    t.anisotropy = MOBILE ? Math.min(aniso, 4) : aniso; t.userData = { shared: true };
    if (wrap === 2) { t.generateMipmaps = false; t.minFilter = THREE.LinearFilter; }
    t.needsUpdate = true; A.tex[k] = t; tick();
  });
  jobs.push((async () => {
    const [info, buf] = await Promise.all([fetch('assets/cars.json').then((r) => r.json()), fetch('assets/carmesh.bin').then((r) => { if (!r.ok) throw new Error('Car models failed to load'); return r.arrayBuffer(); })]);
    tick(); A.cars = info.cars;
    for (const k in info.meshes) A.mesh[k] = unpack(info.meshes[k], buf);
    for (const c in A.cars) splitGlass(c);
    tick(); tick();
  })());
  jobs.push((async () => {   // cabins for the inside view
    const [r, rb] = await Promise.all([fetch('assets/cockpit_info.json'), fetch('assets/cockpit.bin')]); if (!r.ok || !rb.ok) throw new Error('Cockpit models failed to load'); const info = (await r.json()).info, buf = await rb.arrayBuffer();
    A.cockpit = info.cockpit; for (const k in info.meshes) A.mesh[k] = unpack(info.meshes[k], buf);
    for (const c in A.cockpit) trimCabin(c); tick();
  })());
  await Promise.all(jobs);
  for (const [id, cab] of [['aurora', 'vortex'], ['spectre', 'nova']]) {   // new bodies share the cabin of the car they are built on
    A.cockpit[id] = A.cockpit[cab];
    for (const k of Object.keys(A.mesh)) if (k.startsWith(cab + '_') && !/_(0|1|2|g|w0|w1)$/.test(k)) A.mesh[id + k.slice(cab.length)] = A.mesh[k];
  }
  A.ready = true;
}

/** 20-byte vertices: position i16x3+pad, normal i8x3+pad, colour u8x3 + AO, material u8x4 (paint, roughness, metalness, emissive). */
function unpack(m, buf) {
  const g = new THREE.BufferGeometry(), n = m.vc, src = new DataView(buf, m.vo, n * 20);
  const pos = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) pos[i * 3 + k] = src.getInt16(i * 20 + k * 2, true) * m.scale + m.mid[k];
  const i8 = new THREE.InterleavedBuffer(new Int8Array(buf, m.vo, n * 20), 20), u8 = new THREE.InterleavedBuffer(new Uint8Array(buf, m.vo, n * 20), 20);
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.InterleavedBufferAttribute(i8, 3, 8, true));
  g.setAttribute('aC', new THREE.InterleavedBufferAttribute(u8, 4, 12, true));
  g.setAttribute('aM', new THREE.InterleavedBufferAttribute(u8, 4, 16, true));
  g.setIndex(new THREE.BufferAttribute(m.big ? new Uint32Array(buf, m.io, m.ic) : new Uint16Array(buf, m.io, m.ic), 1));
  g.computeBoundingSphere(); g.computeBoundingBox(); g.userData.shared = true;
  return g;
}

/** Windows get their own index list, so they can be drawn see-through while sharing the car's vertices. */
function splitGlass(id) {
  const g = A.mesh[id + '_0'], I = g.index.array, c = g.attributes.aC, m = g.attributes.aM, p = g.attributes.position, body = [], glass = [];
  const isGlass = (i) => c.data.array[i * 20 + 12] >= 18 && c.data.array[i * 20 + 12] <= 21 && Math.abs(c.data.array[i * 20 + 13] - 23) <= 1 && Math.abs(c.data.array[i * 20 + 14] - 26) <= 1 && m.data.array[i * 20 + 17] <= 11 && Math.abs(p.getX(i)) < 0.93;
  for (let k = 0; k < I.length; k += 3) (isGlass(I[k]) && isGlass(I[k + 1]) && isGlass(I[k + 2]) ? glass : body).push(I[k], I[k + 1], I[k + 2]);
  const mk = (list) => { const q = new THREE.BufferGeometry(); for (const k in g.attributes) q.setAttribute(k, g.attributes[k]); q.setIndex(list.length && p.count > 65535 ? new THREE.Uint32BufferAttribute(list, 1) : new THREE.Uint16BufferAttribute(list, 1)); q.boundingBox = g.boundingBox; q.boundingSphere = g.boundingSphere; q.userData.shared = true; return q; };
  A.mesh[id + '_0'] = mk(body); A.mesh[id + '_g'] = mk(glass);
}

/** The cabin as seen from outside: without the roll cage, sun strip and mirror that are laid out for the driver's eye. */
function trimCabin(id) {
  const g = A.mesh[id + '_ck'], I = g.index.array, m = g.attributes.aM.data.array, p = g.attributes.position, E = A.cockpit[id].eye, keep = [];
  const drop = (i) => { const r = m[i * 20 + 17], y = p.getY(i) - E[1], z = p.getZ(i) - E[2]; return (r === 107 && m[i * 20 + 18] === 76) || (y > 0.2 && z > 0.3) || (y > 0.1 && z > 0.36 && Math.abs(p.getX(i)) < 0.2); };
  for (let k = 0; k < I.length; k += 3) if (!drop(I[k])) keep.push(I[k], I[k + 1], I[k + 2]);
  const q = new THREE.BufferGeometry(); for (const k in g.attributes) q.setAttribute(k, g.attributes[k]); q.setIndex(new THREE.Uint16BufferAttribute(keep, 1)); q.boundingBox = g.boundingBox; q.boundingSphere = g.boundingSphere; q.userData.shared = true; A.mesh[id + '_cx'] = q;
}
