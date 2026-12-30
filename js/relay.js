// Online rooms for any web address (Vercel, your own site, Claude): players talk through a free public MQTT broker over secure WebSocket.
// It offers the same small interface as Claude's own room: join(name) -> { presence(p), onPeers(cb, dead), leave() }.
// Nothing is stored. Every message is only the sender's small state, and net.js treats all of it as untrusted input.

const BROKERS = ['wss://broker.emqx.io:8084/mqtt', 'wss://broker.hivemq.com:8884/mqtt', 'wss://test.mosquitto.org:8081'];
const BEAT = 2000, DEAD = 7500, MAX = 4096, SEND_MS = 33;
let lib = null;

function load() {
  if (window.mqtt) return Promise.resolve(window.mqtt); if (lib) return lib;
  return (lib = new Promise((ok, no) => { const s = document.createElement('script'); s.src = 'js/vendor/mqtt.min.js'; s.onload = () => (window.mqtt ? ok(window.mqtt) : no(new Error('mqtt'))); s.onerror = () => { lib = null; no(new Error('mqtt load')); }; document.head.appendChild(s); }));
}
const rid = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => (b % 36).toString(36)).join('');
const list = () => { const q = new URLSearchParams(location.search).get('broker'); return q ? [q] : window.NS_BROKERS || BROKERS; };

function connect(mqtt, me, topic) {
  const urls = list();
  return new Promise((ok, no) => {
    let i = 0;
    const next = () => {
      if (i >= urls.length) { const e = new Error('no broker'); e.code = 'not_granted'; no(e); return; }
      const c = mqtt.connect(urls[i++], { clientId: 'ns_' + me, clean: true, reconnectPeriod: 0, connectTimeout: 6000, keepalive: 20, will: { topic: topic + '/' + me, payload: JSON.stringify({ bye: 1 }), qos: 0, retain: false } });
      let done = false;
      const fail = () => { if (done) return; done = true; try { c.end(true); } catch (e) { /* closed */ } next(); };
      c.once('connect', () => { if (done) return; done = true; c.removeListener('error', fail); c.removeListener('close', fail); ok(c); });
      c.once('error', fail); c.once('close', fail); setTimeout(fail, 7000);
    };
    next();
  });
}

export async function relayJoin(name) {
  const mqtt = await load().catch(() => { const e = new Error('no lib'); e.code = 'not_granted'; throw e; }), me = rid(), topic = 'neonsurge/v1/' + String(name).replace(/[^a-z0-9-]/gi, '').slice(0, 24);
  const c = await connect(mqtt, me, topic);
  const P = new Map(), subs = new Set(); let mine = {}, delta = {}, timer = 0, alive = true, last = new Map(), fireQ = 0, deadCb = null;
  P.set(me, { peer: me, sameTab: true, kind: 'viewer', presence: {}, seen: Date.now() });

  const put = (data, d, full) => { const o = full ? {} : { ...data }; for (const k in d) { if (d[k] === null) delete o[k]; else o[k] = d[k]; } return o; };
  const fire = () => {
    if (fireQ || !alive) return; fireQ = setTimeout(() => {
      fireQ = 0; if (!alive) return; const peers = [...P.values()], joined = peers.filter((p) => !last.has(p.peer)), left = [...last.values()].filter((p) => !P.has(p.peer));
      const updated = peers.filter((p) => last.has(p.peer) && last.get(p.peer) !== p.presence); last = new Map(peers.map((p) => [p.peer, p]));
      for (const s of subs) s({ peers, joined, left, updated });
    }, 0);
  };
  const pub = (m) => { if (!alive || !c.connected) return; try { c.publish(topic + '/' + me, JSON.stringify(m), { qos: 0 }); } catch (e) { /* socket closing */ } };
  const flush = () => { timer = 0; if (!Object.keys(delta).length) return; const d = delta; delta = {}; pub({ d }); };
  const full = () => pub({ d: mine, full: 1 });

  c.subscribe(topic + '/+', { qos: 0 }, (err) => { if (!err) pub({ hi: 1 }); });
  c.on('message', (t, buf) => {
    const id = t.slice(topic.length + 1); if (id === me || !id || id.length > 16) return; let m; try { m = JSON.parse(buf.toString()); } catch (e) { return; } if (!m || typeof m !== 'object') return;
    if (m.bye) { if (P.delete(id)) fire(); return; }
    if (m.hi) setTimeout(full, Math.random() * 250);
    if (m.d && typeof m.d === 'object' && !Array.isArray(m.d)) {
      const was = P.get(id), p = was || { peer: id, sameTab: false, kind: 'viewer', presence: {}, seen: 0 }; p.presence = put(p.presence, m.d, !!m.full); p.seen = Date.now(); P.set(id, p); fire();
    } else if (m.hi) { const p = P.get(id); if (p) p.seen = Date.now(); }
  });
  const sweep = setInterval(() => { const n = Date.now(); let ch = false; for (const [id, p] of P) if (id !== me && n - p.seen > DEAD) { P.delete(id); ch = true; } if (ch) fire(); if (alive) full(); }, BEAT);
  const die = () => { if (!alive) return; alive = false; clearInterval(sweep); clearTimeout(timer); clearTimeout(fireQ); if (deadCb) deadCb(); };
  c.on('close', die); c.on('error', die); c.on('offline', die);
  window.addEventListener('pagehide', () => { pub({ bye: 1 }); try { c.end(true); } catch (e) { /* closed */ } });

  return {
    async presence(p) {
      for (const k in p) { if (p[k] === null) delete mine[k]; else mine[k] = p[k]; delta[k] = p[k]; }
      if (JSON.stringify(mine).length > MAX) { const e = new Error('too big'); e.code = 'invalid_argument'; throw e; }
      P.get(me).presence = { ...mine }; if (!timer) timer = setTimeout(flush, SEND_MS); fire();
    },
    onPeers(cb, dead) { subs.add(cb); deadCb = dead || null; fire(); return () => subs.delete(cb); },
    async leave() { if (!alive) return; pub({ bye: 1 }); alive = false; clearInterval(sweep); clearTimeout(timer); clearTimeout(fireQ); try { c.end(true); } catch (e) { /* closed */ } },
  };
}
