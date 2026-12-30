// Entry point: renderer, game states (menu / garage / race), adaptive quality, input, main loop.
import { THREE, clamp, damp, fmtTime } from './util.js';
import { CARS, TRACKS, QUALITY, PAINTS, DIFFICULTY } from './config.js';
import { Track } from './track.js';
import { Race } from './race.js';
import { PostFX } from './fx.js';
import { Garage } from './garage.js';
import { UI } from './ui.js';
import { GameAudio } from './audio.js';
import { loadAssets } from './assets.js';
import { G } from './materials.js';
import { Net, cleanName } from './net.js';
import { TOUCH, MOBILE, IOS, STANDALONE, LOWEND, online as hasOnline } from './device.js';
import { T, initTouch } from './touch.js';

const $ = (id) => document.getElementById(id);
const canvas = $('gl');
let renderer;
try { renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' }); }
catch (e) { $('loading').classList.remove('show'); $('nogl').classList.add('show', 'vis'); throw e; }
renderer.setClearColor(0x000000, 1); renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap; renderer.info.autoReset = false;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(58, 1, 0.3, 4200);
const camera2 = new THREE.PerspectiveCamera(40, 2, 0.3, 4200);
const mirrorCam = new THREE.PerspectiveCamera(25, 384 / 104, 0.4, 4200);
const post = new PostFX(renderer);
/* Phones get lighter tiers from the start: fewer trees and particles, smaller shadow map, no mirror, a lower pixel ratio. The resolution governor still tunes them while you drive. */
if (MOBILE) {
  Object.assign(QUALITY[0], { trees: 0.4, cap: 1.0, scale: 0.8, particles: 0.3, traffic: 8, shadow: 0 });
  Object.assign(QUALITY[1], { trees: 0.6, cap: 1.5, scale: 1.0, particles: 0.5, traffic: 10, shadow: LOWEND ? 0 : 1024 });
  Object.assign(QUALITY[2], { trees: 0.85, cap: 1.5, shadow: 1024, particles: 0.7, traffic: 14, lodNear: 0, mirror: false });
  Object.assign(QUALITY[3], { cap: 1.75, msaa: 0, shadow: 1536, mirror: false, lodNear: 8 });
}
let garage = null;
const ui = new UI(), audio = new GameAudio();

/* ------------------------------------------------------------------ settings */
const S = { mode: 'loading', trackIdx: 0, carIdx: 0, paintIdx: 0, laps: 3, diff: 1, qualityMode: 0, sound: true, showFps: false, cam: 0, play: 'solo', car2: 2, paint2: 3, nick: '', autoGas: true };
try { const o = JSON.parse(localStorage.getItem('neonsurge') || '{}'); for (const k of ['carIdx', 'paintIdx', 'trackIdx', 'laps', 'diff', 'qualityMode', 'sound', 'showFps', 'cam', 'car2', 'paint2', 'nick', 'autoGas']) if (o[k] !== undefined) S[k] = o[k]; } catch (e) { /* storage unavailable */ }
const save = () => { try { localStorage.setItem('neonsurge', JSON.stringify(S)); } catch (e) { /* ignore */ } };
audio.on = S.sound;
let level = 1, race = null, track = null, loadedTrack = -1, paused = false, overlayBack = 'menu', pick = 0;   // pick: whose car the garage is showing in a two-player game
const hasDpr = Math.min(window.devicePixelRatio || 1, 2);

/* ------------------------------------------------------------------ input */
const keys = {};
/* Gamepads are optional. One pad drives the only player, or player 2 when two people share the computer. */
const pads = { list: [], prev: [{}, {}], poll() { try { this.list = Array.from(navigator.getGamepads ? navigator.getGamepads() : []).filter((p) => p && p.connected && p.mapping === 'standard'); } catch (e) { this.list = []; } }, of(who) { const n = this.list.length; return !n ? null : S.play !== 'split' ? this.list[0] : n > 1 ? this.list[who - 1] : who === 2 ? this.list[0] : null; } };
const pressed = (p, i) => !!(p.buttons[i] && (p.buttons[i].pressed || p.buttons[i].value > 0.5));
function drive(inp, who, up, down, left, right, nitro) {
  inp.throttle = up ? 1 : 0; inp.brake = down ? 1 : 0; inp.steer = (left ? 1 : 0) - (right ? 1 : 0); inp.nitro = !!nitro; const p = pads.of(who); if (!p) return;
  const x = p.axes[0] || 0, v = (i) => (p.buttons[i] ? p.buttons[i].value : 0), dead = Math.abs(x) < 0.12 ? 0 : (x - Math.sign(x) * 0.12) / 0.88; inp.throttle = Math.max(inp.throttle, v(7)); inp.brake = Math.max(inp.brake, v(6)); inp.steer = clamp(inp.steer - dead - (pressed(p, 15) ? 1 : 0) + (pressed(p, 14) ? 1 : 0), -1, 1); inp.nitro = inp.nitro || pressed(p, 0);
}
const K = keys;
const input = { apply(inp) { const two = S.play === 'split'; drive(inp, 1, K.KeyW || (!two && K.ArrowUp), K.KeyS || (!two && K.ArrowDown), K.KeyA || (!two && K.ArrowLeft), K.KeyD || (!two && K.ArrowRight), K.Space); if (TOUCH) touchDrive(inp); } };
function touchDrive(inp) {
  inp.steer = clamp(inp.steer + T.steer, -1, 1); if (T.nitro) inp.nitro = true;
  if (T.brake) { inp.brake = 1; inp.throttle = 0; } else if (S.autoGas ? true : T.gas) inp.throttle = Math.max(inp.throttle, 1);
}
const input2 = { apply(inp) { drive(inp, 2, K.ArrowUp, K.ArrowDown, K.ArrowLeft, K.ArrowRight, K.Enter || K.Numpad0); } };
/** Fire, fire behind or switch for one of the people playing. */
function act(who, what) {
  const p = race && race.players[who - 1]; if (!p || p.autopilot || (race.rw && race.rw.on)) return;
  if (what === 'flare') { race.combat.flare(p); return; } if (what === 'fire') race.useItem(p); else if (what === 'back') race.useItem(p, p.item === 'mine' ? 'ahead' : true); else if (p.cycleItem()) audio.select();
}
function padButtons() {
  pads.poll(); for (const who of [1, 2]) { const p = pads.of(who), o = pads.prev[who - 1]; if (!p || (who === 2 && S.play !== 'split')) continue; const hit = (i) => { const on = pressed(p, i), was = o[i]; o[i] = on; return on && !was; }, f = hit(2) | hit(5), b = hit(1), s = hit(3), st = hit(9); if (S.mode !== 'race') continue; if (st) togglePause(); if (paused) continue; if (f) act(who, 'fire'); if (b) act(who, 'back'); if (s) act(who, 'switch'); }
}
/* Touch buttons: tapped ones arrive here, held ones live in T (see touch.js). */
const touchUI = TOUCH ? initTouch((what) => {
  if (S.mode !== 'race' || !race || paused || race.resultsSent) return; audio.init();
  if (what === 'pause') togglePause(); else if (what === 'cam') setCam((S.cam + 1) % 4); else act(1, what);
}) : null;
const touchEl = document.getElementById('touch'), tRewBtn = document.getElementById('tRew'), tRewSmall = tRewBtn.querySelector('small');
let touchOn = false, rewShown = -1;
function touchState() {
  const on = TOUCH && S.mode === 'race' && !paused && !!race && !race.resultsSent && !race.split && !!race.player;
  if (on !== touchOn) { touchOn = on; touchEl.classList.toggle('on', on); if (!on) touchUI.reset(); }
  if (on) { const n = race.rw ? race.rw.charges : -1; if (n !== rewShown) { rewShown = n; tRewBtn.classList.toggle('has', n >= 0); tRewSmall.textContent = n >= 0 ? '×' + n : ''; } }
}
window.addEventListener('keydown', (e) => {
  if (e.target && e.target.tagName === 'INPUT') { if (e.code === 'Escape') e.target.blur(); return; }
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code) || (S.mode === 'race' && (e.code === 'Enter' || e.code === 'Slash'))) e.preventDefault();
  if (e.repeat) { keys[e.code] = true; return; }
  keys[e.code] = true; audio.init();
  if (S.mode === 'race') {
    if (e.code === 'Escape') togglePause();
    else if (!paused && race) {
      const two = S.play === 'split', p = race.player;
      if (e.code === 'KeyE' || e.code === 'ShiftLeft') act(1, 'fire'); else if (e.code === 'KeyF') act(1, 'back'); else if (e.code === 'KeyQ') act(1, 'switch'); else if (e.code === 'KeyX') act(1, 'flare');
      else if (two && (e.code === 'ShiftRight' || e.code === 'Numpad1')) act(2, 'fire'); else if (two && (e.code === 'Slash' || e.code === 'Numpad2')) act(2, 'back'); else if (two && (e.code === 'Period' || e.code === 'Numpad3')) act(2, 'switch');
      else if (e.code === 'KeyC') setCam((S.cam + 1) % (two ? 2 : 4));
      else if (e.code === 'KeyR' && p && race.state !== 'countdown' && p.wreckT <= 0 && !(race.rw && race.rw.on)) p.respawn(race.track);
    }
  } else if (S.mode === 'garage') {
    if (e.code === 'ArrowLeft' || e.code === 'KeyA') stepCar(-1); else if (e.code === 'ArrowRight' || e.code === 'KeyD') stepCar(1);
    else if (e.code === 'Enter') startRace(); else if (e.code === 'Escape') openMenu();
  } else if (e.code === 'Escape' && (ui.cur === 'controls' || ui.cur === 'settings' || ui.cur === 'multi')) goBack();
  if (e.code === 'KeyM') { S.sound = !S.sound; audio.setOn(S.sound); save(); }
});
window.addEventListener('keyup', (e) => { keys[e.code] = false; });
window.addEventListener('blur', () => { for (const k in keys) keys[k] = false; if (S.mode === 'race' && !paused && race && !race.net && race.state !== 'finished') togglePause(true); });
document.addEventListener('visibilitychange', () => { if (document.hidden && S.mode === 'race' && !paused && race && !race.net) togglePause(true); });
/* Online the race goes on while this tab is in the background, so the other players' screens stay right. */
let bg = 0; setInterval(() => { const n = performance.now(); if (document.hidden && S.mode === 'race' && race && race.net) { let t = Math.min((n - (bg || n)) / 1000, 1.5); while (t > 0) { race.update(Math.min(t, 0.05)); t -= 0.05; } handleEvents(); } bg = n; }, 200);
window.addEventListener('pointerdown', () => audio.init(), { once: true });
for (const g of ['gesturestart', 'gesturechange', 'dblclick']) document.addEventListener(g, (e) => e.preventDefault());   // no pinch or double-tap zoom on iPhone

