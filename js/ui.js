// DOM user interface: screens, HUD, mini-map, garage controls, results.
import { THREE, clamp, fmtTime, ordinal } from './util.js';
import { CARS, PAINTS, TRACKS, ITEMS, DIFFICULTY } from './config.js';
import { cleanCode } from './net.js';

const $ = (id) => document.getElementById(id);
const svg = (d) => `<svg viewBox="0 0 24 24">${d}</svg>`;
const ICONS = {
  nitro: svg('<path d="m7 8 5-4 5 4M7 14l5-4 5 4M7 20l5-4 5 4"/>'), shock: svg('<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>'), shield: svg('<path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6z"/>'),
  blast: svg('<circle cx="12" cy="12" r="2.5"/><circle cx="12" cy="12" r="9"/><path d="M12 5.5V7M12 17v1.5M5.5 12H7M17 12h1.5"/>'), mine: svg('<circle cx="12" cy="13" r="5.5"/><path d="M12 7.5V3M7.5 9 4 6M16.5 9 20 6M17.5 14H22M6.5 14H2"/>'),
  seeker: svg('<circle cx="12" cy="12" r="6"/><path d="M12 2v6M12 22v-6M2 12h6M22 12h-6"/>'), bolt: svg('<path d="M6 20V7m-2.5 3L6 7l2.5 3M12 18V4M9.500 7 12 4l2.500 3M18 20V7m-2.500 3L18 7l2.500 3"/>'), repair: svg('<path d="M12 5v14M5 12h14" stroke-width="4"/>'),
};
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';'), LAPS = [1, 3, 5, 8];
const hexCss = (h) => '#' + new THREE.Color(h).getHexString();

export class UI {
  constructor() {
    this.cb = {}; this.screens = Array.from(document.querySelectorAll('.screen')); this.cur = null;
    const g = (id) => $(id);
    this.e = { hud: g('hud'), posNum: g('posNum'), posSuf: g('posSuf'), lapNum: g('lapNum'), lapTot: g('lapTot'), time: g('time'), bestVal: g('bestVal'), board: g('board'), mm: g('minimap'),
      slots: Array.from(document.querySelectorAll('.slot')), itemName: g('itemName'), itemHint: g('itemHint'), tc: g('hudTC'), hp: g('hpFill'), hpBar: g('hpBar'), fan: g('fanNum'), feed: g('feed'), inc: g('incoming'), posTot: g('posTot'), kmh: g('kmh'), arc: g('gArc'), nitroFill: g('nitroFill'), nitroWrap: g('nitroWrap'),
      toast: g('toast'), wrong: g('wrong'), fps: g('fps'), countdown: g('countdown'), banner: g('banner'), ldFill: g('ldFill'), ldText: g('ldText') };
    this.mmCtx = this.e.mm.getContext('2d'); this.mmBase = document.createElement('canvas'); this.mmBase.width = this.mmBase.height = 220;
    this._k = { kmh: -1, pos: -1, lap: -1, time: '', item: '~', best: '' }; this._boardT = 0; this._timeT = 0;
    this.r = { box: g('rw'), hint: g('rwHint'), on: g('rwOn'), fill: g('rwFill'), sec: g('rwSec'), pips: Array.from(document.querySelectorAll('#rw i')) }; this.waitEl = g('wait'); this.tags = g('tags'); this.tagEls = []; this.hud2 = g('hud2'); this.midTime = g('midTime'); this.mm2 = g('minimap2').getContext('2d');
    this.half = [1, 2].map((n) => { const q = (s) => $('half' + n).querySelector(s); return { root: $('half' + n), num: q('.hNum'), suf: q('sup'), lap: q('.hLap'), kmh: q('.hKmh'), hp: q('.hp i'), hpBar: q('.hp'), ni: q('.ni i'), slots: Array.from($('half' + n).querySelectorAll('.slot')), toast: q('.hToast'), wrong: q('.hWrong'), keys: q('.hKeys'), k: {} }; });
    this._wire(); this._buildGarage();
    $('itemList').innerHTML = Object.keys(ITEMS).map((k) => `<div style="color:${hexCss(ITEMS[k].color)}">${ICONS[k]}<p><b>${ITEMS[k].name}</b><span>${ITEMS[k].tip}</span></p></div>`).join('');
  }

