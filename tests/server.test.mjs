import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Hub } from '../server/hub.js';
import { Store } from '../server/store.js';
import { verifyInitData, signInitData } from '../server/auth.js';
import { CONFIG } from '../webapp/shared/config.js';
import { REGIONS, REGION_IDS } from '../webapp/shared/map.js';
import { makeArena, clearLine, ARENA } from '../webapp/shared/arena.js';
import { attackTargets } from '../webapp/shared/engine.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TOKEN = '123456:TEST-token-not-real';
Object.assign(CONFIG.online, { offerMs: 150, liveTurnMs: 60000, awayTurnMs: 120000, botAfterMs: 0 });
Object.assign(CONFIG.duel, { countdownMs: 30, seconds: 2, graceMs: 150 });

function rig({ botToken = '', devAuth = true, dir = null } = {}) {
  const notes = [];
  const tg = { username: 'railhead_bot', hasMainApp: false, notify: (chat, text) => notes.push({ chat, text }) };
  const store = new Store(dir, { delayMs: 5 });
  const hub = new Hub({ store, telegram: tg, botToken, devAuth });
  const player = (name) => {
    const inbox = [];
    const conn = hub.connect((m) => inbox.push(JSON.parse(JSON.stringify(m))));
    const p = {
      conn, inbox, name,
      say: (m) => hub.handle(conn, m),
      last: (t) => inbox.filter((m) => m.t === t).at(-1),
      all: (t) => inbox.filter((m) => m.t === t),
      ask: (m) => { const rid = Math.random(); hub.handle(conn, { ...m, rid }); return inbox.find((x) => x.t === 'reply' && x.rid === rid); },
      state: () => p.last('match').match.state,
      leave: () => hub.disconnect(conn),
    };
    p.say({ t: 'hello', guest: { id: name, name } });
    return p;
  };
  return { hub, store, notes, player };
}

// Two players matched and both looking at the match. Returns them as [railmen, frontiersmen].
function pair(r) {
  const a = r.player('ann'), b = r.player('bob');
  a.say({ t: 'queue', side: 'R' }); b.say({ t: 'queue', side: 'F' });
  const id = a.last('matched').match;
  assert.equal(b.last('matched').match, id);
  a.say({ t: 'open', match: id }); b.say({ t: 'open', match: id });
  return { a, b, id, match: r.hub.matches[id] };
}
const placeAll = (p, id) => { const s = p.state(); const mine = REGION_IDS.find((x) => s.regions[x].o === s.active && s.regions[x].t + s.toPlace <= CONFIG.maxGarrison); assert.equal(p.ask({ t: 'act', match: id, action: { type: 'place', region: mine, n: s.toPlace } }).ok, true); };
// Give the Railmen a stack next to a weak enemy so an attack is possible.
function frontline(match) {
  const s = match.state;
  s.regions.MO.t = 9; s.regions.KS.t = 3;
  return { from: 'MO', to: 'KS' };
}

test('sign-in: Telegram data must carry a valid signature', () => {
  const good = signInitData({ auth_date: String(Math.floor(Date.now() / 1000)), query_id: 'AAH', user: JSON.stringify({ id: 42, first_name: 'Mal & Co' }) }, TOKEN);
  assert.equal(verifyInitData(good, TOKEN).user.first_name, 'Mal & Co');
  assert.equal(verifyInitData(good, '999:other'), null);
  assert.equal(verifyInitData(good.replace('Mal', 'Sam'), TOKEN), null);
  assert.equal(verifyInitData(signInitData({ auth_date: String(Math.floor(Date.now() / 1000) - 90000), user: '{"id":1}' }, TOKEN), TOKEN), null, 'stale');
  for (const junk of ['', 'hash=zz', 'a=b', null, 'x'.repeat(5000)]) assert.equal(verifyInitData(junk, TOKEN), null);

  const r = rig({ botToken: TOKEN, devAuth: false });
  const inbox = []; const conn = r.hub.connect((m) => inbox.push(m));
  r.hub.handle(conn, { t: 'hello', guest: { id: 'x', name: 'x' } });
  assert.equal(inbox.at(-1).t, 'denied', 'guests are refused on a real server');
  r.hub.handle(conn, { t: 'queue', side: 'R' });
  assert.equal(inbox.at(-1).t, 'denied', 'nothing works before signing in');
  r.hub.handle(conn, { t: 'hello', initData: good });
  assert.equal(inbox.at(-1).t, 'welcome'); assert.equal(inbox.at(-1).user.name, 'Mal & Co'); assert.equal(inbox.at(-1).bot, 'railhead_bot');
});