/* ------------------------------------------------------------------ quality / sizing */
/* Smoothness first: the quality tier is measured once while loading. During a race only the 3D resolution moves, inside a buffer that never changes size, so nothing is reallocated or recompiled while you drive. */
function qcfg() { return QUALITY[level]; }
const CAMS = ['CHASE CAM', 'FAR CAM', 'BONNET CAM', 'INSIDE THE CAR'];
function setCam(i, quiet) { S.cam = i; if (race && race.player) { race.camCtl.mode = race.split ? i % 2 : i; if (race.split) race.camCtl2.mode = i % 2; } if (!quiet) { ui.toast(CAMS[i], '#fff'); save(); } }
function resize() {
  const w = window.innerWidth, h = window.innerHeight; if (TOUCH && h > w && S.mode === 'race' && !paused && race && !race.resultsSent) togglePause(true);
  const q = qcfg(), pr = Math.min(hasDpr, q.cap);
  renderer.setPixelRatio(pr); renderer.setSize(w, h, false);
  setAspect(); if (garage) { garage.camera.aspect = w / h; garage.camera.updateProjectionMatrix(); }
  const db = renderer.getDrawingBufferSize(new THREE.Vector2()); post.setSize(db.x, db.y, q.msaa); post.bloom = q.bloom; post.rays = q.rays; post.fxaa = q.msaa === 0; G.uHQ.value = q.hq; if (track) { track.setShadow(q.shadow); track.setDensity(q.trees); }
  res.max = q.scale; setScale(Math.min(res.scale, res.max));
}
const res = { scale: 1, max: 1, min: 0.5 };
function setScale(s) { res.scale = clamp(s, res.min, res.max); post.setScale(res.scale); if (race) race.viewH = post.h * res.scale * (halves() ? 0.5 : 1); }
const halves = () => !!race && race.split && !race.resultsSent;
function setAspect() { const a = (window.innerWidth / window.innerHeight) * (halves() ? 2 : 1); for (const c of [camera, camera2]) if (Math.abs(c.aspect - a) > 1e-4) { c.aspect = a; c.updateProjectionMatrix(); } }
function setLevel(l) { level = clamp(l, 0, 3); resize(); if (race) race.setQuality(qcfg()); }
let tier = 1;
function applyQualityMode() { res.scale = 1; setLevel(S.qualityMode === 0 ? tier : S.qualityMode - 1); }
window.addEventListener('resize', resize);