  /* ---------------------------------------------------------------- screens */
  show(id) {
    for (const s of this.screens) if (s.id !== id) this._hide(s);
    if (!id) { this.cur = null; return; }
    const s = $(id); this.cur = id; s.classList.add('show'); void s.offsetWidth;
    requestAnimationFrame(() => requestAnimationFrame(() => { if (this.cur === id) s.classList.add('vis'); }));
  }
  _hide(s) { if (!s.classList.contains('show')) return; s.classList.remove('vis'); setTimeout(() => { if (!s.classList.contains('vis') && this.cur !== s.id) s.classList.remove('show'); }, 380); }
  hudVisible(v) { this.e.hud.classList.toggle('hidden', !v || this.two); this.hud2.classList.toggle('hidden', !v || !this.two); if (!v) { this.e.countdown.style.opacity = 0; } }
  loading(text, pct) { const l = $('loading'); l.classList.add('show', 'vis'); this.e.ldText.textContent = text; this.e.ldFill.style.width = pct + '%'; }
  loaded() { const l = $('loading'); l.classList.remove('vis'); setTimeout(() => l.classList.remove('show'), 400); }

  _wire() {
    const click = (id, f) => { const el = $(id); if (el) el.addEventListener('click', () => { this.cb.click && this.cb.click(); f(); }); };
    click('bStart', () => this.cb.garage()); click('bControls', () => this.cb.overlay('controls')); click('bSettings', () => this.cb.overlay('settings'));
    document.querySelectorAll('[data-back]').forEach((b) => b.addEventListener('click', () => this.cb.back()));
    click('gBack', () => this.cb.menu()); click('gPrev', () => this.cb.carStep(-1)); click('gNext', () => this.cb.carStep(1)); click('gGo', () => this.cb.start());
    click('pResume', () => this.cb.resume()); click('pRestart', () => this.cb.start()); click('pSettings', () => this.cb.overlay('settings')); click('pQuit', () => this.cb.quit());
    click('rAgain', () => this.cb.again()); click('rGarage', () => this.cb.regarage()); click('rMenu', () => this.cb.quit());
    click('bMulti', () => this.cb.multi()); click('mSplit', () => this.cb.split()); click('mCreate', () => this.cb.create()); const join = () => { const c = cleanCode($('mCode').value); $('mCode').value = c; this.cb.join(c); }; click('mJoin', join);
    $('mCode').addEventListener('input', (e) => { e.target.value = cleanCode(e.target.value); }); $('mCode').addEventListener('keydown', (e) => { if (e.key === 'Enter') join(); }); $('mNick').addEventListener('input', (e) => this.cb.nick(e.target.value));
    click('lLeave', () => this.cb.leave()); click('lPrev', () => this.cb.lobbyCar(-1)); click('lNext', () => this.cb.lobbyCar(1)); click('lGo', () => this.cb.ready());
    click('lCopy', async () => { const b = $('lCopy'); let ok = false; try { await navigator.clipboard.writeText($('lCode').textContent); ok = true; } catch (e) { const s = getSelection(), r = document.createRange(); r.selectNodeContents($('lCode')); s.removeAllRanges(); s.addRange(r); try { ok = document.execCommand('copy'); } catch (e2) { /* the code stays selected */ } } b.textContent = ok ? 'COPIED' : 'CODE SELECTED'; setTimeout(() => (b.textContent = 'COPY CODE'), 1600); });
    this.lsw = PAINTS.map((p, i) => { const d = document.createElement('button'); d.className = 'sw'; d.style.background = d.style.color = hexCss(p); d.setAttribute('aria-label', 'Paint ' + (i + 1)); d.addEventListener('click', () => this.cb.lobbyPaint(i)); $('lSw').appendChild(d); return d; });
  }

