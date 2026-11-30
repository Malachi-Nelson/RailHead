// Start-up and the title screen.
import { h, $, fill, show, sheet, toast, closeAllSheets } from './ui.js';
import { telegram } from './platform.js';
import { unlockAudio } from './audio.js';
import { createNet } from './net.js';
import { createMapView } from './mapview.js';
import { LocalMatch, OnlineMatch } from './match.js';
import { openGame } from './gamescreen.js';
import { openRules, openSettings, openNewPractice } from './sheets.js';
import { newGame, SIDE_NAME } from '../shared/engine.js';
import { plannedRoute } from '../shared/ai.js';

telegram.start();
window.addEventListener('pointerdown', unlockAudio, { once: true });
window.addEventListener('keydown', unlockAudio, { once: true });
// Keep the page itself from scrolling or zooming under the game.
document.addEventListener('gesturestart', (e) => e.preventDefault());

const net = createNet(window.RAILHEAD ? window.RAILHEAD.server : null);
let game = null;        // the open match screen, if any
let titleMap = null;

// ---- The shootout is loaded only when first needed (it brings the 3D library) --------------
let duelModule = null;
async function runDuel(spec) {
  try {
    duelModule ||= await import('./duel/duel.js');
    show('screen-duel');
    return await duelModule.runDuel($('#screen-duel'), spec);
  } catch (err) {
    console.error('shootout failed', err);
    toast('The shootout could not start on this device. Your men fought it out on their own.', 4200);
    return null;
  }
}

// ---- Title ---------------------------------------------------------------------------------
function drawTitleMap() {
  if (titleMap) return;
  titleMap = createMapView($('#title-map'), { interactive: false, whole: true });
  const demo = newGame({ seed: (Math.random() * 1e9) | 0 });
  titleMap.render(demo, { animate: false });
  // One orchestrated moment: the line is surveyed, then laid, coast to coast.
  setTimeout(() => {
    for (const id of plannedRoute(demo)) demo.regions[id].o = 'R';
    if (titleMap) titleMap.render(demo, {});
  }, 500);
}

function openTitle() {
  game = null;
  show('screen-title');
  telegram.back(null);
  drawTitleMap();
  renderMenu();
}

function renderMenu() {
  if (game) return;
  const saved = LocalMatch.saved();
  const online = net.status === 'ready';
  const items = [];
  const mine = net.matches.filter((m) => m.status !== 'over');
  for (const m of mine.slice(0, 4)) {
    const state = m.status === 'waiting' ? 'waiting for them to join' : m.yourTurn ? 'your move' : 'their move';
    items.push(h('button.menu-item.menu-match', { onclick: () => openOnline(m.id) },
      h('span.menu-main', `Against ${m.foe || 'a friend'}`),
      h('span.menu-sub', `${SIDE_NAME[m.me]}, turn ${m.turn}, ${state}`)));
  }
  if (saved) items.push(h('button.menu-item', { onclick: () => startPractice({ saved }) },
    h('span.menu-main', 'Continue practice'), h('span.menu-sub', `${SIDE_NAME[saved.me]}, turn ${saved.state.turn}`)));
  items.push(h('button.menu-item' + (online ? '.menu-primary' : ''), { disabled: !online, onclick: findMatch },
    h('span.menu-main', 'Find a match'), h('span.menu-sub', 'Play a stranger, turn by turn')));
  items.push(h('button.menu-item', { disabled: !online, onclick: challenge },
    h('span.menu-main', 'Challenge a friend'), h('span.menu-sub', 'Send an invitation link')));
  items.push(h('button.menu-item' + (online ? '' : '.menu-primary'), { onclick: () => startPractice({}) },
    h('span.menu-main', saved ? 'New practice game' : 'Practice against the computer'), h('span.menu-sub', 'No connection needed')));
  fill($('#menu'), items,
    h('div.menu-foot',
      h('button.link', { onclick: openRules }, 'How to play'),
      h('button.link', { onclick: openSettings }, 'Settings')));

  const note = {
    off: 'Online play needs the game server. Practice works without it.',
    connecting: 'Reaching the game server…',
    down: 'The game server is not answering. Practice still works.',
    denied: net.reason || 'Open the game inside Telegram to play online.',
    ready: net.user ? `Signed in as ${net.user.name}.` : '',
  }[net.status];
  $('#menu-note').textContent = note || '';
}