/* GPU time of a frame, where the browser exposes it. */
const gl = renderer.getContext(), timer = { ext: gl.getExtension('EXT_disjoint_timer_query_webgl2'), q: null, busy: false, ms: 0 };
function timerBegin() { if (!timer.ext || timer.busy) return false; timer.q = timer.q || gl.createQuery(); gl.beginQuery(timer.ext.TIME_ELAPSED_EXT, timer.q); return true; }
function timerEnd() { gl.endQuery(timer.ext.TIME_ELAPSED_EXT); timer.busy = true; }
function timerPoll() {
  if (!timer.busy || !gl.getQueryParameter(timer.q, gl.QUERY_RESULT_AVAILABLE)) return; timer.busy = false;
  if (gl.getParameter(timer.ext.GPU_DISJOINT_EXT)) return; const ms = gl.getQueryParameter(timer.q, gl.QUERY_RESULT) / 1e6; if (ms > 0 && ms < 500) timer.ms = timer.ms ? timer.ms * 0.8 + ms * 0.2 : ms;
}
const perf = { acc: 0, n: 0, warm: 40, fps: 60, calm: 0, wait: 4, slow: 0, up: 0 };
/** Resolution governor: drops fast when frames run late, climbs slowly, and backs off longer after a failed climb. */
function perfSample(raw) {
  timerPoll(); if (perf.warm > 0) { perf.warm--; return; }
  perf.acc += raw; perf.n++; if (perf.acc < 0.5) return;
  const ms = (perf.acc / perf.n) * 1000; perf.fps = 1000 / ms; perf.acc = 0; perf.n = 0;
  const budget = 14.2, known = timer.ms > 0, late = ms > 18.4 && (!known || timer.ms > 11.5);
  if (late || (known && timer.ms > 16.2)) {
    const k = known ? Math.sqrt(budget / Math.max(timer.ms, 11.5)) : Math.sqrt(16.6 / ms); if (perf.up > 0) perf.wait = Math.min(perf.wait * 2, 60); perf.up = 0; perf.calm = 0;
    if (res.scale > res.min + 0.01) setScale(res.scale * clamp(k, 0.75, 0.96)); else if (S.qualityMode === 0 && level > 0 && ++perf.slow >= 6) { perf.slow = 0; tier = level = level - 1; G.uHQ.value = qcfg().hq; post.rays = qcfg().rays; post.bloom = qcfg().bloom; track.setDensity(qcfg().trees); if (level === 0) { G.uShadow.value = 0; track.shadowOn = false; } if (race) race.setQuality(qcfg()); }
  } else { perf.slow = 0; if (perf.up > 0) perf.up -= 0.5; if (res.scale < res.max && ms < 17.3 && (!known || timer.ms < 10.5)) { perf.calm += 0.5; if (perf.calm >= perf.wait) { perf.calm = 0; perf.up = 3; setScale(res.scale + 0.06); } } else perf.calm = 0; }
}

