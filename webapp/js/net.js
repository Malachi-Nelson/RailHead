// The connection to the game server: one WebSocket, reconnecting on its own.
import { telegram, store } from './platform.js';

function socketUrl(server) {
  if (server === null || server === undefined) return null;
  let base = server || location.origin;
  if (!/^https?:\/\//.test(base)) return null;          // e.g. opened from a file: no server
  return base.replace(/^http/, 'ws').replace(/\/+$/, '') + '/ws';
}

function guest() {
  let g = store.get('guest');
  if (!g) { g = { id: 'g' + Math.random().toString(36).slice(2, 10), name: 'Guest ' + Math.floor(1000 + Math.random() * 9000) }; store.set('guest', g); }
  const forced = new URLSearchParams(location.search).get('guest');   // handy for testing two players in one browser
  return forced ? { id: 'g' + forced, name: forced } : g;
}

export function createNet(server) {
  const url = socketUrl(server);
  const subs = {};
  const pending = new Map();
  let ws = null, rid = 0, retry = 0, timer = 0, pinger = 0, wanted = true;

  const net = {
    status: url ? 'connecting' : 'off',   // off | connecting | ready | denied | down
    reason: '',
    user: null, bot: null, invite: 'start', matches: [],
    on(evt, fn) { (subs[evt] ||= []).push(fn); return () => { subs[evt] = (subs[evt] || []).filter((f) => f !== fn); }; },
    send(msg) { if (ws && ws.readyState === 1) { ws.send(JSON.stringify(msg)); return true; } return false; },
    request(msg, ms = 8000) {
      return new Promise((resolve) => {
        const id = ++rid;
        if (!net.send({ ...msg, rid: id })) return resolve({ ok: false, error: 'Not connected to the server.' });
        const t = setTimeout(() => { pending.delete(id); resolve({ ok: false, error: 'The server did not answer.' }); }, ms);
        pending.set(id, (reply) => { clearTimeout(t); resolve(reply); });
      });
    },
    connect, close() { wanted = false; clearTimeout(timer); if (ws) ws.close(); },
  };
  const emit = (evt, ...args) => { for (const fn of subs[evt] || []) fn(...args); };
  const setStatus = (s, reason = '') => { if (net.status !== s || net.reason !== reason) { net.status = s; net.reason = reason; emit('status', s); } };

  function connect() {
    if (!url || !wanted) return;
    clearTimeout(timer);
    try { ws = new WebSocket(url); } catch { return fail(); }
    ws.onopen = () => {
      retry = 0;
      ws.send(JSON.stringify(telegram.on ? { t: 'hello', initData: telegram.initData } : { t: 'hello', guest: guest() }));
      clearInterval(pinger); pinger = setInterval(() => net.send({ t: 'ping' }), 25000);
    };
    ws.onmessage = (ev) => {
      let m; try { m = JSON.parse(ev.data); } catch { return; }
      switch (m.t) {
        case 'welcome': net.user = m.user; net.bot = m.bot; net.invite = m.invite || 'start'; net.matches = m.matches || []; setStatus('ready'); emit('welcome', m); emit('open'); emit('matches', net.matches); break;
        case 'denied': wanted = false; setStatus('denied', m.reason || ''); break;
        case 'matches': net.matches = m.matches || []; emit('matches', net.matches); break;
        case 'reply': { const cb = pending.get(m.rid); if (cb) { pending.delete(m.rid); cb(m); } break; }
        case 'match': emit('match', m.match, m.events, m.extra); break;
        case 'pong': break;
        default: emit(m.t, m);
      }
    };
    ws.onclose = () => { clearInterval(pinger); if (wanted) fail(); };
    ws.onerror = () => {};
  }
  function fail() {
    if (net.status !== 'denied') setStatus(net.user ? 'down' : (retry > 1 ? 'down' : 'connecting'));
    retry++;
    timer = setTimeout(connect, Math.min(15000, 800 * 2 ** Math.min(retry, 5)));
  }

  document.addEventListener('visibilitychange', () => {
    net.send({ t: 'presence', active: !document.hidden });
    if (!document.hidden && wanted && (!ws || ws.readyState > 1)) { retry = 0; connect(); }
  });

  if (url) connect();
  return net;
}
