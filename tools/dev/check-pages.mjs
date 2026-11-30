// Serves dist-pages/ under /RailHead/ (as GitHub Pages does) and plays the start of a practice
// game in headless Chrome: title, new game, place men, attack, and the shootout loading.
// Run "node tools/build-pages.mjs" first.   Usage: node tools/dev/check-pages.mjs
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import { fileURLToPath } from 'node:url';

const DIST = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../dist-pages'), PORT = 8811, BASE = '/RailHead/';
const OUT = process.env.OUT || '/tmp';
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.txt': 'text/plain' };
const srv = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (!u.pathname.startsWith(BASE)) { res.writeHead(404); return res.end('outside base'); }
  let f = path.join(DIST, u.pathname.slice(BASE.length) || 'index.html');
  if (!f.startsWith(DIST) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end('nope ' + u.pathname); }
  res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }); res.end(fs.readFileSync(f));
}).listen(PORT);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (label, fn, ms = 30000) => { const t0 = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error('timed out waiting for ' + label); await wait(150); } };
const browser = await puppeteer.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
let failed = false;
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 420, height: 800, deviceScaleFactor: 1 });
  const bad = [];
  page.on('pageerror', (e) => bad.push('pageerror: ' + e.message));
  page.on('requestfailed', (r) => { if (!/telegram\.org/.test(r.url())) bad.push('failed: ' + r.url()); });
  page.on('response', (r) => { if (r.status() >= 400 && !/telegram\.org|favicon/.test(r.url())) bad.push(r.status() + ' ' + r.url()); });
  await page.evaluateOnNewDocument(() => { try { localStorage.setItem('railhead.settings', JSON.stringify({ quality: 'low', hints: false })); } catch {} });
  await page.goto(`http://localhost:${PORT}${BASE}${process.argv[2] || ''}`, { waitUntil: 'load' });
  const click = (text) => page.evaluate((text) => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent.includes(text) && !x.disabled); if (!b) throw new Error('no button: ' + text); b.click(); }, text);
  await until('menu', () => page.evaluate(() => document.querySelectorAll('#menu button').length > 2));
  console.log('menu:', await page.evaluate(() => [...document.querySelectorAll('#menu .menu-main')].map((x) => x.textContent + (x.closest('button').disabled ? ' (off)' : '')).join(' | ')));
  console.log('note:', await page.evaluate(() => document.querySelector('#menu-note').textContent));
  await page.screenshot({ path: `${OUT}/pg1-title.png` });
  await click('Practice against the computer'); await wait(300); await click('Start');
  const st = () => page.evaluate(() => { const m = window.__railhead && window.__railhead.match; return m && m.state ? { phase: m.state.phase, toPlace: m.state.toPlace, battle: !!m.state.battle } : null; });
  const s0 = await until('game state', st);
  console.log('practice game started:', JSON.stringify(s0));
  const tap = async (id) => { const p = await page.evaluate((id) => { const r = document.querySelector(`.seal[data-id="${id}"]`).getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; }, id); await page.mouse.click(p[0], p[1]); };
  await tap('MO'); await wait(200); await click(`Place ${s0.toPlace}`);
  await until('attack phase', async () => (await st()).phase === 'attack');
  await tap('MO'); await wait(200); await tap('KS'); await wait(250); await click('Draw');
  await until('shootout running', () => page.evaluate(() => !!window.__duel), 40000);
  await wait(4500);
  await page.screenshot({ path: `${OUT}/pg2-duel.png` });
  console.log('shootout loaded from the lazy part:', await page.evaluate(() => JSON.stringify({ phase: window.__duel.phase, mode: window.__duel.mode })));
  if (bad.length) { failed = true; console.log('PROBLEMS:\n ' + bad.join('\n ')); } else console.log('no page errors, no failed requests');
} catch (e) { failed = true; console.log('FAILED:', e.message); }
await browser.close(); srv.close();
process.exit(failed ? 1 : 0);