/** Draw everything once, off to the side, so shaders, textures and meshes are ready before the first real frame. */
function warmup() {
  const st = []; scene.traverse((o) => { st.push([o, o.visible, o.frustumCulled, o.isInstancedMesh ? o.count : 0]); o.visible = true; o.frustumCulled = false; if (o.isInstancedMesh && o.count === 0) o.count = 1; });
  const s = res.scale; post.setScale(0.12); const auto = track.shadowOn; track.update(0, camera, 100, race.focus); post.render(scene, camera, { exposure: 1, shadows: true, sun: track.sunDir, lines: 0.1 }); track.shadowOn = auto;
  if (qcfg().mirror) post.renderMirror(scene, camera, race.cockpit && race.cockpit.root); post.setScale(s); for (const [o, v, f, n] of st) { o.visible = v; o.frustumCulled = f; if (o.isInstancedMesh) o.count = n; }
}
const px1 = new Uint8Array(4), finish = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px1);
/** Time a few real frames at HIGH and pick the tier this graphics card can hold at 60 FPS. */
function calibrate() {
  setLevel(MOBILE ? 1 : 2); warmup(); for (let i = 0; i < (MOBILE ? 25 : 40); i++) race.update(1 / 60); render(0.016, 0); finish(); let best = 1e9; for (let i = 0; i < 4; i++) { const t = performance.now(); race.update(1 / 60); render(0.016, 0); finish(); best = Math.min(best, performance.now() - t); }
  tier = MOBILE ? (best < 26 ? 1 : 0) : best < 11.5 ? 2 : best < 24 ? 1 : 0; perf.bench = best; res.scale = clamp(tier === 2 ? 1 : tier === 1 ? Math.sqrt(19 / best) : Math.sqrt(26 / best), 0.55, 1);
}