  seg(el, items, current, onPick) {
    el.innerHTML = '';
    items.forEach((label, i) => { const b = document.createElement('button'); b.textContent = label; b.className = i === current ? 'on' : ''; b.addEventListener('click', () => { onPick(i); this.cb.click && this.cb.click(); this.seg(el, items, i, onPick); }); el.appendChild(b); });
  }

  /* ---------------------------------------------------------------- garage */
  _buildGarage() {
    this.stats = $('stats');
    const sw = $('swatches'); this.sw = PAINTS.map((p, i) => { const d = document.createElement('div'); d.className = 'sw'; d.style.background = hexCss(p); d.style.color = hexCss(p); d.addEventListener('click', () => { this.cb.paint(i); this.cb.click && this.cb.click(); }); sw.appendChild(d); return d; });
    $('gDots').innerHTML = CARS.map(() => '<i></i>').join('');
    const tc = $('trackCards'); this.tcs = TRACKS.map((t, i) => {
      const b = document.createElement('button'); b.className = 'tc'; b.innerHTML = `<canvas width="128" height="128"></canvas><div><b>${t.name}</b><span>${t.blurb}</span></div>`;
      b.addEventListener('click', () => { this.cb.track(i); this.cb.click && this.cb.click(); }); tc.appendChild(b); this._preview(b.querySelector('canvas'), t); return b;
    });
  }
  _preview(c, t) {
    const x = c.getContext('2d'), curve = new THREE.CatmullRomCurve3(t.pts.map((p) => new THREE.Vector3(p[0], 0, p[1])), true, 'centripetal'), pts = curve.getPoints(90);
    let a = 1e9, b = -1e9, d = 1e9, e = -1e9; pts.forEach((p) => { a = Math.min(a, p.x); b = Math.max(b, p.x); d = Math.min(d, p.z); e = Math.max(e, p.z); });
    const sc = 104 / Math.max(b - a, e - d), ox = (128 - (b - a) * sc) / 2, oy = (128 - (e - d) * sc) / 2;
    x.lineJoin = 'round'; x.lineWidth = 8; x.strokeStyle = 'rgba(0,0,0,.6)'; x.beginPath(); pts.forEach((p, i) => x[i ? 'lineTo' : 'moveTo']((p.x - a) * sc + ox, (p.z - d) * sc + oy)); x.closePath(); x.stroke();
    x.lineWidth = 4; x.strokeStyle = hexCss(t.theme.accentA); x.shadowColor = hexCss(t.theme.accentB); x.shadowBlur = 8; x.stroke();
  }
  setGarage(S, pick = 0) {
    const two = S.play === 'split', ci = two && pick ? S.car2 : S.carIdx, pi = two && pick ? S.paint2 : S.paintIdx, c = CARS[ci]; $('segPick').style.display = two ? '' : 'none'; if (two) this.seg($('segPick'), ['PLAYER 1', 'PLAYER 2'], pick, (i) => this.cb.pick(i));
    $('carName').textContent = c.name; $('carType').textContent = c.type;
    const vals = [['SPEED', (c.topKmh - 255) / 65], ['ACCEL', (c.accel - 8) / 3], ['HANDLING', (c.handling - 1.6) / 1.1], ['NITRO', (c.nitro - 0.8) / 0.4]];
    if (!this.stats.children.length) this.stats.innerHTML = vals.map(([n]) => `<div class="stat"><span>${n}</span><div class="bar"><i style="width:0"></i></div><em>0</em></div>`).join('');
    vals.forEach(([, v], i) => { const k = clamp(v, 0.12, 1); const el = this.stats.children[i]; el.querySelector('i').style.width = (k * 100) + '%'; el.querySelector('em').textContent = Math.round(k * 10); });
    Array.from($('gDots').children).forEach((d, i) => d.classList.toggle('on', i === ci));
    this.sw.forEach((s, i) => s.classList.toggle('on', i === pi));
    this.tcs.forEach((t, i) => t.classList.toggle('on', i === S.trackIdx));
    this.seg($('segLaps'), ['1', '3', '5', '8'], [1, 3, 5, 8].indexOf(S.laps), (i) => this.cb.laps([1, 3, 5, 8][i]));
    this.seg($('segDiff'), DIFFICULTY.map((d) => d.name), S.diff, (i) => this.cb.diff(i));
  }
  /* ---------------------------------------------------------------- multiplayer */
  /** What this device can do: phones have no keyboard for split screen, and online rooms only exist inside Claude. */
  platform({ touch, online, ios, standalone }) {
    const cards = document.querySelectorAll('.mpCard'); cards[0].classList.toggle('hidden', touch); cards[1].classList.toggle('hidden', !online);
    $('bMulti').classList.toggle('hidden', touch && !online); $('mpGrid').style.gridTemplateColumns = touch || !online ? '1fr' : '';
    $('mHint').classList.toggle('hidden', !online); $('iosHint').classList.toggle('hidden', !(touch && ios && !standalone));
  }
  setMulti(S) { if (document.activeElement !== $('mNick')) $('mNick').value = S.nick || ''; this.multiMsg(''); this.multiBusy(false); }
  multiMsg(t, bad) { const m = $('mMsg'); m.textContent = t; m.classList.toggle('bad', !!bad); }
  multiBusy(b) { for (const id of ['mCreate', 'mJoin', 'mSplit']) $(id).disabled = b; }
  setLobby(S, net) {
    const P = net.players(), host = net.isHost, me = P.find((p) => p.me), others = P.filter((p) => !p.me), wait = others.filter((p) => !p.ready).length; $('lCode').textContent = net.code; $('lCount').textContent = P.length + '/8';
    $('lList').innerHTML = P.map((p) => `<div class="pl${p.me ? ' me' : ''}"><i style="background:${hexCss(PAINTS[p.paint])}"></i><b>${esc(p.name)}</b><span>${CARS[p.car].name}</span><em class="${p.ready ? 'ok' : ''}">${p.host ? 'HOST' : p.ready ? 'READY' : 'NOT READY'}</em></div>`).join('') + (P.length < 8 ? `<div class="pl ai">${8 - P.length} free ${P.length === 7 ? 'place' : 'places'} · computer drivers</div>` : '');
    $('lCar').textContent = CARS[S.carIdx].name; this.lsw.forEach((s, i) => s.classList.toggle('on', i === S.paintIdx)); const c = net.cfg, set = (id, items, cur, f) => { this.seg($(id), items, cur, (i) => f(i)); if (!host) $(id).querySelectorAll('button').forEach((b) => (b.disabled = true)); };
    set('lTrack', TRACKS.map((t) => t.name), c.t, (i) => this.cb.cfg({ t: i })); set('lLaps', ['1', '3', '5', '8'], LAPS.indexOf(c.l), (i) => this.cb.cfg({ l: LAPS[i] })); set('lDiff', ['NONE', ...DIFFICULTY.map((d) => d.name)], c.b ? c.d + 1 : 0, (i) => this.cb.cfg(i ? { b: 1, d: i - 1 } : { b: 0 }));
    const go = $('lGo'), known = !!net.host; go.disabled = !known || (!host && !!net.watch); go.textContent = !known ? 'CONNECTING…' : host ? 'START RACE ▶' : net.watch ? 'RACE IN PROGRESS' : me && me.ready ? 'READY ✓' : "I'M READY"; go.classList.toggle('done', !host && !!me && me.ready);
    $('lHint').textContent = host ? (!others.length ? 'Send the room code to your friends. They choose MULTIPLAYER, type the code and press JOIN.' : wait ? `${wait} ${wait === 1 ? 'player is' : 'players are'} not ready yet. You can start anyway.` : 'Everyone is ready.') : net.watch ? 'You join in when this race is over.' : 'The host picks the track and starts the race.';
  }
  netButtons(net) { const n = net.inRoom && net.isHost ? net.waiting() : 0, b = $('rAgain'); b.textContent = n ? `${n} STILL RACING…` : 'BACK TO LOBBY'; b.disabled = n > 0; $('rGarage').style.display = 'none'; $('rMenu').textContent = 'LEAVE ROOM'; }
  pauseFor(play) { const net = play === 'net'; $('pTitle').textContent = net ? 'RACE MENU' : 'PAUSED'; $('pRestart').style.display = net ? 'none' : ''; $('pQuit').textContent = net ? 'LEAVE ROOM' : 'QUIT TO MENU'; }
  halfToast(who, text, color = '#fff') { const t = this.half[who - 1].toast; t.textContent = text; t.style.color = color; t.classList.remove('show'); void t.offsetWidth; t.classList.add('show'); }
  rewindHint(on) { this.r.hint.classList.toggle('show', on); clearTimeout(this.rhT); if (on) this.rhT = setTimeout(() => this.r.hint.classList.remove('show'), 3200); }
  quiet() { this.e.banner.classList.remove('show'); this.e.toast.classList.remove('show'); }

