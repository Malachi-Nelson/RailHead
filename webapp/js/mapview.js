// The strategic map: an 1850s survey sheet drawn in SVG, with pan, pinch-zoom and tap.
// Railmen land carries the surveyor's section grid and a blue hand-tint; Frontiersmen land is
// unsurveyed and tinted madder. Garrisons are the numbered seals; the black ticked line is track.
import { GEO } from '../data/geo.js';
import { REGIONS, REGION_IDS } from '../shared/map.js';
import { railroad, isSafe } from '../shared/engine.js';

const NS = 'http://www.w3.org/2000/svg';
function svg(tag, attrs = {}, parent = null) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined) e.setAttribute(k, v);
  if (parent) parent.append(e);
  return e;
}

const PAD = 18;
const WORLD = { x: -PAD, y: -PAD, w: GEO.w + PAD * 2, h: GEO.h + PAD * 2 };
const THEATRE = { x: 12, y: 14, w: 644, h: 594 };   // the frontier, Pacific to the Mississippi
const SEAL = 9;                                      // garrison seal radius in map units, before scaling

const r1 = (n) => Math.round(n * 10) / 10;
function smoothPath(pts) {
  if (pts.length < 2) return '';
  if (pts.length === 2) return `M${r1(pts[0][0])},${r1(pts[0][1])}L${r1(pts[1][0])},${r1(pts[1][1])}`;
  let d = `M${r1(pts[0][0])},${r1(pts[0][1])}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)];
    d += `C${r1(p1[0] + (p2[0] - p0[0]) / 6)},${r1(p1[1] + (p2[1] - p0[1]) / 6)} ${r1(p2[0] - (p3[0] - p1[0]) / 6)},${r1(p2[1] - (p3[1] - p1[1]) / 6)} ${r1(p2[0])},${r1(p2[1])}`;
  }
  return d;
}
const centre = (id) => [GEO.regions[id].lx, GEO.regions[id].ly];
// States well behind the line are backdrop: they can never be fought over, so they are drawn quietly.
const isRear = (id) => isSafe(id) && !REGIONS[id].adj.some((a) => REGIONS[a].side === 'F');

// Shortest chain of territories from `from` to `to`, ignoring who holds them.
function chainBetween(from, to) {
  const prev = { [from]: null }; const q = [from];
  for (let i = 0; i < q.length && !(to in prev); i++) for (const n of REGIONS[q[i]].adj) if (!(n in prev)) { prev[n] = q[i]; q.push(n); }
  const path = [];
  for (let at = to; at; at = prev[at]) path.unshift(at);
  return path;
}

// whole: always frame the whole country (the title screen); otherwise a tall screen opens on the frontier.
export function createMapView(host, { onTap = () => {}, interactive = true, whole = false } = {}) {
  const root = svg('svg', { class: 'map', role: 'img', 'aria-label': 'Map of the United States, about 1855' });
  const defs = svg('defs', {}, root);
  const grid = svg('pattern', { id: 'survey-grid', width: 7, height: 7, patternUnits: 'userSpaceOnUse' }, defs);
  svg('path', { d: 'M7,0H0V7', class: 'grid-line' }, grid);
  for (const id of REGION_IDS) svg('path', { d: GEO.regions[id].d }, svg('clipPath', { id: 'clip-' + id }, defs));

  const layer = (cls) => svg('g', { class: cls }, root);
  const gUnder = layer('l-under');
  svg('path', { d: GEO.nation, class: 'coast-halo' }, gUnder);
  for (const l of GEO.labels) {
    const t = svg('text', { class: 'sea-name', x: l.p[0], y: l.p[1], transform: l.r ? `rotate(${l.r} ${l.p[0]} ${l.p[1]})` : null }, gUnder);
    t.textContent = l.t;
  }
  const gRegions = layer('l-regions');
  const gTerrain = layer('l-terrain');
  svg('path', { d: GEO.rivers, class: 'rivers' }, gTerrain);
  svg('path', { d: GEO.mountains, class: 'mountains' }, gTerrain);
  svg('path', { d: GEO.borders, class: 'borders' }, gTerrain);
  svg('path', { d: GEO.nation, class: 'coast' }, gTerrain);
  const gFx = layer('l-fx');
  const gRail = layer('l-rail');
  const surveyLine = svg('path', { class: 'survey-line' }, gRail);
  const trackBed = svg('path', { class: 'track-bed', pathLength: 1 }, gRail);
  const trackTies = svg('path', { class: 'track-ties' }, gRail);
  const gMarks = layer('l-marks');
  const gSeals = layer('l-seals');

  const regionEl = {}, sealEl = {};
  for (const id of REGION_IDS) {
    const g = svg('g', { class: 'rg', 'data-id': id }, gRegions);
    svg('path', { d: GEO.regions[id].d, class: 'rg-wash' }, g);
    svg('path', { d: GEO.regions[id].d, class: 'rg-grid', fill: 'url(#survey-grid)' }, g);
    svg('path', { d: GEO.regions[id].d, class: 'rg-band', 'clip-path': `url(#clip-${id})` }, g);
    regionEl[id] = g;

    const s = svg('g', { class: 'seal', 'data-id': id }, gSeals);
    const fort = !!REGIONS[id].fort;
    const shape = fort
      ? svg('path', { class: 'seal-shape', d: `M${-SEAL},${SEAL}V${-SEAL * 0.55}H${-SEAL * 0.55}V${-SEAL}H${-SEAL * 0.15}V${-SEAL * 0.55}H${SEAL * 0.15}V${-SEAL}H${SEAL * 0.55}V${-SEAL * 0.55}H${SEAL}V${SEAL}Z` }, s)
      : svg('circle', { class: 'seal-shape', r: SEAL }, s);
    const num = svg('text', { class: 'seal-num', y: fort ? 4.6 : 3.6 }, s);
    const name = svg('text', { class: 'seal-name', y: SEAL + 8.5 }, s);
    name.textContent = REGIONS[id].name;
    sealEl[id] = { g: s, shape, num, name, men: null, owner: null };
  }

  // Fort and port marks.
  const markEl = {};
  for (const id of REGION_IDS) {
    const g = GEO.regions[id];
    if (g.port) {
      const m = svg('g', { class: 'port', transform: `translate(${g.port[0]},${g.port[1]})` }, gMarks);
      svg('circle', { r: 2.2, class: 'port-dot' }, m);
      const west = REGIONS[id].coast === 'W';
      const t = svg('text', { class: 'port-name', x: west ? -5 : 5, y: 2.4, 'text-anchor': west ? 'end' : 'start' }, m);
      t.textContent = REGIONS[id].port;
      markEl[id] = m;
    }
  }
  const startMark = svg('g', { class: 'terminus terminus-start' }, gMarks);
  svg('rect', { x: -4.2, y: -4.2, width: 8.4, height: 8.4, class: 'terminus-shape' }, startMark);
  const endMark = svg('g', { class: 'terminus terminus-end' }, gMarks);
  svg('path', { class: 'terminus-shape', d: 'M0,-6.5L1.9,-2 6.6,-2 2.8,1 4.2,5.8 0,3 -4.2,5.8 -2.8,1 -6.6,-2 -1.9,-2Z' }, endMark);
  const headMark = svg('circle', { class: 'railhead', r: 3 }, gMarks);

  const selPath = svg('path', { class: 'sel' }, gFx);
  const tgtGroup = svg('g', { class: 'tgts' }, gFx);
  const arrow = svg('path', { class: 'arrow' }, gFx);

  host.append(root);

  // ---- View: what part of the sheet is on screen ------------------------------------------
  let view = { ...WORLD };
  let size = { w: 1, h: 1 };
  let mode = 'auto';          // 'auto' until the player pans or zooms
  let lastState = null, lastOpts = {};

  function fitBox(box) {
    const a = size.w / size.h;
    let w = box.w, hh = box.h;
    if (w / hh > a) hh = w / a; else w = hh * a;
    return { x: box.x + box.w / 2 - w / 2, y: box.y + box.h / 2 - hh / 2, w, h: hh };
  }
  const home = () => fitBox(!whole && size.w / size.h < 1.15 ? THEATRE : WORLD);
  function clampView() {
    const a = size.w / size.h;
    const maxW = Math.max(WORLD.w, WORLD.h * a), minW = 130;
    view.w = Math.min(maxW, Math.max(minW, view.w)); view.h = view.w / a;
    const cx = Math.min(WORLD.x + WORLD.w, Math.max(WORLD.x, view.x + view.w / 2));
    const cy = Math.min(WORLD.y + WORLD.h, Math.max(WORLD.y, view.y + view.h / 2));
    view.x = cx - view.w / 2; view.y = cy - view.h / 2;
  }
  function applyView() {
    clampView();
    root.setAttribute('viewBox', `${r1(view.x)} ${r1(view.y)} ${r1(view.w)} ${r1(view.h)}`);
    const ppu = size.w / view.w;                                   // screen pixels per map unit
    const k = Math.min(2.4, Math.max(0.42, 12.5 / (SEAL * ppu)));  // keep seals near 25 px across
    root.classList.toggle('zoomed', ppu * k >= 1.75 || ppu >= 1.5);
    root.style.setProperty('--k', k.toFixed(3));
    for (const id of REGION_IDS) {
      const g = GEO.regions[id];
      const kk = isRear(id) ? k * 0.72 : k;
      sealEl[id].g.setAttribute('transform', `translate(${g.lx},${g.ly}) scale(${kk.toFixed(3)})`);
    }
    const mk = Math.min(2.2, Math.max(0.5, 1 / ppu));
    for (const m of [startMark, endMark]) if (m.dataset.at) m.setAttribute('transform', `translate(${m.dataset.at}) scale(${(mk * 1.15).toFixed(3)})`);
  }
  function resize() {
    const r = host.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return;
    const first = size.w === 1;
    const cx = view.x + view.w / 2, cy = view.y + view.h / 2, keepW = view.w * (r.width / size.w);
    size = { w: r.width, h: r.height };
    if (mode === 'auto' || first) view = home();
    else { view.w = Math.min(keepW, view.w * 1.5); view.h = view.w / (size.w / size.h); view.x = cx - view.w / 2; view.y = cy - view.h / 2; }
    applyView();
  }
  const ro = new ResizeObserver(resize); ro.observe(host);

  const toWorld = (cx, cy) => {
    const r = root.getBoundingClientRect();
    return [view.x + ((cx - r.left) / r.width) * view.w, view.y + ((cy - r.top) / r.height) * view.h];
  };
  function zoomAt(factor, cx, cy) {
    const [wx, wy] = toWorld(cx, cy);
    const w = view.w / factor, a = size.w / size.h;
    const r = root.getBoundingClientRect();
    view = { w, h: w / a, x: wx - ((cx - r.left) / r.width) * w, y: wy - ((cy - r.top) / r.height) * (w / a) };
    mode = 'free'; applyView();
  }

  // ---- Gestures ---------------------------------------------------------------------------
  if (interactive) {
    const pts = new Map();
    let moved = false, downAt = 0, pinch = 0;
    root.addEventListener('pointerdown', (e) => {
      if (e.button > 0) return;
      root.setPointerCapture(e.pointerId);
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pts.size === 1) { moved = false; downAt = performance.now(); }
      if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch = Math.hypot(a.x - b.x, a.y - b.y); moved = true; }
    });
    root.addEventListener('pointermove', (e) => {
      const p = pts.get(e.pointerId);
      if (!p) return;
      const dx = e.clientX - p.x, dy = e.clientY - p.y;
      if (pts.size === 1) {
        if (!moved && Math.hypot(dx, dy) < 7) return;
        moved = true; mode = 'free';
        view.x -= (dx / size.w) * view.w; view.y -= (dy / size.h) * view.h;
        p.x = e.clientX; p.y = e.clientY;
        applyView();
      } else if (pts.size === 2) {
        p.x = e.clientX; p.y = e.clientY;
        const [a, b] = [...pts.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (pinch > 0 && d > 0) zoomAt(d / pinch, (a.x + b.x) / 2, (a.y + b.y) / 2);
        pinch = d;
      }
    });
    const up = (e) => {
      if (!pts.has(e.pointerId)) return;
      pts.delete(e.pointerId);
      if (pts.size === 0 && !moved && e.type === 'pointerup' && performance.now() - downAt < 600) {
        const hit = document.elementFromPoint(e.clientX, e.clientY);
        const g = hit && hit.closest && hit.closest('[data-id]');
        onTap(g && root.contains(g) ? g.getAttribute('data-id') : null);
      }
    };
    root.addEventListener('pointerup', up);
    root.addEventListener('pointercancel', up);
    root.addEventListener('wheel', (e) => { e.preventDefault(); zoomAt(Math.exp(-e.deltaY * 0.0016), e.clientX, e.clientY); }, { passive: false });
  }

  // ---- Drawing the game state -------------------------------------------------------------
  function render(state, opts = {}) {
    lastState = state; lastOpts = opts;
    const rr = railroad(state);
    for (const id of REGION_IDS) {
      const r = state.regions[id], s = sealEl[id], g = regionEl[id];
      const cls = `rg own-${r.o}${isSafe(id) ? ' safe' : ''}${isRear(id) ? ' rear' : ''}`;
      if (s.owner && s.owner !== r.o) { g.classList.remove('flip'); void g.getBBox(); g.setAttribute('class', cls + ' flip'); } else if (g.getAttribute('class').replace(' flip', '') !== cls) g.setAttribute('class', cls);
      if (s.men !== r.t || s.owner !== r.o) {
        s.num.textContent = r.t;
        if (s.men !== null) { s.g.classList.remove('bump'); void s.g.getBBox(); s.g.classList.add('bump'); }
        s.men = r.t; s.owner = r.o;
      }
      s.g.setAttribute('class', `seal own-${r.o}${isRear(id) ? ' rear' : ''}${REGIONS[id].fort ? ' fort' : ''}${s.g.classList.contains('bump') ? ' bump' : ''}${opts.mine === r.o ? ' mine' : ''}`);
    }
    // Termini.
    const sp = GEO.regions[state.start].port, ep = GEO.regions[state.end].port;
    startMark.dataset.at = `${sp[0]},${sp[1]}`; endMark.dataset.at = `${ep[0]},${ep[1]}`;
    for (const [id, m] of Object.entries(markEl)) m.classList.toggle('is-terminus', id === state.start || id === state.end);
    // Built track: from the eastern port through each territory of the chain.
    let pts = [];
    if (rr.path.length) {
      pts = [sp, ...rr.path.slice(1).map(centre)];
      if (rr.path.length === 1) pts.push(centre(state.start));
      if (rr.complete) pts[pts.length - 1] = ep;
    }
    const d = smoothPath(pts);
    const grew = d !== trackBed.getAttribute('d') && d.length > (trackBed.getAttribute('d') || '').length;
    trackBed.setAttribute('d', d); trackTies.setAttribute('d', d);
    if (grew && opts.animate !== false) { for (const p of [trackBed, trackTies]) { p.classList.remove('lay'); void p.getBBox(); p.classList.add('lay'); } }
    root.classList.toggle('line-done', rr.complete);
    // The surveyed route still to be built.
    const from = rr.railhead || state.start;
    const todo = rr.complete ? [] : chainBetween(from, state.end);
    const todoPts = todo.length > 1 ? [pts.length ? pts[pts.length - 1] : sp, ...todo.slice(1, -1).map(centre), ep] : [];
    surveyLine.setAttribute('d', smoothPath(todoPts));
    if (pts.length && !rr.complete) { const tip = pts[pts.length - 1]; headMark.setAttribute('cx', tip[0]); headMark.setAttribute('cy', tip[1]); headMark.style.display = ''; } else headMark.style.display = 'none';
    applyView();
  }

  // Highlight: one selected territory, any number of targets, optional arrow from -> to.
  function mark({ selected = null, targets = [], arrowTo = null, dimOthers = false } = {}) {
    selPath.setAttribute('d', selected ? GEO.regions[selected].d : '');
    while (tgtGroup.firstChild) tgtGroup.firstChild.remove();
    for (const id of targets) svg('path', { d: GEO.regions[id].d, class: 'tgt' + (id === arrowTo ? ' tgt-picked' : '') }, tgtGroup);
    const lit = new Set([selected, ...targets]);
    for (const id of REGION_IDS) {
      regionEl[id].classList.toggle('dim', dimOthers && !lit.has(id));
      sealEl[id].g.classList.toggle('dim', dimOthers && !lit.has(id));
    }
    if (selected && arrowTo) {
      const [ax, ay] = centre(selected), [bx, by] = centre(arrowTo);
      const dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy) || 1, ux = dx / len, uy = dy / len;
      const k = Number(root.style.getPropertyValue('--k')) || 1, gap = SEAL * k + 3;
      const sx = ax + ux * gap, sy = ay + uy * gap, ex = bx - ux * (gap + 2), ey = by - uy * (gap + 2), hs = 5.5;
      arrow.setAttribute('d', `M${r1(sx)},${r1(sy)}L${r1(ex)},${r1(ey)}M${r1(ex - ux * hs - uy * hs * 0.6)},${r1(ey - uy * hs + ux * hs * 0.6)}L${r1(ex)},${r1(ey)}L${r1(ex - ux * hs + uy * hs * 0.6)},${r1(ey - uy * hs - ux * hs * 0.6)}`);
    } else arrow.setAttribute('d', '');
  }

  // Bring some territories into view (used to follow the opponent's moves).
  function focus(ids, { force = false } = {}) {
    const list = ids.filter(Boolean);
    if (!list.length) return;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const id of list) { const b = GEO.regions[id].box; x0 = Math.min(x0, b[0]); y0 = Math.min(y0, b[1]); x1 = Math.max(x1, b[2]); y1 = Math.max(y1, b[3]); }
    const inView = x0 >= view.x && y0 >= view.y && x1 <= view.x + view.w && y1 <= view.y + view.h;
    if (inView && !force) return;
    const m = 60;
    const want = fitBox({ x: x0 - m, y: y0 - m, w: x1 - x0 + m * 2, h: y1 - y0 + m * 2 });
    if (want.w < view.w && !force) { view.x = want.x + want.w / 2 - view.w / 2; view.y = want.y + want.h / 2 - view.h / 2; } else view = want;
    mode = 'free'; applyView();
  }

  return {
    el: root,
    render,
    mark,
    focus,
    zoom(f) { const r = root.getBoundingClientRect(); zoomAt(f, r.left + r.width / 2, r.top + r.height / 2); },
    showAll() { view = fitBox(WORLD); mode = 'free'; applyView(); },
    showHome() { mode = 'auto'; view = home(); applyView(); },
    isWide: () => view.w >= WORLD.w * 0.93,
    refresh() { resize(); if (lastState) render(lastState, lastOpts); },
    destroy() { ro.disconnect(); root.remove(); },
  };
}