/* ------------------------------------------------------------------ flow */
const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));
async function ensureTrack(i, label) {
  if (loadedTrack === i && track) { track._sharedUniforms(); return; }
  ui.loading(label || 'BUILDING THE TRACK…', 25); await nextFrame(); await nextFrame();
  const oldT = track, oldR = race; race = null; if (oldT) scene.remove(oldT.group); if (oldR) scene.remove(oldR.group);
  track = new Track(i, renderer, level);
  scene.add(track.group); scene.fog = new THREE.FogExp2(0xffffff, track.theme.fogDensity); scene.fog.color.setRGB(...track.theme.fog); scene.environment = track.envRT.texture; track.setShadow(qcfg().shadow); track.setDensity(qcfg().trees);
  if (oldR) oldR.dispose(); if (oldT) oldT.dispose();
  ui.setTrack(track); loadedTrack = i;
  ui.loading('READY', 100); await nextFrame();
}
function newRace(demo, extra) {
  const old = race; race = new Race({ scene, camera, track, laps: S.laps, carIndex: S.carIdx, paint: PAINTS[S.paintIdx], difficulty: S.diff, quality: qcfg(), input, demo, ...extra });
  if (old) old.dispose(); race.viewH = post.h * res.scale * (halves() ? 0.5 : 1);
  camera.fov = 58; camera.near = 0.3; setAspect(); camera.updateProjectionMatrix();
}
async function openMenu() {
  if (net.inRoom) net.leave(); S.play = 'solo'; paused = false; S.mode = 'menu'; if (garage) garage.active = false; if (track) track._sharedUniforms();
  ui.hudVisible(false); ui.show('menu');
  if (!race || !race.demo) { await ensureTrack(loadedTrack >= 0 ? loadedTrack : S.trackIdx); newRace(true); warmup(); ui.loaded(); }
}
function openGarage() {
  paused = false; S.mode = 'garage'; garage.active = true; ui.hudVisible(false);
  G.uAmbK.value = G.uSpecK.value = 1; G.uHead.value = 0.3; if (S.play === 'net') S.play = 'solo'; pick = 0; showPick(); ui.show('garage');
}
/** The garage shows one car at a time; in a two-player game each player picks in turn. */
function showPick() { const two = S.play === 'split' && pick === 1; garage.setCar(two ? S.car2 : S.carIdx, PAINTS[two ? S.paint2 : S.paintIdx]); ui.setGarage(S, pick); }
async function startRace() {
  if (TOUCH) { goFull(); keepAwake(); }
  S.mode = 'loading'; garage.active = false; paused = false; ui.show(null); ui.hudVisible(false); save();
  await ensureTrack(S.trackIdx, 'LOADING ' + TRACKS[S.trackIdx].name + '…');
  newRace(false, S.play === 'split' ? { camera2, input2, car2: S.car2, paint2: PAINTS[S.paint2 === S.paintIdx ? (S.paint2 + 3) % PAINTS.length : S.paint2] } : null); await enter();
}
async function enter() {
  setCam(S.cam, true); if (race.camCtl2) race.camCtl2.reset(); race.camCtl.reset(); race.update(0.001); warmup(); ui.startHud(race); await nextFrame(); await nextFrame(); ui.loaded();
  S.mode = 'race'; perf.warm = 40; perf.wait = 4; dts.length = 0;
}
/* ------------------------------------------------------------------ online */
const net = new Net({
  lobby: () => { if (S.mode === 'lobby') ui.setLobby(S, net); if (race && race.net && race.resultsSent) ui.netButtons(net); },
  start: (go) => startNet(go), note: (t) => ui.toast(t, '#9fe8ff'), left: (n) => { if (S.mode === 'race') ui.toast(n + ' LEFT THE RACE', '#ffb347'); },
  closed: (t) => { if (S.mode === 'race') { race.net = null; ui.toast(t + ' · RIVALS ARE NOW COMPUTER DRIVERS', '#ffb347'); } else if (S.mode === 'lobby') { openMulti(); ui.multiMsg(t + '. Create or join a room again.', true); } },
});
/** Full screen and landscape where the browser allows it (Android). iPhone Safari has no such thing; Add to Home Screen does the same job. */
/** Keeps the phone screen from dimming during a race. */
let wake = null;
async function keepAwake() { try { if (navigator.wakeLock && !wake && !document.hidden) { wake = await navigator.wakeLock.request('screen'); wake.addEventListener('release', () => { wake = null; }); } } catch (e) { /* not allowed */ } }
document.addEventListener('visibilitychange', () => { if (TOUCH && !document.hidden && S.mode === 'race') keepAwake(); });
function goFull() { try { const el = document.documentElement; if (!document.fullscreenElement && el.requestFullscreen) el.requestFullscreen({ navigationUI: 'hide' }).then(() => screen.orientation && screen.orientation.lock && screen.orientation.lock('landscape').catch(() => {})).catch(() => {}); } catch (e) { /* not allowed */ } }
function openMulti() { S.mode = 'menu'; if (garage) garage.active = false; if (track) track._sharedUniforms(); ui.setMulti(S); ui.show('multi'); }
async function online(code, creating) {
  S.nick = cleanName(S.nick || 'PLAYER ' + ((Math.random() * 90 + 10) | 0)); save(); ui.multiMsg(creating ? 'Opening a room…' : 'Joining ' + code + '…'); ui.multiBusy(true); if (creating) Object.assign(net.cfg, { t: S.trackIdx, l: S.laps, d: S.diff });
  const r = await net.open(code, { name: S.nick, car: S.carIdx, paint: S.paintIdx }, creating); ui.multiBusy(false); if (r === 'ok') { if (ui.cur !== 'multi') { net.leave(); return; } ui.multiMsg(''); openLobby(); return; }
  ui.multiMsg(r === 'offline' ? 'Could not reach the online server. Check your internet connection and try again.' : r === 'code' ? 'A room code has 4 letters or numbers.' : 'The room did not answer. Try again in a moment.', true);
}
function openLobby() { paused = false; S.play = 'net'; S.mode = 'lobby'; garage.active = true; ui.hudVisible(false); G.uAmbK.value = G.uSpecK.value = 1; G.uHead.value = 0.3; garage.setCar(S.carIdx, PAINTS[S.paintIdx]); ui.setLobby(S, net); ui.show('lobby'); }
function lobbyCar(d, paint) { if (d) S.carIdx = (S.carIdx + d + CARS.length) % CARS.length; if (paint !== undefined) S.paintIdx = paint; garage.setCar(S.carIdx, PAINTS[S.paintIdx]); net.set({ c: S.carIdx, p: S.paintIdx }); ui.setLobby(S, net); save(); }
async function startNet(go) {
  S.play = 'net'; S.mode = 'loading'; garage.active = false; paused = false; ui.show(null); ui.hudVisible(false);
  await ensureTrack(go.t, 'LOADING ' + TRACKS[go.t].name + '…'); if (!net.inRoom || net.go !== go) { if (!net.inRoom) openMenu(); return; }
  newRace(false, { net, grid: net.grid(go), seed: go.seed, laps: go.l, difficulty: go.d, carIndex: S.carIdx }); await enter(); if (net.inRoom) net.begin(race); else race.hold = false;
}
function backToLobby() { if (!net.inRoom) { openMenu(); return; } if (net.isHost && net.waiting() > 0) return; net.finishAll(); race.net = null; openLobby(); }