  setSettings(S) {
    this.seg($('segQ'), ['AUTO', 'LOW', 'MEDIUM', 'HIGH', 'ULTRA'], S.qualityMode, (i) => this.cb.quality(i));
    this.seg($('segGas'), ['ON', 'OFF'], S.autoGas === false ? 1 : 0, (i) => this.cb.autogas(i === 0));
    this.seg($('segSnd'), ['ON', 'OFF'], S.sound ? 0 : 1, (i) => this.cb.sound(i === 0));
    this.seg($('segCam'), ['CHASE', 'FAR', 'BONNET', 'INSIDE CAR'], S.cam, (i) => this.cb.camera(i));
    this.seg($('segFps'), ['OFF', 'ON'], S.showFps ? 1 : 0, (i) => this.cb.fps(i === 1));
  }

  /* ---------------------------------------------------------------- HUD */
  setTrack(track) {
    const c = this.mmBase.getContext('2d'), B = track.mapBounds, size = 220, pad = 20, w = B.maxX - B.minX, h = B.maxZ - B.minZ, sc = (size - pad * 2) / Math.max(w, h);
    this.mm = { sc, ox: (size - w * sc) / 2 - B.minX * sc, oy: (size - h * sc) / 2 - B.minZ * sc };
    c.clearRect(0, 0, size, size); c.lineJoin = 'round'; c.lineCap = 'round';
    const path = () => { c.beginPath(); track.mapPts.forEach((p, i) => c[i ? 'lineTo' : 'moveTo'](p[0] * sc + this.mm.ox, p[1] * sc + this.mm.oy)); c.closePath(); };
    c.lineWidth = 11; c.strokeStyle = 'rgba(0,0,0,.65)'; path(); c.stroke();
    c.lineWidth = 6; c.strokeStyle = hexCss(track.theme.accentA); c.globalAlpha = 0.9; path(); c.stroke(); c.globalAlpha = 1;
    c.lineWidth = 2.5; c.strokeStyle = 'rgba(8,10,30,.9)'; path(); c.stroke();
    const s0 = track.mapPts[0]; c.fillStyle = '#fff'; c.fillRect(s0[0] * sc + this.mm.ox - 5, s0[1] * sc + this.mm.oy - 2, 10, 4);
  }

