// The game's signature mark: a six-gun's cylinder seen from behind. Men are bullets, so every
// count of men about to fight is drawn as chambers: brass = a round ready, struck = fired, dark = empty.
export function cylinderSvg({ loaded = 0, spent = 0, size = 72, label = '' } = {}) {
  const chambers = [];
  for (let i = 0; i < 6; i++) {
    const a = (-90 + i * 60) * Math.PI / 180;
    const x = 50 + Math.cos(a) * 27.5, y = 50 + Math.sin(a) * 27.5;
    const kind = i < spent ? 'spent' : i < spent + loaded ? 'live' : 'empty';
    const fx = 50 + Math.cos(a + Math.PI / 6) * 47, fy = 50 + Math.sin(a + Math.PI / 6) * 47;
    chambers.push(
      `<circle cx="${fx.toFixed(1)}" cy="${fy.toFixed(1)}" r="8.5" class="cyl-flute"/>`
      + `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="11.2" class="cyl-bore"/>`
      + (kind === 'empty' ? '' : `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="9.4" class="cyl-case cyl-${kind}"/><circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3.4" class="cyl-primer cyl-${kind}"/>`),
    );
  }
  const wrap = document.createElement('span');
  wrap.className = 'cyl';
  wrap.style.width = wrap.style.height = size + 'px';
  wrap.innerHTML = `<svg viewBox="0 0 100 100" role="img" aria-label="${label || `${loaded} of 6 chambers loaded`}">`
    + `<circle cx="50" cy="50" r="46" class="cyl-body"/>${chambers.join('')}`
    + `<circle cx="50" cy="50" r="7.5" class="cyl-pin"/><circle cx="50" cy="50" r="2.6" class="cyl-pin-dot"/></svg>`;
  return wrap;
}