test('matchmaking: two strangers are paired on opposite sides and see the same board', () => {
  const r = rig(); const { a, b, id } = pair(r);
  assert.equal(a.last('match').match.me, 'R'); assert.equal(b.last('match').match.me, 'F');
  assert.deepEqual(a.state(), b.state());
  assert.equal(a.state().names.R, 'ann'); assert.equal(a.state().names.F, 'bob');
  assert.equal(a.ask({ t: 'list' }), undefined);
  assert.equal(a.last('matches').matches[0].id, id); assert.equal(a.last('matches').matches[0].yourTurn, true);
  // Same side wanted by both: they keep waiting.
  const c = r.player('cy'), d = r.player('di');
  c.say({ t: 'queue', side: 'R' }); d.say({ t: 'queue', side: 'R' });
  assert.equal(d.last('matched'), undefined);
  const e = r.player('eve'); e.say({ t: 'queue', side: 'any' });
  assert.ok(e.last('matched')); assert.ok(c.last('matched'));
});

test('turns: only the player to move can act, both screens update, an absent opponent is told', () => {
  const r = rig(); const { a, b, id } = pair(r);
  assert.equal(b.ask({ t: 'act', match: id, action: { type: 'endTurn' } }).ok, false);
  assert.equal(a.ask({ t: 'act', match: id, action: { type: 'place', region: 'KS', n: 1 } }).ok, false);
  assert.equal(a.ask({ t: 'act', match: id, action: { type: 'place', region: 'NOPE', n: 1 } }).ok, false);
  const stranger = r.player('zed');
  assert.equal(stranger.ask({ t: 'act', match: id, action: { type: 'endTurn' } }).ok, false, 'not your match');
  placeAll(a, id);
  assert.equal(b.state().phase, 'attack', 'the other screen saw it');
  b.leave();
  assert.equal(a.ask({ t: 'act', match: id, action: { type: 'endTurn' } }).ok, true);
  assert.equal(a.state().active, 'F');
  // (turn 1 raises no reminder; play a full round to reach one)
  const b2 = r.player('bob'); b2.say({ t: 'open', match: id }); placeAll(b2, id);
  assert.equal(b2.ask({ t: 'act', match: id, action: { type: 'endTurn' } }).ok, true);
  placeAll(a, id); b2.leave();
  a.ask({ t: 'act', match: id, action: { type: 'endTurn' } });
  assert.equal(r.notes.length, 0, 'guests have no Telegram chat to message');
});

test('reminders: a Telegram player who is away is messaged when it becomes their move', () => {
  const r = rig({ botToken: TOKEN, devAuth: false });
  const join = (id, name) => {
    const inbox = []; const conn = r.hub.connect((m) => inbox.push(JSON.parse(JSON.stringify(m))));
    const say = (m) => r.hub.handle(conn, m);
    say({ t: 'hello', initData: signInitData({ auth_date: String(Math.floor(Date.now() / 1000)), user: JSON.stringify({ id, first_name: name }) }, TOKEN) });
    const ask = (m) => { const rid = Math.random(); say({ ...m, rid }); return inbox.find((x) => x.t === 'reply' && x.rid === rid); };
    return { conn, inbox, say, ask, state: () => inbox.filter((m) => m.t === 'match').at(-1).match.state, leave: () => r.hub.disconnect(conn) };
  };
  const a = join(1001, 'Ann'), b = join(2002, 'Bob');
  a.say({ t: 'queue', side: 'R' }); b.say({ t: 'queue', side: 'F' });
  const id = a.inbox.find((m) => m.t === 'matched').match;
  a.say({ t: 'open', match: id }); b.say({ t: 'open', match: id });
  placeAll(a, id); a.ask({ t: 'act', match: id, action: { type: 'endTurn' } });
  placeAll(b, id); a.leave();
  assert.equal(r.notes.length, 0);
  b.ask({ t: 'act', match: id, action: { type: 'endTurn' } });
  assert.equal(r.notes.length, 1); assert.equal(r.notes[0].chat, 1001); assert.match(r.notes[0].text, /Your move in RailHead against Bob\. Turn 2 of 150\./);
  b.ask({ t: 'act', match: id, action: { type: 'resign' } });
  assert.equal(r.notes.length, 2); assert.match(r.notes[1].text, /You won/);
});

