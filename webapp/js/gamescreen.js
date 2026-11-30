// The match screen: ledger bar on top, the survey map, and the orders panel underneath.
import { h, $, fill, toast, sheet, ask, money, plural, show, closeAllSheets } from './ui.js';
import { createMapView } from './mapview.js';
import { cylinderSvg } from './cylinder.js';
import { telegram, settings } from './platform.js';
import { sfx } from './audio.js';
import { openMenuSheet } from './sheets.js';
import { REGIONS } from '../shared/map.js';
import { CONFIG } from '../shared/config.js';
import { railroad, attackTargets, attackSizes, reach, room, income, isSafe, SIDE_NAME, other } from '../shared/engine.js';

const nameOf = (id) => REGIONS[id].name;
const men = (n) => plural(n, 'man', 'men');

export function openGame(match, { onExit, runDuel }) {
  show('screen-game');
  telegram.guardClose(true);
  const ledger = $('#ledger'), orders = $('#orders'), banner = $('#banner'), tools = $('#map-tools');
  const ui = { sel: null, target: null, moveTo: null, moveN: 1, peek: null, result: null, busy: false, ticker: '', over: false, offerOpen: false };
  let closed = false, bannerTimer = 0, clockTimer = 0;

  const map = createMapView($('#map'), { onTap });
  fill(tools,
    h('button.tool', { title: 'Zoom in', 'aria-label': 'Zoom in', onclick: () => map.zoom(1.5) }, '+'),
    h('button.tool', { title: 'Zoom out', 'aria-label': 'Zoom out', onclick: () => map.zoom(1 / 1.5) }, '−'),
    h('button.tool.tool-wide', { title: 'Whole map', onclick: () => (map.isWide() ? map.showHome() : map.showAll()) }, 'Map'),
  );

  // ---- Hooks the match calls --------------------------------------------------------------
  const openMenu = () => openMenuSheet({ match, onResign: resign, onLeave: exit });
  match.hooks.duel = async (spec) => {
    closeAllSheets();
    telegram.haptic('heavy');
    telegram.back(null);                       // no menu in the middle of a shootout
    const result = await runDuel(spec);
    if (!closed) { show('screen-game'); map.refresh(); telegram.back(openMenu); }
    return result;
  };
  match.hooks.offer = ({ spec, ms }) => {
    ui.offerOpen = true;
    map.focus([spec.place.id]);
    sfx('alarm'); telegram.haptic('warn');
    let timer = 0;
    const s = sheet((close) => {
      const bar = ms ? h('div.countdown', h('div.countdown-fill', { style: { animationDuration: ms + 'ms' } })) : null;
      if (ms) timer = setTimeout(() => close(false), ms);
      return [
        h('h2.sheet-title', `${spec.names.foe} is coming for ${spec.place.name}`),
        h('div.faceoff',
          h('div.faceoff-side', cylinderSvg({ loaded: spec.atk, size: 76 }), h('div.faceoff-n', `Their ${spec.atk}`)),
          h('div.faceoff-vs', 'against'),
          h('div.faceoff-side', cylinderSvg({ loaded: spec.def, size: 76 }), h('div.faceoff-n', `Your ${spec.def}`), spec.shield && h('div.faceoff-note', 'The wall stops the first hit'))),
        h('p.sheet-text', 'Stand in the street yourself, or let your men fight it out without you.'),
        bar,
        h('div.row', h('button.btn.btn-plain', { onclick: () => close(false) }, 'Let them handle it'), h('button.btn', { onclick: () => close(true) }, 'Defend it myself')),
      ];
    }, { dismissable: false });
    return s.closed.then((v) => { clearTimeout(timer); ui.offerOpen = false; return v === true; });
  };

  // ---- State changes ----------------------------------------------------------------------
  const off = match.on('state', (state, events) => {
    if (closed) return;
    for (const e of events) onEvent(e, state);
    // Selections that no longer make sense are dropped.
    const stage = `${state.turn}${state.active}${state.phase}`;
    if (stage !== ui.stage) { ui.stage = stage; ui.sel = ui.target = ui.moveTo = ui.peek = null; }
    if (!match.myTurn) { ui.sel = ui.target = ui.moveTo = null; }
    if (ui.sel && state.regions[ui.sel].o !== match.me) ui.sel = ui.target = ui.moveTo = null;
    if (ui.target && state.regions[ui.target].o === match.me) ui.target = null;
    refresh();
    if (state.winner && !ui.over) { ui.over = true; setTimeout(showEnd, 900); }
  });

  function onEvent(e, state) {
    const mine = e.side === match.me;
    const who = e.side ? (mine ? 'You' : match.names[e.side]) : '';
    let text = null;
    switch (e.k) {
      case 'turn':
        ui.result = null;
        // On your own turn the last line stays on what the other side just did.
        if (mine) { flash('Your turn'); sfx('turn'); telegram.haptic('light'); } else text = `${who} is moving.`;
        break;
      case 'place':
        if (!mine) { text = `${who} sent ${men(e.n)} to ${nameOf(e.region)}.`; map.focus([e.region]); } else sfx('place');
        break;
      case 'attack':
        if (!mine) { text = `${who} is attacking ${nameOf(e.to)} from ${nameOf(e.from)}.`; map.focus([e.from, e.to]); }
        break;
      case 'battle': {
        const iAttacked = mine;
        const lostMe = iAttacked ? e.atkLost : e.defLost, lostThem = iAttacked ? e.defLost : e.atkLost;
        const tally = `You lost ${lostMe}, they lost ${lostThem}.`;
        if (iAttacked) text = e.took ? `${nameOf(e.to)} is yours. ${tally}` : `${nameOf(e.to)} holds. ${tally}`;
        else text = e.took ? `${nameOf(e.to)} has fallen. ${tally}` : `You held ${nameOf(e.to)}. ${tally}`;
        ui.result = { text, good: iAttacked ? e.took : !e.took, from: e.from, to: e.to, mine: iAttacked, took: e.took };
        sfx(ui.result.good ? 'win' : 'loss'); telegram.haptic(ui.result.good ? 'ok' : 'error');
        if (!iAttacked) toast(text, 3600);
        break;
      }
      case 'move':
        if (!mine) text = `${who} moved ${men(e.n)} to ${nameOf(e.to)}.`;
        break;
      case 'lineDone':
        text = `The line is complete. It must stand ${state.rules.holdTurns} turns.`;
        flash(match.me === 'R' ? 'The line is complete. Hold it.' : 'The line is complete. Cut it.', 3200); sfx('whistle');
        break;
      case 'lineCut':
        text = 'The line is cut.'; flash('The line is cut', 2600); sfx('cut');
        break;
      case 'lineHeld':
        text = `The line has stood ${e.held} of ${e.need} turns.`;
        break;
      default: break;
    }
    if (text) ui.ticker = text;
  }

  function flash(text, ms = 1500) {
    clearTimeout(bannerTimer);
    banner.textContent = text; banner.hidden = false;
    banner.classList.remove('in'); void banner.offsetWidth; banner.classList.add('in');
    bannerTimer = setTimeout(() => { banner.hidden = true; }, ms);
  }

  // ---- Map taps ---------------------------------------------------------------------------
  function onTap(id) {
    const s = match.state;
    if (!s || closed) return;
    ui.peek = null;
    if (!id) { ui.sel = ui.target = ui.moveTo = null; return refresh(); }
    const mine = s.regions[id].o === match.me;
    if (!match.myTurn || s.battle || ui.busy || s.winner) { ui.peek = id; return refresh(); }
    telegram.haptic('light');
    if (s.phase === 'reinforce') {
      if (mine) ui.sel = id; else ui.peek = id;
    } else if (s.phase === 'attack') {
      if (mine) { ui.sel = ui.sel === id ? null : id; ui.target = null; ui.result = null; }
      else if (ui.sel && attackTargets(s, ui.sel).includes(id)) { ui.target = id; ui.result = null; }
      else if (ui.sel && REGIONS[ui.sel].adj.includes(id) && s.regions[ui.sel].t < 2) toast('One man must stay behind, so you need two to attack.');
      else if (ui.sel && isSafe(id)) toast('The States are beyond the reach of the Frontiersmen.');
      else ui.peek = id;
    } else if (s.phase === 'move') {
      if (s.movesLeft < 1) ui.peek = id;
      else if (!mine) ui.peek = id;
      else if (!ui.sel || ui.sel === id) { ui.sel = ui.sel === id ? null : id; ui.moveTo = null; }
      else if (reach(s, ui.sel).has(id)) {
        ui.moveTo = id;
        ui.moveN = Math.max(1, Math.min(s.regions[ui.sel].t - 1, room(s, id)));
      } else { ui.sel = id; ui.moveTo = null; }
    }
    refresh();
  }

  async function send(action, { keep = false } = {}) {
    if (ui.busy) return;
    ui.busy = true; refresh();
    const res = await match.act(action);
    ui.busy = false;
    if (closed) return;
    if (!res.ok) { toast(res.error || 'That did not go through.'); telegram.haptic('error'); }
    if (!keep) { ui.target = null; ui.moveTo = null; }
    refresh();
  }

  // ---- Rendering --------------------------------------------------------------------------
  function refresh() {
    const s = match.state;
    if (!s || closed) return;
    renderLedger(s);
    map.render(s, { mine: match.me });
    let targets = [], dim = false;
    if (match.myTurn && !s.battle) {
      if (s.phase === 'attack' && ui.sel) { targets = attackTargets(s, ui.sel); dim = true; }
      if (s.phase === 'move' && ui.sel && s.movesLeft > 0) { targets = [...reach(s, ui.sel)].filter((id) => id !== ui.sel && room(s, id) > 0); dim = true; }
    }
    map.mark({ selected: ui.sel || ui.peek, targets, arrowTo: ui.target || ui.moveTo, dimOthers: dim });
    renderOrders(s);
  }

  function renderLedger(s) {
    const rr = railroad(s);
    const left = s.winReason === 'funding' ? 0 : (s.rules.turnLimit - s.turn + 1) * CONFIG.fundingPerTurn;
    const startCity = REGIONS[s.start].port, endCity = REGIONS[s.end].port;
    let line;
    if (!rr.path.length) line = `The terminus at ${startCity} is lost. No track can be laid.`;
    else if (rr.complete) line = `The line from ${startCity} to ${endCity} is complete. It has stood ${s.line.held} of ${s.rules.holdTurns} turns.`;
    else line = `Track from ${startCity} reaches ${nameOf(rr.railhead)}. ${rr.gap} more ${rr.gap === 1 ? 'territory' : 'territories'} to ${endCity}.`;
    fill(ledger,
      h('div.ledger-row',
        h('div.ledger-turn', `Turn ${s.turn} of ${s.rules.turnLimit}`),
        h('div.ledger-fund', { title: 'The Railmen lose when this runs out' }, `${money(left)} of funding left`),
        h('button.ledger-menu', { 'aria-label': 'Menu', onclick: openMenu }, h('span'), h('span'), h('span'))),
      h('div.meter', { role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': s.rules.turnLimit, 'aria-valuenow': s.turn },
        h('div.meter-fill', { style: { width: `${Math.max(0, 100 - ((s.turn - 1) / s.rules.turnLimit) * 100)}%` } })),
      h('div.ledger-line' + (rr.complete ? '.done' : ''), line),
    );
  }

  const stepper = (s) => h('ol.steps',
    ...[['reinforce', 'Place'], ['attack', 'Fight'], ['move', 'Move']].map(([p, label]) => h('li' + (s.phase === p ? '.on' : ''), label)));

  function regionCard(s, id) {
    const r = s.regions[id], def = REGIONS[id];
    const notes = [];
    if (def.fort) notes.push(`${def.fort}: the wall stops the first hit of each turn`);
    if (id === s.start) notes.push(`Eastern terminus at ${def.port}`);
    if (id === s.end) notes.push(`Pacific terminus at ${def.port}`);
    if (isSafe(id)) notes.push('One of the States: cannot be attacked');
    return h('div.card',
      cylinderSvg({ loaded: Math.min(6, r.t), size: 46 }),
      h('div.card-main',
        h('div.card-name', def.name),
        h('div.card-sub', `${SIDE_NAME[r.o]}, ${men(r.t)}${r.t > 6 ? ` (${r.t - 6} in reserve)` : ''}`),
        notes.map((n) => h('div.card-note', n))));
  }

  function renderOrders(s) {
    const head = [], body = [], actions = [];
    const title = (t, hint) => head.push(h('div.orders-title', t), hint && h('div.orders-hint', hint));
    const foeName = match.names[match.foe];

    if (s.winner) {
      title(s.winner === match.me ? 'Victory' : 'Defeat', endText(s));
      actions.push(h('button.btn', { onclick: exit }, 'Back to the title'));
    } else if (match.info && match.info.status === 'waiting') {
      title('Waiting for your opponent', 'Send them the invitation. The match starts when they join.');
      actions.push(h('button.btn', { onclick: () => match.share && match.share() }, 'Send invitation'));
    } else if (!match.myTurn) {
      const them = match.info && match.info.players ? match.info.players[match.foe] : null;
      const away = them && !them.bot && !them.online;
      title(away ? `Waiting for ${foeName}` : `${foeName} is moving`,
        s.battle ? 'A shootout is under way.' : away ? 'They are away. Telegram will tell them it is their move.' : 'You will be called if your men are attacked.');
      if (ui.peek) body.push(regionCard(s, ui.peek));
    } else if (s.battle) {
      title('Calling them out', 'Waiting to see who answers.');
    } else if (s.phase === 'reinforce') {
      title(`Place ${men(s.toPlace)}`, ui.sel ? null : 'Tap one of your territories.');
      if (ui.sel) {
        const space = room(s, ui.sel), most = Math.min(space, s.toPlace);
        body.push(regionCard(s, ui.sel));
        if (space < 1) body.push(h('div.orders-hint', `Full. A territory holds ${CONFIG.maxGarrison} men.`));
        else actions.push(
          h('button.btn.btn-plain', { disabled: ui.busy, onclick: () => send({ type: 'place', region: ui.sel, n: 1 }, { keep: true }) }, 'Place 1'),
          most > 1 && h('button.btn', { disabled: ui.busy, onclick: () => send({ type: 'place', region: ui.sel, n: most }, { keep: true }) }, `Place ${most}`));
      } else if (ui.peek) body.push(regionCard(s, ui.peek));
    } else if (s.phase === 'attack') {
      if (ui.sel && ui.target) {
        const size = attackSizes(s, ui.sel, ui.target);
        title(`${nameOf(ui.sel)} against ${nameOf(ui.target)}`);
        if (ui.result && ui.result.mine && ui.result.from === ui.sel && ui.result.to === ui.target) body.push(h('div.result' + (ui.result.good ? '.good' : '.bad'), ui.result.text));
        body.push(h('div.faceoff',
          h('div.faceoff-side', cylinderSvg({ loaded: size.atk, size: 70 }), h('div.faceoff-n', `Your ${size.atk}`),
            h('div.faceoff-note', `${men(s.regions[ui.sel].t - size.atk)} ${s.regions[ui.sel].t - size.atk === 1 ? 'stays' : 'stay'} behind`)),
          h('div.faceoff-vs', 'against'),
          h('div.faceoff-side', cylinderSvg({ loaded: size.def, size: 70 }), h('div.faceoff-n', `Their ${size.def}`),
            h('div.faceoff-note', size.shield ? 'The wall stops your first hit' : s.regions[ui.target].t > size.def ? `${s.regions[ui.target].t - size.def} more in reserve` : 'Clear them and it is yours'))));
        actions.push(
          h('button.btn.btn-plain', { disabled: ui.busy, onclick: () => { ui.target = null; refresh(); } }, 'Back'),
          h('button.btn.btn-draw', { disabled: ui.busy, onclick: () => send({ type: 'attack', from: ui.sel, to: ui.target }, { keep: true }) }, 'Draw'));
      } else {
        if (ui.result) body.push(h('div.result' + (ui.result.good ? '.good' : '.bad'), ui.result.text));
        if (ui.sel) {
          const t = attackTargets(s, ui.sel);
          title(`From ${nameOf(ui.sel)}`, s.regions[ui.sel].t < 2 ? 'One man must stay behind. Pick a territory with at least two.' : t.length ? 'Tap an enemy territory next to it.' : 'No enemy next to it.');
          body.push(regionCard(s, ui.sel));
        } else {
          title('Fight', 'Tap one of your territories, then the enemy next to it.');
          if (ui.peek) body.push(regionCard(s, ui.peek));
        }
        actions.push(
          h('button.btn.btn-plain', { disabled: ui.busy, onclick: () => send({ type: 'endAttack' }) }, 'Move men'),
          h('button.btn', { disabled: ui.busy, onclick: endTurn }, 'End turn'));
      }
    } else if (s.phase === 'move') {
      if (s.movesLeft < 1) {
        title('Men moved', 'End your turn when ready.');
        if (ui.peek) body.push(regionCard(s, ui.peek));
      } else if (ui.sel && ui.moveTo) {
        const most = Math.min(s.regions[ui.sel].t - 1, room(s, ui.moveTo));
        ui.moveN = Math.max(1, Math.min(ui.moveN, most));
        title(`${nameOf(ui.sel)} to ${nameOf(ui.moveTo)}`);
        body.push(h('div.count',
          h('button.count-btn', { 'aria-label': 'Fewer', disabled: ui.moveN <= 1, onclick: () => { ui.moveN--; refresh(); } }, '−'),
          h('div.count-n', men(ui.moveN)),
          h('button.count-btn', { 'aria-label': 'More', disabled: ui.moveN >= most, onclick: () => { ui.moveN++; refresh(); } }, '+')));
        actions.push(
          h('button.btn.btn-plain', { onclick: () => { ui.moveTo = null; refresh(); } }, 'Back'),
          h('button.btn', { disabled: ui.busy || most < 1, onclick: () => send({ type: 'move', from: ui.sel, to: ui.moveTo, n: ui.moveN }) }, `Move ${ui.moveN}`));
      } else if (ui.sel) {
        title(`From ${nameOf(ui.sel)}`, s.regions[ui.sel].t < 2 ? 'One man must stay behind.' : 'Tap where they should go.');
        body.push(regionCard(s, ui.sel));
      } else {
        title('Move men', 'One move a turn, through your own land. Tap where from.');
        if (ui.peek) body.push(regionCard(s, ui.peek));
      }
      if (!(ui.sel && ui.moveTo)) actions.push(h('button.btn', { disabled: ui.busy, onclick: endTurn }, 'End turn'));
    }

    const mineNow = match.myTurn && !s.winner;
    fill(orders,
      h('div.orders-top', mineNow ? stepper(s) : h('div.steps-off'), clockEl()),
      h('div.orders-head', head),
      body.length ? h('div.orders-body', body) : null,
      actions.length ? h('div.row', actions) : null,
      ui.ticker && !s.winner ? h('button.ticker', { onclick: openLog, title: 'Open the dispatch log' }, ui.ticker) : null,
    );
    // Toasts sit just above this panel, whatever its height.
    document.documentElement.style.setProperty('--orders-h', orders.offsetHeight + 'px');
  }

  function clockEl() {
    const d = match.deadline;
    if (!d || match.state.winner) return null;
    const ms = d - Date.now();
    clearTimeout(clockTimer);
    if (ms < 6 * 60 * 1000) clockTimer = setTimeout(() => { if (!closed) renderOrders(match.state); }, 1000);
    if (ms <= 0) return h('div.clock', 'Time is up');
    const m = Math.floor(ms / 60000), sec = Math.floor((ms % 60000) / 1000);
    const txt = ms < 60 * 60 * 1000 ? `${m}:${String(sec).padStart(2, '0')}` : `${Math.round(ms / 3600000)} h`;
    return h('div.clock' + (ms < 30000 ? '.low' : ''), `${match.myTurn ? 'Your' : 'Their'} clock ${txt}`);
  }

  async function endTurn() {
    const s = match.state;
    if (s.phase === 'attack' && s.attacks === 0 && settings.hints) {
      const targets = Object.keys(s.regions).some((id) => s.regions[id].o === match.me && attackTargets(s, id).length);
      if (targets && !(await ask('End the turn without a fight?', 'You have not attacked this turn.', 'End turn', 'Keep playing'))) return;
    }
    send({ type: 'endTurn' });
  }

  function endText(s) {
    const iWon = s.winner === match.me;
    switch (s.winReason) {
      case 'line': return iWon ? 'The line stood. The golden spike is driven.' : 'The line stood three turns. The railroad is through.';
      case 'funding': return iWon ? 'The money ran out. The frontier stays open.' : 'The funding is gone and the line was never finished.';
      case 'elimination': return iWon ? 'Nothing stands in your way.' : 'Your last territory has fallen.';
      case 'resign': return iWon ? `${match.names[match.foe]} gave up the fight.` : 'You gave up the fight.';
      case 'forfeit': return iWon ? `${match.names[match.foe]} stopped answering and forfeited.` : 'You missed too many turns and forfeited.';
      default: return '';
    }
  }

  function showEnd() {
    if (closed) return;
    const s = match.state, iWon = s.winner === match.me, st = s.stats[match.me];
    sfx(iWon ? 'whistle' : 'loss');
    sheet((close) => [
      h('h2.sheet-title.end-title', iWon ? `${SIDE_NAME[match.me]} win` : `${SIDE_NAME[other(match.me)]} win`),
      h('p.sheet-text', endText(s)),
      h('dl.tally',
        h('dt', 'Turns played'), h('dd', String(s.turn)),
        h('dt', 'Territories taken'), h('dd', String(st.won)),
        h('dt', 'Territories lost'), h('dd', String(st.lost)),
        h('dt', 'Men shot'), h('dd', String(st.killed)),
        h('dt', 'Men lost'), h('dd', String(st.fell))),
      h('div.row', h('button.btn.btn-plain', { onclick: () => close() }, 'Look at the map'), h('button.btn', { onclick: () => { close(); exit(); } }, 'Back to the title')),
    ]);
  }

  function openLog() {
    const s = match.state;
    const lines = [];
    for (const e of s.log.slice().reverse()) {
      const mine = e.side === match.me, who = e.side ? (mine ? 'You' : match.names[e.side]) : '';
      let t = null;
      if (e.k === 'turn') t = `${who === 'You' ? 'Your' : who + "'s"} turn began.`;
      if (e.k === 'place') t = `${who} placed ${men(e.n)} in ${nameOf(e.region)}.`;
      if (e.k === 'battle') t = `${who} attacked ${nameOf(e.to)} from ${nameOf(e.from)}: ${e.took ? 'taken' : 'held'}. Attackers lost ${e.atkLost}, defenders ${e.defLost}.`;
      if (e.k === 'move') t = `${who} moved ${men(e.n)} from ${nameOf(e.from)} to ${nameOf(e.to)}.`;
      if (e.k === 'lineDone') t = 'The line was completed.';
      if (e.k === 'lineCut') t = 'The line was cut.';
      if (e.k === 'lineHeld') t = `The line stood ${e.held} of ${e.need} turns.`;
      if (t) lines.push(h('li', h('span.log-turn', `Turn ${e.t}`), t));
    }
    const inc = income(s, match.me);
    sheet((close) => [
      h('h2.sheet-title', 'Dispatches'),
      h('p.sheet-text', `You receive ${men(inc.total)} a turn: ${inc.base} standing, ${inc.land} for land held, ${inc.forts} for forts.`),
      h('ol.log', lines),
      h('div.row', h('button.btn', { onclick: () => close() }, 'Close')),
    ]);
  }

  async function resign() {
    if (await ask('Give up this match?', 'The other side wins at once.', 'Give up', 'Keep playing')) match.resign();
  }

  function exit() {
    if (closed) return;
    closed = true;
    clearTimeout(bannerTimer); clearTimeout(clockTimer);
    off(); offNet(); match.leave(); map.destroy();
    closeAllSheets();
    banner.hidden = true;
    document.documentElement.style.removeProperty('--orders-h');
    telegram.guardClose(false);
    onExit();
  }

  telegram.back(openMenu);
  // Online: say so when the line to the server drops and when it comes back.
  let wasDown = false;
  const offNet = match.online ? match.net.on('status', (st) => {
    if (closed) return;
    if (st !== 'ready' && !wasDown) { wasDown = true; toast('Connection lost. Trying again…', 3500); }
    if (st === 'ready' && wasDown) { wasDown = false; toast('Back in touch.'); }
  }) : () => {};
  match.start();
  return { exit };
}