// ---- Practice ------------------------------------------------------------------------------
async function startPractice({ saved = null }) {
  let match;
  if (saved) match = new LocalMatch({ saved });
  else {
    const pick = await openNewPractice();
    if (!pick) return;
    match = new LocalMatch({ side: pick.side, difficulty: pick.difficulty });
  }
  enter(match);
}

function enter(match) {
  closeAllSheets();
  if (titleMap) { titleMap.destroy(); titleMap = null; }
  game = openGame(match, { onExit: openTitle, runDuel });
  window.__railhead = { match, net };   // for troubleshooting from the browser console
}

// ---- Online --------------------------------------------------------------------------------
function openOnline(id) {
  const match = new OnlineMatch(net, id);
  match.share = () => shareInvite(match.info && match.info.code);
  enter(match);
}

function pickSide(title, text) {
  return sheet((close) => [
    h('h2.sheet-title', title),
    text && h('p.sheet-text', text),
    h('div.list',
      h('button.list-item', { onclick: () => close('any') }, 'Either side'),
      h('button.list-item', { onclick: () => close('R') }, 'Railmen: build the line'),
      h('button.list-item', { onclick: () => close('F') }, 'Frontiersmen: stop it')),
    h('div.row', h('button.btn.btn-plain', { onclick: () => close() }, 'Cancel')),
  ]).closed;
}

async function findMatch() {
  const side = await pickSide('Find a match', 'Which side do you want?');
  if (!side) return;
  telegram.askToNotify();
  net.send({ t: 'queue', side });
  const t0 = Date.now();
  let tick = 0;
  const s = sheet((close) => {
    const clock = h('p.sheet-text', 'Looking for an opponent…');
    tick = setInterval(() => {
      const sec = Math.floor((Date.now() - t0) / 1000);
      clock.textContent = `Looking for an opponent… ${sec}s. If nobody is waiting, a hired gun takes the other side.`;
    }, 1000);
    return [h('h2.sheet-title', 'Find a match'), clock, h('div.row', h('button.btn.btn-plain', { onclick: () => close('cancel') }, 'Stop looking'))];
  }, { dismissable: false });
  const off = net.on('matched', (m) => { s.close('matched'); openOnline(m.match); });
  const why = await s.closed;
  clearInterval(tick); off();
  if (why !== 'matched') net.send({ t: 'unqueue' });
}

function inviteLink(code) {
  // With a Main Mini App set in BotFather the link opens the game directly; otherwise it goes
  // through the bot, which answers with a button.
  if (net.bot) return `https://t.me/${net.bot}?${net.invite === 'startapp' ? 'startapp' : 'start'}=j_${code}`;
  const u = new URL(location.href); u.search = `?startapp=j_${code}`; u.hash = '';
  return u.toString();
}

function shareInvite(code) {
  if (!code) return;
  const link = inviteLink(code);
  const text = 'RailHead: I am calling you out. Railmen against Frontiersmen, settled with six-guns.';
  if (telegram.share(link, text)) return;
  sheet((close) => [
    h('h2.sheet-title', 'Invitation link'),
    h('p.sheet-text', 'Send this to your opponent. The match starts when they open it.'),
    h('input.copy', { readOnly: true, value: link, onfocus: (e) => e.target.select() }),
    h('div.row',
      h('button.btn.btn-plain', { onclick: () => close() }, 'Close'),
      h('button.btn', { onclick: async () => { try { await navigator.clipboard.writeText(link); toast('Link copied.'); } catch { toast('Select the link and copy it.'); } } }, 'Copy link')),
  ]);
}

async function challenge() {
  const side = await pickSide('Challenge a friend', 'Which side will you take?');
  if (!side) return;
  telegram.askToNotify();
  const res = await net.request({ t: 'create', side });
  if (!res.ok) return toast(res.error || 'Could not create the match.');
  openOnline(res.match);
  shareInvite(res.code);
}

async function joinByCode(code) {
  const res = await net.request({ t: 'join', code });
  if (!res.ok) return toast(res.error || 'That invitation is no longer open.');
  openOnline(res.match);
}

net.on('error', (m) => toast(m.msg || 'The server refused that.'));
net.on('status', renderMenu);
net.on('matches', renderMenu);
let joined = false;
net.on('welcome', () => {
  const p = telegram.startParam;
  if (!joined && p && p.startsWith('j_')) { joined = true; joinByCode(p.slice(2)); }
});

window.addEventListener('error', (e) => console.error('error:', e.message));
openTitle();