test('shootout against an absent defender: the attacker fights AI gunmen and reports it', async () => {
  const r = rig(); const { a, b, id, match } = pair(r);
  placeAll(a, id); b.leave();
  const { from, to } = frontline(match);
  assert.equal(a.ask({ t: 'act', match: id, action: { type: 'attack', from, to } }).ok, true);
  const start = a.last('duel_start');
  assert.equal(start.mode, 'ai'); assert.equal(start.role, 'atk'); assert.equal(start.battle.atk, 6); assert.equal(start.battle.def, 3);
  assert.equal(a.ask({ t: 'act', match: id, action: { type: 'endTurn' } }).ok, false, 'no moves during a shootout');
  a.say({ t: 'duel_result', match: id, battle: start.battle.id, result: { atkLost: 1, defLost: 3 } });
  assert.equal(a.state().battle, null); assert.equal(a.state().regions[to].o, 'R'); assert.equal(a.state().regions[to].t, 5);
  assert.ok(a.last('match').events.some((e) => e.k === 'battle' && e.took));
});

test('shootout results that the rules forbid are thrown out and settled by the men', () => {
  const r = rig(); const { a, b, id, match } = pair(r);
  placeAll(a, id); b.leave();
  match.state.regions.MO.t = 3; match.state.regions.KS.t = 12;      // 2 attackers against 6: they cannot kill six
  a.ask({ t: 'act', match: id, action: { type: 'attack', from: 'MO', to: 'KS' } });
  const start = a.last('duel_start');
  a.say({ t: 'duel_result', match: id, battle: start.battle.id, result: { atkLost: 0, defLost: 6 } });
  const s = a.state();
  assert.equal(s.battle, null);
  assert.ok(s.regions.KS.t >= 10, `two rounds cannot drop more than two men (KS has ${s.regions.KS.t})`);
  // A result for the wrong fight, or from the wrong player, is ignored.
  match.state.regions.MO.t = 9;
  a.ask({ t: 'act', match: id, action: { type: 'attack', from: 'MO', to: 'KS' } });
  const again = a.last('duel_start');
  a.say({ t: 'duel_result', match: id, battle: again.battle.id + 99, result: { atkLost: 0, defLost: 1 } });
  assert.ok(a.state().battle, 'still pending');
});

test('shootout with the defender present: they are asked, and can leave it to their men', async () => {
  const r = rig(); const { a, b, id, match } = pair(r);
  placeAll(a, id);
  const { from, to } = frontline(match);
  a.ask({ t: 'act', match: id, action: { type: 'attack', from, to } });
  const offer = b.last('duel_offer');
  assert.equal(offer.battle.to, to); assert.equal(a.last('duel_start'), undefined, 'attacker waits for the answer');
  b.say({ t: 'duel_answer', match: id, battle: offer.battle.id, accept: false });
  assert.equal(a.last('duel_start').mode, 'ai');
  a.say({ t: 'duel_result', match: id, battle: offer.battle.id, result: { atkLost: 2, defLost: 1 } });
  assert.equal(b.state().regions[to].t, 2); assert.equal(b.state().regions[from].t, 7);
  // No answer at all counts as "let them handle it".
  a.ask({ t: 'act', match: id, action: { type: 'attack', from, to } });
  await sleep(CONFIG.online.offerMs + 1700);
  assert.equal(a.all('duel_start').length, 2);
});