function togglePause(force) {
  if (S.mode !== 'race' || !race || race.resultsSent) return;
  paused = force === true ? true : !paused;
  if (paused) { ui.pauseFor(S.play); ui.show('pause'); if (!race.net) audio.engine(0, 0, false, false); } else ui.show(null);
}
function stepCar(d) { const k = S.play === 'split' && pick ? 'car2' : 'carIdx'; S[k] = (S[k] + d + CARS.length) % CARS.length; showPick(); save(); }
function goBack() { if (overlayBack === 'pause') { ui.show('pause'); overlayBack = 'menu'; } else ui.show('menu'); }

ui.cb = {
  click: () => audio.click(),
  garage: () => { S.play = 'solo'; openGarage(); }, menu: () => { if (S.mode === 'garage' && S.play === 'split') openMulti(); else openMenu(); }, start: startRace, quit: openMenu, again: () => (S.play === 'net' ? backToLobby() : startRace()), regarage: openGarage,
  multi: openMulti, split: () => { S.play = 'split'; openGarage(); }, pick: (i) => { pick = i; showPick(); }, nick: (n) => { S.nick = n; save(); }, create: () => online('', true), join: (c) => online(c, false),
  lobbyCar: (d) => lobbyCar(d), lobbyPaint: (i) => lobbyCar(0, i), ready: () => { if (net.isHost) net.launch(); else net.set({ r: net.mine.r ? 0 : 1 }); ui.setLobby(S, net); }, cfg: (p) => net.setCfg(p), leave: () => { net.leave(); openMulti(); }, resume: () => togglePause(false),
  overlay: (id) => { overlayBack = ui.cur === 'pause' ? 'pause' : 'menu'; if (id === 'settings') ui.setSettings(S); ui.show(id); },
  back: goBack,
  carStep: stepCar,
  paint: (i) => { S[S.play === 'split' && pick ? 'paint2' : 'paintIdx'] = i; garage.setPaint(PAINTS[i]); ui.setGarage(S, pick); save(); },
  track: (i) => { S.trackIdx = i; ui.setGarage(S, pick); save(); },
  laps: (n) => { S.laps = n; save(); }, diff: (i) => { S.diff = i; save(); },
  autogas: (on) => { S.autoGas = on; document.body.classList.toggle('manual', TOUCH && !on); save(); },
  quality: (i) => { S.qualityMode = i; applyQualityMode(); warmup(); save(); },
  camera: (i) => { setCam(i, true); save(); },
  sound: (on) => { S.sound = on; audio.setOn(on); save(); }, fps: (on) => { S.showFps = on; ui.fps(''); save(); },
};