  startHud(race) {
    this.two = race.split; this.r.box.style.display = race.rw ? '' : 'none'; this.rewindHint(false); this._rk = ''; this.tags.textContent = ''; this.tagEls = race.net ? race.racers.filter((v) => v.peer && !v.me).map((v) => { const d = document.createElement('div'); d.textContent = v.name; d.style.borderColor = hexCss(v.color); this.tags.appendChild(d); return [v, d]; }) : [];
    if (this.two) { for (const h of this.half) { h.k = {}; h.toast.className = 'hToast'; h.keys.classList.remove('off'); } clearTimeout(this.hkT); this.hkT = setTimeout(() => this.half.forEach((h) => h.keys.classList.add('off')), 11000); }
    this._start(race); this.hudVisible(true);
  }
  _start(race) { this.e.posTot.textContent = '/' + race.racers.length; this.e.fan.textContent = '0'; this.e.feed.innerHTML = ''; this._mir = this._ins = null; this.e.lapTot.textContent = race.laps; this._k = { kmh: -1, pos: -1, lap: -1, time: '', item: '~', best: '', hp: -1, inc: false }; this.e.bestVal.textContent = '--:--.---'; this.e.toast.className = ''; this.e.hud.classList.remove('hidden'); }

  /** Compact read-outs for two players sharing the screen. */
  _hud2(race, now) {
    race.players.forEach((p, i) => {
      const h = this.half[i], k = h.k, set = (n, v, f) => { if (k[n] !== v) { k[n] = v; f(v); } };
      set('r', p.rank, (v) => { h.num.textContent = v; h.suf.textContent = ordinal(v); }); set('l', clamp(p.lap + 1, 1, race.laps), (v) => { h.lap.textContent = v + '/' + race.laps; }); set('v', Math.round(p.kmh), (v) => { h.kmh.textContent = v; });
      set('h', Math.round(p.health), (v) => { h.hp.style.transform = `scaleX(${clamp(v / 100, 0, 1)})`; h.hpBar.classList.toggle('low', v < 30); }); set('n', Math.round(p.nitro), (v) => { h.ni.style.transform = `scaleX(${clamp(v / 100, 0, 1)})`; }); set('w', !!p.wrongWay && (p.wrongT || 0) > 0.6, (v) => { h.wrong.style.display = v ? 'block' : 'none'; });
      set('i', p.items.join() + p.sel, () => h.slots.forEach((el, j) => { const it = p.items[j]; el.className = 'slot' + (it ? ' has' : '') + (it && j === p.sel ? ' sel' : ''); el.innerHTML = it ? ICONS[it] : ''; el.style.color = it ? hexCss(ITEMS[it].color) : ''; }));
    });
    if (now - this._timeT > 40) { this._timeT = now; this.midTime.textContent = fmtTime(Math.max(0, race.raceTime)); } if (now - (this._mmT || 0) > 60) { this._mmT = now; this._minimap(race, this.mm2); }
  }
  /** Names above the cars of the other people in an online race. */
  _tags(race) {
    const c = race.camera, w = innerWidth, h = innerHeight; for (const [v, d] of this.tagEls) { const t = this._tv || (this._tv = new THREE.Vector3()); t.set(v.x, v.y + 1.75 + v.hop, v.z); const far = Math.hypot(v.x - c.position.x, v.z - c.position.z); t.project(c); const on = t.z < 1 && far < 170 && Math.abs(t.x) < 1.05 && !v.away && race.camCtl.view !== 3; d.style.opacity = on ? clamp(1.3 - far / 150, 0.25, 1) : 0; if (on) d.style.transform = `translate(${((t.x * 0.5 + 0.5) * w).toFixed(1)}px,${((0.5 - t.y * 0.5) * h).toFixed(1)}px) translate(-50%,-100%)`; }
  }
  _rewind(race) {
    const w = race.rw, R = this.r; const key = w.charges + '|' + w.on + '|' + w.ready; if (key !== this._rk) { this._rk = key; R.pips.forEach((q, i) => q.classList.toggle('on', i < w.charges)); R.box.classList.toggle('off', !w.ready && !w.on); R.on.classList.toggle('show', w.on); this.e.hud.classList.toggle('rew', w.on); }
    if (w.on) { R.fill.style.transform = `scaleX(${clamp(1 - w.back / Math.min(5, Math.max(w.seconds, 0.2)), 0, 1).toFixed(3)})`; R.sec.textContent = '-' + w.back.toFixed(1) + ' S'; }
  }
  hud(race, now) {
    const p = race.player; if (!p) return; if (race.hold !== this._hold) { this._hold = race.hold; this.waitEl.style.display = race.hold ? 'block' : 'none'; } if (race.split) { this._hud2(race, now); return; } if (race.rw) this._rewind(race); if (this.tagEls.length) this._tags(race); const k = this._k, e = this.e;
    const kmh = Math.round(p.kmh);
    if (kmh !== k.kmh) { k.kmh = kmh; e.kmh.textContent = kmh; e.arc.setAttribute('stroke-dasharray', (377 * clamp(kmh / 340, 0, 1)).toFixed(1) + ' 503'); }
    e.nitroFill.style.transform = `scaleX(${clamp(p.nitro / 100, 0, 1).toFixed(3)})`; e.nitroWrap.classList.toggle('on', p.nitroOn);
    if (p.rank !== k.pos) { k.pos = p.rank; e.posNum.textContent = p.rank; e.posSuf.textContent = ordinal(p.rank); }
    const lap = clamp(p.lap + 1, 1, race.laps); if (lap !== k.lap) { k.lap = lap; e.lapNum.textContent = lap; }
    if (now - this._timeT > 40) { this._timeT = now; const t = fmtTime(Math.max(0, race.raceTime)); if (t !== k.time) { k.time = t; e.time.textContent = t; } const b = isFinite(p.bestLap) ? fmtTime(p.bestLap) : '--:--.---'; if (b !== k.best) { k.best = b; e.bestVal.textContent = b; } }
    const key = p.items.join() + p.sel;
    if (key !== k.item) {
      k.item = key; e.slots.forEach((el, i) => { const it = p.items[i]; el.className = 'slot' + (it ? ' has' : '') + (it && i === p.sel ? ' sel' : ''); el.innerHTML = it ? ICONS[it] : ''; el.style.color = it ? hexCss(ITEMS[it].color) : ''; });
      const it = p.item; e.itemName.textContent = it ? ITEMS[it].name : ''; e.itemName.style.color = it ? hexCss(ITEMS[it].color) : ''; e.itemHint.style.opacity = it ? 1 : 0;
    }
    const hp = Math.round(p.health); if (hp !== k.hp) { k.hp = hp; e.hp.style.transform = `scaleX(${clamp(hp / 100, 0, 1)})`; e.hpBar.className = hp < 30 ? 'low' : hp < 60 ? 'mid' : ''; }
    const inc = race.combat.warn > 0; if (inc !== k.inc) { k.inc = inc; e.inc.style.display = inc ? 'block' : 'none'; }
    const fcd = Math.ceil(p.flareCd || 0), fst = fcd + (inc ? 'a' : ''); if (fst !== k.fl) { k.fl = fst; const fb = this._fb || (this._fb = document.getElementById('tFlare')); if (fb) { fb.classList.toggle('cd', fcd > 0); fb.classList.toggle('alert', inc && fcd <= 0); fb.dataset.cd = fcd > 0 ? fcd : ''; } e.inc.firstElementChild.textContent = fcd > 0 ? 'FLARE RECHARGING ' + fcd : document.body.classList.contains('touch') ? 'TAP FLARE' : 'PRESS X FOR FLARE'; }
    const mir = race.qcfg.mirror && race.camCtl.view !== 2 && !race.camCtl.back || race.camCtl.view === 3, ins = race.camCtl.view === 3; if (ins !== this._ins) { this._ins = ins; e.hud.classList.toggle('inside', ins); } if (mir !== this._mir) { this._mir = mir; e.tc.classList.toggle('mir', mir); }
    e.wrong.style.display = p.wrongWay && (p.wrongT || 0) > 0.6 ? 'block' : 'none';
    if (now - this._boardT > 200) {
      this._boardT = now; const s = race.sorted, a = clamp(p.rank - 4, 0, Math.max(0, s.length - 7)); let h = '';
      for (let i = a; i < Math.min(s.length, a + 7); i++) h += `<div class="r${s[i].isPlayer ? ' me' : ''}"><b>${i + 1}</b><i style="color:${hexCss(s[i].color)};background:${hexCss(s[i].color)}"></i>${esc(s[i].name)}</div>`;
      if (h !== this._bh) { this._bh = h; e.board.innerHTML = h; }
    }
    if (now - (this._mmT || 0) > 60) { this._mmT = now; this._minimap(race); }
  }