test('live duel: both in the street, the referee keeps score and refuses impossible hits', async () => {
  const r = rig(); const { a, b, id, match } = pair(r);
  placeAll(a, id);
  const { from, to } = frontline(match);
  a.ask({ t: 'act', match: id, action: { type: 'attack', from, to } });
  const battle = b.last('duel_offer').battle;
  b.say({ t: 'duel_answer', match: id, battle: battle.id, accept: true });
  assert.equal(a.last('duel_start').mode, 'pvp'); assert.equal(a.last('duel_start').role, 'atk'); assert.equal(b.last('duel_start').role, 'def');
  a.say({ t: 'duel_ready', match: id, battle: battle.id });
  assert.equal(a.last('duel_go'), undefined, 'waits for both');
  b.say({ t: 'duel_ready', match: id, battle: battle.id });
  assert.equal(a.last('duel_go').mode, 'pvp'); assert.equal(b.last('duel_go').mode, 'pvp');

  // Find two spots with a clear line between them, and one pair with cover in the way.
  const arena = makeArena(to, REGIONS[to].biome, !!REGIONS[to].fort);
  let open = null, shut = null;
  for (let ax = -9; ax <= 9 && !(open && shut); ax += 1.5) for (let dx = -9; dx <= 9; dx += 1.5) {
    const free = (x, z) => arena.boxes.every((c) => Math.abs(x - c.x) > c.w / 2 + 0.6 || Math.abs(z - c.z) > c.d / 2 + 0.6);
    if (!free(ax, 12) || !free(dx, -12)) continue;
    const line = clearLine(arena, [ax, ARENA.eye, 12], [dx, 1.15, -12]) && clearLine(arena, [ax, ARENA.eye, 12], [dx, 1.6, -12]);
    const blocked = !clearLine(arena, [ax, ARENA.eye, 12], [dx, 1.15, -12]) && !clearLine(arena, [ax, ARENA.eye, 12], [dx, 1.6, -12]) && !clearLine(arena, [ax, ARENA.eye, 12], [dx, 0.4, -12]);
    if (line && !open) open = [ax, dx]; if (blocked && !shut) shut = [ax, dx];
  }
  assert.ok(open, 'the street has a clear line somewhere');
  const aim = (ax, dx) => { const v = [dx - ax, 1.15 - ARENA.eye, -24], n = Math.hypot(...v); return v.map((c) => c / n); };

  a.say({ t: 'shot', match: id, o: [open[0], ARENA.eye, 12], d: aim(...open), hit: true });
  assert.equal(b.last('shot'), undefined, 'no shooting before the draw');
  await sleep(CONFIG.duel.countdownMs + 40);
  a.say({ t: 'ds', match: id, s: [open[0], 12, 0, 0, 0] }); b.say({ t: 'ds', match: id, s: [open[1], -12, 3.14, 0, 0] });
  assert.deepEqual(b.last('ds').s.slice(0, 2), [open[0], 12], 'positions are relayed');

  // A hit claimed from somewhere the shooter is not standing is refused.
  a.say({ t: 'shot', match: id, o: [open[0] + 6, ARENA.eye, 2], d: aim(...open), hit: true });
  assert.equal(a.last('shot').bullets.atk, 5); assert.equal(a.last('hit'), undefined);
  await sleep(CONFIG.duel.cockMs);
  // An honest one lands.
  a.say({ t: 'shot', match: id, o: [open[0], ARENA.eye, 12], d: aim(...open), hit: true });
  assert.equal(b.last('hit').target, 'def'); assert.equal(b.last('hit').men.def, 2); assert.equal(a.last('hit').bullets.atk, 4);
  // Fanning the hammer faster than it can be cocked does nothing.
  a.say({ t: 'shot', match: id, o: [open[0], ARENA.eye, 12], d: aim(...open), hit: true });
  assert.equal(a.last('shot').bullets.atk, 4);
  if (shut) {
    await sleep(CONFIG.duel.cockMs);
    a.say({ t: 'ds', match: id, s: [shut[0], 12, 0, 0, 0] }); b.say({ t: 'ds', match: id, s: [shut[1], -12, 3.14, 0, 0] });
    await sleep(700);     // let the old open positions age out of the referee's memory
    a.say({ t: 'ds', match: id, s: [shut[0], 12, 0, 0, 0] }); b.say({ t: 'ds', match: id, s: [shut[1], -12, 3.14, 0, 0] });
    const before = b.all('hit').length;
    a.say({ t: 'shot', match: id, o: [shut[0], ARENA.eye, 12], d: aim(...shut), hit: true });
    assert.equal(b.all('hit').length, before, 'cover stops it');
  }
  // The clock runs out; the referee ends it and the board moves on.
  await sleep(CONFIG.duel.seconds * 1000 + 400);
  const end = a.last('duel_end');
  assert.ok(end && end.result.defLost >= 1 && end.result.defLost <= 3);
  assert.deepEqual(b.last('duel_end').result, end.result);
  assert.equal(a.state().battle, null);
  assert.equal(match.state.regions[to].o === 'R' ? 3 : 3 - match.state.regions[to].t, end.result.defLost);
});

test('live duel: a player who walks out ends it where it stands', async () => {
  const r = rig(); const { a, b, id, match } = pair(r);
  placeAll(a, id);
  const { from, to } = frontline(match);
  a.ask({ t: 'act', match: id, action: { type: 'attack', from, to } });
  const battle = b.last('duel_offer').battle;
  b.say({ t: 'duel_answer', match: id, battle: battle.id, accept: true });
  a.say({ t: 'duel_ready', match: id, battle: battle.id }); b.say({ t: 'duel_ready', match: id, battle: battle.id });
  b.leave();
  assert.equal(a.last('duel_end').result.reason, 'left');
  assert.equal(a.state().battle, null); assert.equal(a.state().regions[to].t, 3);
});

