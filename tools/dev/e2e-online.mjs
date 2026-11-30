// Two real browsers, one real server: matchmaking, a turn, and a live first-person duel between
// the two players. Needs Chrome and the dev dependencies.   Usage: node tools/dev/e2e-online.mjs
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = 8793, URL = `http://localhost:${PORT}/`;
const OUT = process.env.OUT || '/tmp';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const server = spawn('node', ['server/index.js'], { cwd: ROOT, env: { ...process.env, PORT, DEV_AUTH: '1', DATA_DIR: 'none', RAILHEAD_ONLINE: '{"offerMs":20000}' }, stdio: ['ignore', 'pipe', 'pipe'] });
server.stdout.on('data', (d) => process.stdout.write('[server] ' + d)); server.stderr.on('data', (d) => process.stdout.write('[server!] ' + d));
await wait(900);

// One browser per player: a background tab stops drawing, which would freeze that player's duel.
const browsers = [];
const fail = (msg) => { throw new Error(msg); };
async function open(name, w, h) {
  const browser = await puppeteer.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', headless: 'new',
    args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'] });
  browsers.push(browser);
  const page = await browser.newPage();
  await page.setViewport({ width: w, height: h, deviceScaleFactor: 1 });
  await page.evaluateOnNewDocument(() => { try { localStorage.setItem('railhead.settings', JSON.stringify({ quality: 'low', hints: false })); } catch {} });
  page.on('pageerror', (e) => console.log(`[${name} pageerror]`, e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/telegram|favicon|404/.test(m.text())) console.log(`[${name}]`, m.text()); });
  await page.goto(URL + '?guest=' + name, { waitUntil: 'load' });
  return page;
}
const click = (page, text) => page.evaluate((text) => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent.includes(text) && !x.disabled); if (!b) throw new Error('no button: ' + text); b.click(); }, text);
const until = async (label, fn, ms = 30000) => { const t0 = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > ms) fail('timed out waiting for ' + label); await wait(150); } };
const tap = async (page, id) => { const p = await page.evaluate((id) => { const r = document.querySelector(`.seal[data-id="${id}"]`).getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; }, id); await page.mouse.click(p[0], p[1]); };
const st = (page) => page.evaluate(() => { const m = window.__railhead && window.__railhead.match; return m && m.state ? { me: m.me, phase: m.state.phase, active: m.state.active, toPlace: m.state.toPlace, battle: m.state.battle, MO: m.state.regions.MO, KS: m.state.regions.KS, log: m.state.log.length } : null; });
const duel = (page) => page.evaluate(() => { const g = window.__duel; return g ? { phase: g.phase, mode: g.mode, men: { ...g.d.men }, bullets: { ...g.d.bullets }, over: g.d.over, me: [g.me.x, g.me.z], foe: [g.foe.x, g.foe.z] } : null; });