  _minimap(race, ctx = this.mmCtx) {
    const c = ctx, m = this.mm; if (!m) return; c.clearRect(0, 0, 220, 220); c.drawImage(this.mmBase, 0, 0);
    for (const v of race.racers) {
      const x = v.x * m.sc + m.ox, y = v.z * m.sc + m.oy;
      if (v.me) continue;
      c.fillStyle = hexCss(v.color); c.beginPath(); c.arc(x, y, 4, 0, 6.283); c.fill(); c.strokeStyle = 'rgba(0,0,0,.8)'; c.lineWidth = 1; c.stroke();
    }
    for (const p of race.players) {
      c.save(); c.translate(p.x * m.sc + m.ox, p.z * m.sc + m.oy); c.rotate(Math.PI - p.yaw);
      c.fillStyle = p.me === 2 ? '#ffd21f' : '#fff'; c.beginPath(); c.moveTo(0, -9); c.lineTo(6, 6); c.lineTo(0, 3); c.lineTo(-6, 6); c.closePath(); c.fill(); c.restore();
    }
  }

  toast(text, color = '#fff') { const t = this.e.toast; t.textContent = text; t.style.color = color; t.classList.remove('show'); void t.offsetWidth; t.classList.add('show'); }
  banner(text, color = '#19e6ff') { const b = this.e.banner; b.textContent = text; b.style.color = color; b.style.textShadow = `0 0 30px ${color}`; b.classList.remove('show'); void b.offsetWidth; b.classList.add('show'); }
  count(text, go) { const c = this.e.countdown; c.textContent = text; c.classList.toggle('go', !!go); c.classList.remove('pop'); void c.offsetWidth; c.classList.add('pop'); }
  fans(n, text, total) { this.e.fan.textContent = total.toLocaleString('en-US'); const f = this.e.feed, d = document.createElement('div'), b = document.createElement('b'); b.textContent = '+' + n; d.append(b, text); f.prepend(d); while (f.children.length > 4) f.lastChild.remove(); setTimeout(() => d.remove(), 2200); }
  fps(text) { this.e.fps.textContent = text; }