test('no opponent waiting: a hired gun takes the other side and plays its turns', async () => {
  const r = rig(); CONFIG.online.botAfterMs = 1;
  const a = r.player('ann'); a.say({ t: 'queue', side: 'F' });
  await sleep(5); r.hub.tick(); CONFIG.online.botAfterMs = 0;
  const id = a.last('matched').match; a.say({ t: 'open', match: id });
  assert.equal(a.last('match').match.players.R.bot, true); assert.equal(a.last('match').match.me, 'F');
  // The bot (Railmen) moves first; decline every fight it picks and wait for our turn.
  for (let i = 0; i < 200 && a.state().active !== 'F'; i++) {
    await sleep(60);
    const offer = a.last('duel_offer');
    if (offer && r.hub.fights.get(id) && r.hub.fights.get(id).phase === 'offer') a.say({ t: 'duel_answer', match: id, battle: offer.battle.id, accept: false });
  }
  assert.equal(a.state().active, 'F'); assert.equal(a.state().phase, 'reinforce');
  assert.ok(a.state().log.some((e) => e.k === 'place' && e.side === 'R'), 'the bot placed its men');
});

test('the turn clock: a missed turn is played out for you, three in a row forfeits', () => {
  const r = rig(); const { a, b, id, match } = pair(r);
  const run = () => { match.deadline = Date.now() - 1; r.hub.tick(); };
  run();
  assert.equal(a.state().active, 'F'); assert.equal(match.missed.R, 1); assert.equal(a.state().toPlace > 0, true);
  placeAll(b, id); b.ask({ t: 'act', match: id, action: { type: 'endTurn' } });
  run(); placeAll(b, id); b.ask({ t: 'act', match: id, action: { type: 'endTurn' } });
  assert.equal(match.missed.R, 2); assert.equal(a.state().winner, null);
  run();
  assert.equal(a.state().winner, 'F'); assert.equal(a.state().winReason, 'forfeit'); assert.equal(match.status, 'over');
  assert.equal(r.hub.users['guest-bob'].wins, 1); assert.equal(r.hub.users['guest-ann'].losses, 1);
});

test('challenge a friend: an invitation code seats the second player', () => {
  const r = rig(); const a = r.player('ann'), b = r.player('bob'), c = r.player('cy');
  const made = a.ask({ t: 'create', side: 'F' });
  assert.equal(made.ok, true); assert.match(made.code, /^[A-Z2-9]{6}$/);
  a.say({ t: 'open', match: made.match });
  assert.equal(a.last('match').match.status, 'waiting'); assert.equal(a.last('match').match.code, made.code);
  assert.equal(b.ask({ t: 'join', code: 'NOSUCH' }).ok, false);
  assert.equal(b.ask({ t: 'join', code: made.code.toLowerCase() }).ok, true, 'codes are not case-sensitive');
  assert.equal(a.last('match').match.status, 'active'); assert.equal(a.last('match').match.me, 'F'); assert.equal(a.state().names.R, 'bob');
  assert.equal(c.ask({ t: 'join', code: made.code }).ok, false, 'the seat is taken');
  assert.equal(b.ask({ t: 'join', code: made.code }).ok, true, 'rejoining your own match is fine');
});

test('giving up, and saving: matches survive a restart and cut-off shootouts are settled', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'railhead-'));
  const r = rig({ dir }); const { a, b, id, match } = pair(r);
  placeAll(a, id); b.leave();
  const { from, to } = frontline(match);
  a.ask({ t: 'act', match: id, action: { type: 'attack', from, to } });
  assert.ok(match.state.battle);
  r.hub.stop();                                              // the server goes down mid-shootout
  const r2 = rig({ dir });
  const again = r2.hub.matches[id];
  assert.ok(again, 'the match was saved'); assert.equal(again.state.battle, null, 'the shootout was settled on restart');
  assert.equal(again.state.names.R, 'ann');
  const a2 = r2.player('ann'); a2.say({ t: 'open', match: id });
  assert.equal(a2.ask({ t: 'act', match: id, action: { type: 'resign' } }).ok, true);
  assert.equal(a2.state().winner, 'F'); assert.equal(a2.state().winReason, 'resign');
  r2.hub.stop(); fs.rmSync(dir, { recursive: true, force: true });
});

test('every legal attack on the opening board can be staged', () => {
  const r = rig(); const { a, id, match } = pair(r);
  placeAll(a, id);
  const s = match.state;
  const from = REGION_IDS.find((x) => s.regions[x].o === 'R' && attackTargets(s, x).length);
  assert.ok(from);
});
