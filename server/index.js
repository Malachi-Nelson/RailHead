// RailHead game server. One process does everything:
//   - serves the game page (the webapp/ folder)
//   - runs matches over a WebSocket at /ws
//   - runs the Telegram bot (if BOT_TOKEN is set)
//
//   npm start            production
//   npm run dev          local testing: lets browsers sign in as guests, no Telegram needed
//
// Settings come from the environment, or from a .env file beside package.json:
//   PORT        port to listen on (default 8080)
//   BOT_TOKEN   the bot's token from @BotFather. Without it nobody can sign in (except dev guests).
//   PUBLIC_URL  the https:// address this server is reachable at; the bot's Play button opens it
//   DATA_DIR    where matches are saved (default ./data)
//   DEV_AUTH    set to 1 (or start with --dev) to allow guest sign-in without Telegram. Never on a public server.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { Hub } from './hub.js';
import { Store } from './store.js';
import { TelegramBot } from './telegram.js';
import { CONFIG } from '../webapp/shared/config.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WEB = path.join(ROOT, 'webapp');

// ---- Settings -------------------------------------------------------------------------------
const envFile = path.join(ROOT, '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
}
const PORT = Number(process.env.PORT || 8080);
const BOT_TOKEN = process.env.BOT_TOKEN || '';
const PUBLIC_URL = process.env.PUBLIC_URL || '';
const DEV_AUTH = process.env.DEV_AUTH === '1' || process.argv.includes('--dev');
const DATA_DIR = process.env.DATA_DIR === 'none' ? null : path.resolve(ROOT, process.env.DATA_DIR || 'data');
// For automated tests: shorten the online timers, e.g. RAILHEAD_ONLINE='{"offerMs":300}'
if (process.env.RAILHEAD_ONLINE) Object.assign(CONFIG.online, JSON.parse(process.env.RAILHEAD_ONLINE));
if (process.env.RAILHEAD_DUEL) Object.assign(CONFIG.duel, JSON.parse(process.env.RAILHEAD_DUEL));

const log = (...a) => console.log(new Date().toISOString().slice(0, 19).replace('T', ' '), ...a);

// ---- Static files -----------------------------------------------------------------------------
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8', '.woff2': 'font/woff2' };
const zipped = new Map();   // path -> { tag, body }

function serve(req, res) {
  let pathname;
  try { pathname = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { res.writeHead(400).end(); return; }
  if (pathname === '/healthz') { res.writeHead(200, { 'content-type': 'text/plain' }).end('ok'); return; }
  if (pathname.endsWith('/')) pathname += 'index.html';
  const file = path.normalize(path.join(WEB, pathname));
  if (!file.startsWith(WEB + path.sep)) { res.writeHead(403).end(); return; }
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found'); return; }
    const tag = `"${st.size}-${Math.round(st.mtimeMs)}"`;
    const type = TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream';
    const head = { 'content-type': type, etag: tag, 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff' };
    if (req.headers['if-none-match'] === tag) { res.writeHead(304, head).end(); return; }
    if (req.method === 'HEAD') { res.writeHead(200, head).end(); return; }
    const gz = /gzip/.test(req.headers['accept-encoding'] || '') && /^(text|application\/json|image\/svg)/.test(type);
    if (!gz) { res.writeHead(200, { ...head, 'content-length': st.size }); fs.createReadStream(file).pipe(res); return; }
    const hit = zipped.get(file);
    const send = (body) => res.writeHead(200, { ...head, 'content-encoding': 'gzip', vary: 'accept-encoding', 'content-length': body.length }).end(body);
    if (hit && hit.tag === tag) return send(hit.body);
    fs.readFile(file, (e, raw) => {
      if (e) { res.writeHead(500).end(); return; }
      zlib.gzip(raw, (e2, body) => { if (e2) { res.writeHead(500).end(); return; } zipped.set(file, { tag, body }); send(body); });
    });
  });
}

// ---- Start ------------------------------------------------------------------------------------
const store = new Store(DATA_DIR);
const telegram = BOT_TOKEN ? new TelegramBot({ token: BOT_TOKEN, publicUrl: PUBLIC_URL, log }) : null;
const hub = new Hub({ store, telegram, botToken: BOT_TOKEN, devAuth: DEV_AUTH, log });

const server = http.createServer((req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405).end(); return; }
  serve(req, res);
});
const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });
server.on('upgrade', (req, socket, head) => {
  if (new URL(req.url, 'http://x').pathname !== '/ws') { socket.destroy(); return; }
  wss.handleUpgrade(req, socket, head, (ws) => {
    const conn = hub.connect((msg) => { if (ws.readyState === 1) ws.send(JSON.stringify(msg)); });
    ws.isAlive = true;
    ws.on('pong', () => { ws.isAlive = true; });
    ws.on('message', (data, isBinary) => {
      if (isBinary) return;
      let msg; try { msg = JSON.parse(data.toString()); } catch { return; }
      try { hub.handle(conn, msg); } catch (err) { log('error handling', msg && msg.t, err); }
    });
    ws.on('close', () => hub.disconnect(conn));
    ws.on('error', () => {});
  });
});
// Drop connections that stopped answering, and run the turn clocks.
const beat = setInterval(() => { for (const ws of wss.clients) { if (!ws.isAlive) { ws.terminate(); continue; } ws.isAlive = false; ws.ping(); } }, 30000);
const clock = setInterval(() => { try { hub.tick(); } catch (err) { log('tick error', err); } }, 1000);

server.listen(PORT, () => {
  log(`RailHead is listening on port ${PORT}.`);
  if (DEV_AUTH) log('DEV_AUTH is on: anyone can sign in as a guest. Do not use this on a public server.');
  if (!BOT_TOKEN && !DEV_AUTH) log('No BOT_TOKEN set: the page is served and practice works, but nobody can sign in to play online.');
  if (telegram) telegram.start().catch((err) => log('Telegram bot could not start:', err.message));
});

function shutdown() {
  log('Shutting down.');
  clearInterval(beat); clearInterval(clock);
  if (telegram) telegram.stop();
  hub.stop();
  for (const ws of wss.clients) ws.terminate();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1500).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