try {
  const ann = await open('ann', 420, 760), bob = await open('bob', 760, 420);
  await until('ann signed in', () => ann.evaluate(() => document.querySelector('#menu-note').textContent.includes('Signed in as ann')));
  await click(ann, 'Find a match'); await wait(250); await click(ann, 'Railmen: build');
  await click(bob, 'Find a match'); await wait(250); await click(bob, 'Frontiersmen: stop');
  const a0 = await until('both in the match', async () => { const a = await st(ann), b = await st(bob); return a && b && a.me === 'R' && b.me === 'F' ? a : null; });
  console.log('matched: ann is Railmen, bob is Frontiersmen; ann has', a0.toPlace, 'men to place');
  await ann.screenshot({ path: `${OUT}/e1-ann-map.png` });

  await tap(ann, 'MO'); await wait(200);
  await click(ann, `Place ${a0.toPlace}`);
  await until('attack phase', async () => (await st(ann)).phase === 'attack');
  const b1 = await st(bob);
  if (b1.MO.t !== a0.MO.t + a0.toPlace) fail(`bob did not see the placement: MO ${b1.MO.t}`);
  console.log('placement seen on both screens: Missouri has', b1.MO.t);
  await tap(ann, 'MO'); await wait(200); await tap(ann, 'KS'); await wait(250);
  await click(ann, 'Draw');
  await until('offer on bob\'s screen', () => bob.evaluate(() => !!document.querySelector('.sheet .faceoff')));
  await bob.screenshot({ path: `${OUT}/e2-bob-offer.png` });
  await click(bob, 'Defend it myself');
  await until('both in a live duel', async () => { const a = await duel(ann), b = await duel(bob); return a && b && a.mode === 'pvp' && b.mode === 'pvp' && a.phase === 'live' && b.phase === 'live'; }, 60000);
  console.log('both players are in the street');

  // Move both to spots with a clear line between them (found from the arena itself), then ann fires.
  const spot = await ann.evaluate(async () => {
    const { clearLine, ARENA } = await import('./shared/arena.js');
    const g = window.__duel, free = (x, z) => g.arena.boxes.every((c) => Math.abs(x - c.x) > c.w / 2 + 0.6 || Math.abs(z - c.z) > c.d / 2 + 0.6);
    for (let ax = -9; ax <= 9; ax += 1.5) for (let dx = -9; dx <= 9; dx += 1.5) if (free(ax, 12) && free(dx, -12) && clearLine(g.arena, [ax, ARENA.eye, 12], [dx, 1.15, -12])) return [ax, dx];
    return null;
  });
  if (!spot) fail('no clear line in this street');
  await ann.evaluate((x) => { window.__duel.me.x = x; window.__duel.me.z = 12; }, spot[0]);
  await bob.evaluate((x) => { window.__duel.me.x = x; window.__duel.me.z = -12; }, spot[1]);
  await until('ann sees bob where bob stands', async () => { const a = await duel(ann); return Math.abs(a.foe[0] - spot[1]) < 0.3 && Math.abs(a.foe[1] + 12) < 0.3; }, 20000);
  await bob.screenshot({ path: `${OUT}/e3-bob-duel.png` });
  const before = (await duel(bob)).men.def;
  await ann.evaluate(() => { const g = window.__duel; g.aimAt(g.foe.x, 1.15, g.foe.z); g.fire(); });
  await until('bob loses a man', async () => (await duel(bob)).men.def === before - 1, 15000);
  console.log('ann fired, the server confirmed the hit, and bob lost a man:', JSON.stringify((await duel(bob)).men));
  await ann.screenshot({ path: `${OUT}/e4-ann-duel.png` });
  // Bob shoots back.
  const annBefore = (await duel(ann)).men.atk;
  await bob.evaluate(() => { const g = window.__duel; g.aimAt(g.foe.x, 1.15, g.foe.z); g.fire(); });
  await until('ann loses a man', async () => (await duel(ann)).men.atk === annBefore - 1, 15000);
  console.log('bob fired back and ann lost a man:', JSON.stringify((await duel(ann)).men));
  // Ann finishes the job.
  for (let i = 0; i < 8; i++) {
    const d = await duel(ann); if (!d || d.over || d.men.def === 0) break;
    await wait(1100);
    await ann.evaluate(() => { const g = window.__duel; if (g) { g.aimAt(g.foe.x, 1.15, g.foe.z); g.fire(); } });
  }
  await until('duel over and both back on the map', async () => { const a = await st(ann), b = await st(bob); return a && b && !a.battle && !(await duel(ann)) && !(await duel(bob)) && a.log === b.log ? a : null; }, 60000);
  const a2 = await st(ann), b2 = await st(bob);
  console.log('after the duel: Kansas', JSON.stringify(a2.KS), 'Missouri', JSON.stringify(a2.MO));
  if (JSON.stringify(a2.KS) !== JSON.stringify(b2.KS) || JSON.stringify(a2.MO) !== JSON.stringify(b2.MO)) fail('the two screens disagree');
  await ann.screenshot({ path: `${OUT}/e5-ann-after.png` });
  console.log('E2E OK');
} catch (err) { console.log('E2E FAILED:', err.message); process.exitCode = 1; } finally { for (const b of browsers) await b.close(); server.kill(); }