/** Hold T to run time backwards, let go to drive on from there. */
function rewindKey() {
  const w = race.rw; if (!w || S.mode !== 'race') return; const pad = pads.of(1), down = !!keys.KeyT || T.rw || (pad && pressed(pad, 4));
  if (w.on) { if (!down || w.back >= Math.min(5, w.seconds - 0.1) - 1e-3) { w.stop(); audio.resume(); rewindKey.held = down; } else audio.rewind(); }
  else if (down && !rewindKey.held) { rewindKey.held = true; if (w.start()) { ui.rewindHint(false); ui.quiet(); audio.rewind(); } else if (w.charges <= 0) ui.toast('NO REWINDS LEFT · FINISH A LAP TO GET ONE', '#ffb347'); }
  else if (!down) rewindKey.held = false;
}
function handleEvents() {
  const ev = race.events; if (!ev.length) return;
  for (const { type, data } of ev) {
    switch (type) {
      case 'count': ui.count(data.n); audio.beep(false); break;
      case 'go': ui.count('GO', true); audio.beep(true); break;
      case 'toast': if (race.split && data.who) ui.halfToast(data.who, data.text, data.color); else ui.toast(data.text, data.color); break;
      case 'lap': audio.lap(); { const t = data.lap === race.laps ? 'FINAL LAP' : 'LAP ' + data.lap; if (race.split) ui.halfToast(data.who, t, '#19e6ff'); else ui.banner(t, '#19e6ff'); } break;
      case 'hit': audio.hit(data.power); break;
      case 'boom': if (data.near > 0.02) audio.boom(data.near); break;
      case 'pickup': audio.pickup(); break;
      case 'zap': audio.zap(); break;
      case 'wave': audio.wave(); break;
      case 'shieldOn': audio.shield(); break;
      case 'launch': audio.launch(); break;
      case 'bolt': if (data.me) audio.bolt(); break;
      case 'drop': if (data.me) audio.drop(); break;
      case 'repair': if (data.me) audio.repair(); break;
      case 'wrecked': if (race.split) ui.halfToast(data.who, 'WRECKED', '#ff3b3b'); else ui.banner('WRECKED', '#ff3b3b'); if (race.rw && race.rw.ready) ui.rewindHint(true); break;
      case 'fans': if (!race.split) ui.fans(data.n, data.text, race.player.fans); break;
      case 'banner': ui.banner(data.text, data.color); break;
      case 'finish': if (race.split && race.state !== 'finished') ui.halfToast(data.who, 'FINISHED!', '#3dff9a'); else ui.banner('FINISH!', '#3dff9a'); audio.finish(); break;
      case 'results': ui.hudVisible(false); setAspect(); race.viewH = post.h * res.scale; paused = false; ui.showResults(race.results(), S.play); if (race.net) ui.netButtons(net); ui.show('results'); break;
    }
  }
  ev.length = 0;
}

/* ------------------------------------------------------------------ render */
let expo = 1, mirrorTick = 0, lines = 0, resT = 0;
function renderSplit(dt) {
  const th = track.theme, dark = race.players.some((p) => track.tunnelMask[p.idx]); expo = damp(expo, dark && !th.night ? 1.45 : 1, 2.2, dt);
  track.update(dt, camera, race.viewH, race.players[0]);
  post.render(scene, camera, { split: { cam: camera2, second: () => track.update(0, camera2, race.viewH, race.players[1]) }, shadows: track.shadowOn, exposure: th.exposure * expo, bloom: th.night ? 0.5 : 0.30, thr: th.night ? 1.5 : 1.25, vig: 0.1 });
}
function render(dt, now) {
  renderer.info.reset();
  if (S.mode === 'garage' || S.mode === 'lobby') { post.render(garage.scene, garage.camera, { exposure: 0.95, bloom: 0.22, thr: 1.6, vig: 0.42 }); return; }
  if (!race || !track) { renderer.clear(); return; }
  if (halves()) { renderSplit(dt); return; }
  const p = race.player, th = track.theme, live = !race.demo && !paused && !race.resultsSent, fxv = race.demo ? 0 : race.speedFx; let blur = 0, ab = 0, cx = 0.5, cy = 0.5;
  track.update(dt, camera, race.viewH, race.focus);
  if (p && live) { const k = clamp(fxv, 0, 1); blur = k * 0.075 + (p.nitroOn ? 0.03 : 0); ab = p.nitroOn ? 0.0035 : 0; cx = 0.5 - p.steer * 0.03; cy = 0.52; }
  lines = damp(lines, live && p ? (p.nitroOn ? 0.8 : p.draft > 0.4 ? 0.45 : clamp((p.kmh - 230) / 120, 0, 0.3)) : 0, 5, dt);
  const dark = track.tunnelMask[(p || race.focus).idx] ? 1 : 0; expo = damp(expo, dark && !th.night ? 1.9 : 1, 2.2, dt);
  let mirror = null;
  const inside = !race.demo && race.camCtl.view === 3; race.expo = th.exposure * expo;
  if (inside) race.cockpit.setMirror(post.m.texture);
  if ((qcfg().mirror || inside) && live && race.camCtl.view !== 2 && !race.camCtl.back) {
    const hw = 0.135, hh = (hw * post.w) / post.h / 3.692; if (!inside) mirror = [0.5, 1 - hh - 0.02, hw, hh];
    if (mirrorTick++ % (qcfg().mirror ? 2 : 4) === 0) { const s = Math.sin(p.yaw), c = Math.cos(p.yaw); mirrorCam.position.set(p.x - s * 2.35, p.y + 1.25 + p.hop, p.z - c * 2.35); mirrorCam.lookAt(p.x - s * 30, p.y + 0.7 + p.pitch * 24, p.z - c * 30); post.renderMirror(scene, mirrorCam, race.cockpit.root); }
  }
  post.render(scene, camera, { blur, ab, cx, cy, mirror, lines, lineCol: p && p.nitroOn ? [0.45, 0.8, 1.3] : [0.8, 0.86, 0.95], flash: live ? race.flash : 0, shadows: track.shadowOn, exposure: th.exposure * expo, bloom: th.night ? 0.5 : 0.30, thr: th.night ? 1.5 : 1.25, sun: th.sunI > 1 ? track.sunDir : null, ray: (th.kind === 'day' ? 0.2 : 0.42) * (inside ? 0.6 : 1), vig: inside ? 0.26 : 0.34, mask: inside, rew: race.rw && live ? race.rw.k : 0 });
}

