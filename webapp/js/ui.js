// Tiny DOM helpers: element builder, bottom sheets, toasts.

// h('button.btn', { onclick }, 'Label') -> element. Children may be strings, nodes, arrays or null.
export function h(spec, attrs, ...kids) {
  if (attrs && (typeof attrs !== 'object' || attrs instanceof Node || Array.isArray(attrs))) { kids.unshift(attrs); attrs = null; }
  const [tag, ...classes] = spec.split('.');
  const el = document.createElement(tag || 'div');
  if (classes.length) el.className = classes.join(' ');
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'html') el.innerHTML = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k in el && k !== 'list') { try { el[k] = v; } catch { el.setAttribute(k, v); } }
    else el.setAttribute(k, v === true ? '' : v);
  }
  const add = (kid) => {
    if (kid === null || kid === undefined || kid === false) return;
    if (Array.isArray(kid)) kid.forEach(add);
    else el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  };
  kids.forEach(add);
  return el;
}

export const $ = (sel, root = document) => root.querySelector(sel);
export const clear = (el) => { while (el.firstChild) el.removeChild(el.firstChild); return el; };
export const fill = (el, ...kids) => { clear(el); el.append(...kids.flat().filter((k) => k !== null && k !== undefined && k !== false)); return el; };
export const wait = (ms) => new Promise((r) => setTimeout(r, ms));
export const money = (n) => '$' + Math.round(n).toLocaleString('en-US');
export const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;

// ---- Screens --------------------------------------------------------------------------------
export function show(screenId) {
  for (const s of document.querySelectorAll('.screen')) s.hidden = s.id !== screenId;
}

// ---- Toasts ---------------------------------------------------------------------------------
export function toast(text, ms = 2600) {
  const host = $('#toasts');
  const t = h('div.toast', text);
  host.append(t);
  while (host.children.length > 3) host.firstChild.remove();
  setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 300); }, ms);
}

// ---- Bottom sheets --------------------------------------------------------------------------
// sheet(buildFn, { dismissable }) -> { close(value), closed: Promise<value> }
// buildFn receives `close` and returns the sheet's content.
export function sheet(build, { dismissable = true, wide = false } = {}) {
  let done;
  const closed = new Promise((r) => { done = r; });
  const close = (value) => {
    if (!scrim.isConnected) return;
    scrim.classList.add('out');
    setTimeout(() => scrim.remove(), 180);
    done(value);
  };
  const body = h('div.sheet' + (wide ? '.sheet-wide' : ''), { role: 'dialog', 'aria-modal': 'true' });
  const scrim = h('div.scrim', { onclick: (e) => { if (e.target === scrim && dismissable) close(undefined); } }, body);
  body.append(...[build(close)].flat().filter(Boolean));
  $('#sheets').append(scrim);
  return { close, closed, el: body };
}

export function closeAllSheets() { for (const s of document.querySelectorAll('#sheets .scrim')) s.remove(); }

// A yes/no question. Resolves true/false.
export function ask(title, text, yes, no = 'Cancel') {
  return sheet((close) => [
    h('h2.sheet-title', title),
    text && h('p.sheet-text', text),
    h('div.row', h('button.btn.btn-plain', { onclick: () => close(false) }, no), h('button.btn', { onclick: () => close(true) }, yes)),
  ]).closed.then((v) => v === true);
}