  showResults(rows, play) {
    const at = (n) => rows.findIndex((r) => r.me === n) + 1, me = at(1), two = play === 'split'; $('rAgain').textContent = 'RACE AGAIN'; $('rAgain').disabled = false; $('rGarage').style.display = ''; $('rMenu').textContent = 'MAIN MENU';
    $('resTitle').classList.toggle('two', two); $('resTitle').innerHTML = two ? `PLAYER ${me < at(2) ? 1 : 2} WINS<small>PLAYER 1: ${me}${ordinal(me)} · PLAYER 2: ${at(2)}${ordinal(at(2))}</small>` : `${me}${ordinal(me)} PLACE<small>${rows[me - 1].fans.toLocaleString('en-US')} FANS</small>`;
    const t0 = rows[0].time; let h = '<div class="rr head"><span>POS</span><span></span><span>DRIVER</span><span>CAR</span><span>TIME</span><span>BEST LAP</span><span>FANS</span></div>';
    rows.forEach((r, i) => { h += `<div class="rr${r.isPlayer ? ' me' : r.human ? ' hum' : ''}"><span>${i + 1}</span><i style="background:${hexCss(r.color)}"></i><span>${esc(r.name)}</span><span class="d">${r.car}</span><span class="t">${i === 0 ? fmtTime(r.time) : '+' + (r.time - t0).toFixed(2) + (r.finished ? '' : ' *')}</span><span class="t">${isFinite(r.best) ? fmtTime(r.best) : '--'}</span><span class="t">${r.me === 1 && !two ? r.fans.toLocaleString('en-US') : ''}</span></div>`; });
    $('resTable').innerHTML = h + (rows.every((r) => r.finished) ? '' : '<div class="hint" style="margin-top:6px">* estimated from current pace</div>'); requestAnimationFrame(() => { const el = document.querySelector('#resTable .me'), t = $('resTable'); if (el) t.scrollTop = Math.max(0, el.offsetTop - t.clientHeight / 2); });
  }
}