/* Frame times from the browser wobble by a few milliseconds even when the screen updates evenly. Averaging them keeps motion even. */
const dts = [];
function smoothDt(raw) { if (raw > 0.06 || (dts.length && raw > dts[dts.length - 1] * 2.6)) { dts.length = 0; } dts.push(raw); if (dts.length > 8) dts.shift(); let s = 0; for (const d of dts) s += d; return s / dts.length; }
let last = performance.now(), fpsT = 0, hiHz = false, fc = 0;
/* Measure the screen's refresh rate for a moment; only a 100 Hz or faster phone screen gets the 60 FPS cap. */
function probeHz() { if (!MOBILE) return; const t = []; const f = (n) => { t.push(n); if (t.length < 40) requestAnimationFrame(f); else { const d = (t[t.length - 1] - t[4]) / (t.length - 5); hiHz = d < 10.5; } }; requestAnimationFrame(f); }
function frame(now) {
  requestAnimationFrame(frame);
  if (hiHz && (fc++ & 1)) return;   // a 120 Hz phone screen is drawn every second refresh: steady 60 FPS, half the heat
  const raw = Math.min((now - last) / 1000, 0.1); last = now; if (raw <= 0) return; const dt = smoothDt(raw);
  padButtons(); if (TOUCH) touchState();
  if (S.mode === 'garage' || S.mode === 'lobby') garage.update(dt);
  else if (race && (S.mode === 'menu' || (S.mode === 'race' && (!paused || race.net)))) {
    race.camCtl.back = !!keys.KeyB; rewindKey(); race.update(dt);
    if (S.mode === 'race') { handleEvents(); ui.hud(race, now); const p = race.player; const p2 = race.split && race.players[1]; audio.engine(p2 ? (p.kmh + p2.kmh) / 2 : p.kmh, p2 ? Math.max(p.input.throttle, p2.input.throttle) : p.input.throttle, p.nitroOn || (p2 && p2.nitroOn), !race.resultsSent && (p.wreckT <= 0 || !!p2) && !(race.rw && race.rw.on)); if (race.net && race.resultsSent && now - resT > 900) { resT = now; ui.showResults(race.results(), S.play); ui.netButtons(net); } if (race.combat.warn > 0) audio.warn(race.combat.warn); }
    else { race.events.length = 0; }
  }
  if (S.mode === 'loading') return;
  const q = timerBegin(); render(dt, now); if (q) timerEnd();
  if (S.mode === 'race' || S.mode === 'menu') perfSample(raw);
  if (S.showFps && now - fpsT > 500) { fpsT = now; ui.fps(Math.round(perf.fps) + ' FPS · ' + qcfg().name + ' · ' + Math.round(res.scale * 100) + '% RES' + (timer.ms ? ' · GPU ' + timer.ms.toFixed(1) + ' MS' : '')); }
}

/* ------------------------------------------------------------------ boot */
(async function boot() {
  document.body.classList.toggle('touch', TOUCH); document.body.classList.toggle('manual', TOUCH && !S.autoGas); if (TOUCH) document.getElementById('rwHint').innerHTML = 'HOLD <b>⟲</b> TO REWIND TIME'; ui.platform({ touch: TOUCH, online: hasOnline(), ios: IOS, standalone: STANDALONE }); probeHz();
  resize(); ui.setSettings(S);
  ui.loading('BUILDING THE TRACK…', 10);
  try {
    await loadAssets((f) => ui.loading('LOADING CARS AND SCENERY…', 5 + f * 70)); garage = new Garage(renderer); garage.attach(canvas); resize();
    if (!TRACKS[S.trackIdx]) S.trackIdx = 0; if (!PAINTS[S.paintIdx]) S.paintIdx = 0;
    await ensureTrack(S.trackIdx); newRace(true); ui.loading('TUNING GRAPHICS FOR THIS COMPUTER…', 96); await nextFrame(); await nextFrame(); calibrate(); const rs = res.scale; applyQualityMode(); if (S.qualityMode === 0) setScale(rs); warmup(); S.mode = 'menu'; last = performance.now(); requestAnimationFrame(frame);
    ui.hudVisible(false); ui.loaded(); ui.show('menu');
  } catch (err) { console.error(err); ui.loading('SOMETHING WENT WRONG — RELOAD THE PAGE', 100); }
  window.__game = { S, perf, res, timer, warmup, get race() { return race; }, net, get track() { return track; }, renderer, keys, ui, openGarage, startRace, openMenu, setLevel, post, scene, camera, render, get garage() { return garage; }, get level() { return level; }, get paused() { return paused; } };
})();
