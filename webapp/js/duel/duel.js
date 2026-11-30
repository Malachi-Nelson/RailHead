// One shootout, start to finish. Returns a promise of { atkLost, defLost, mode, shots, ms }.
//   mode 'ai'   the other side's men are computer gunmen; this browser keeps the score
//   mode 'pvp'  the other player is in the street too; the server keeps the score
import { buildWorld, THREE } from './world.js';
import { makeGunman, makeRevolver } from './gunman.js';
import { createBrain } from './brain.js';
import { createInput } from './input.js';
import { makeArena, ARENA, rayCover, rayBody, slide, clearLine } from '../../shared/arena.js';
import { newDuel, duelFire, duelHit, duelEnd, duelResult, fightOut } from '../../shared/duelrules.js';
import { CONFIG } from '../../shared/config.js';
import { makeRng } from '../../shared/rng.js';
import { h } from '../ui.js';
import { sfx, wind } from '../audio.js';
import { telegram, settings, isTouch } from '../platform.js';
import { cylinderSvg } from '../cylinder.js';

const BIOME_NAME = { town: 'Main street', plains: 'Open prairie', desert: 'Dry country', mountain: 'High country' };
const hatSvg = '<svg viewBox="0 0 24 16" aria-hidden="true"><path d="M1 13.2c3.2 1.9 18.8 1.9 22 0-1.6-1-3.9-1.5-5.6-1.7L16 3.6C15.7 1.9 8.3 1.9 8 3.6l-1.4 7.9c-1.7.2-4 .7-5.6 1.7Z"/></svg>';

export async function runDuel(host, spec) {
  const touch = isTouch();
  const myKey = spec.role, foeKey = myKey === 'atk' ? 'def' : 'atk';
  const foeSide = spec.mySide === 'R' ? 'F' : 'R';
  const arena = makeArena(spec.place.id, spec.place.biome, !!spec.place.fort);
  const rand = makeRng((spec.seed ^ 0x51ed270b) | 0);
  const D = CONFIG.duel;
  let mode = spec.mode;
  const net = spec.net || null;
  const d = newDuel(spec);                       // the score: men, bullets, wall
  const mine0 = d.men[myKey];

  // ---- Screen -----------------------------------------------------------------------------
  const canvas = h('canvas.duel-canvas');
  const el = {
    clock: h('div.hud-clock', ''),
    myHats: h('div.hats'), foeHats: h('div.hats'),
    wall: h('div.hud-wall', { hidden: true }, 'Wall'),
    msg: h('div.hud-msg'), cross: h('div.cross', h('i'), h('i'), h('i'), h('i')),
    hitmark: h('div.hitmark'),
    vignette: h('div.vignette'),
    gun: h('div.hud-gun'),
    fire: h('button.fire', { 'aria-label': 'Fire' }, 'Fire'),
    duck: h('button.duck', { 'aria-label': 'Duck' }, 'Duck'),
    stick: h('div.stick', h('div.knob')),
    hint: h('div.hud-hint'),
    intro: h('div.duel-intro',
      h('div.duel-place', spec.place.name),
      h('div.duel-sub', spec.place.fort ? `${spec.place.fort}, a fort` : BIOME_NAME[spec.place.biome] || ''),
      h('div.duel-odds', myKey === 'atk' ? `Your ${spec.atk} against their ${spec.def}` : `Their ${spec.atk} against your ${spec.def}`),
      h('div.duel-wait', 'Saddling up…')),
    end: h('div.duel-end', { hidden: true }),
  };
  const hud = h('div.hud' + (touch ? '.touch' : ''),
    h('div.hud-top',
      h('div.hud-side', h('div.hud-name', 'Your men'), el.myHats),
      el.clock,
      h('div.hud-side.right', h('div.hud-name', spec.names.foe), el.foeHats, el.wall)),
    el.cross, el.hitmark, el.msg, el.hint, el.vignette, el.stick, el.gun, el.fire, el.duck, el.intro, el.end);
  host.replaceChildren(canvas, hud);
  const knob = el.stick.firstChild;

  let world;
  try { world = buildWorld(canvas, arena, { quality: settings.quality }); } catch (err) { host.replaceChildren(); throw err; }
  const { scene, camera, renderer } = world;
  const viewScene = new THREE.Scene(), viewCam = new THREE.PerspectiveCamera(52, 1, 0.01, 10);
  viewScene.add(new THREE.HemisphereLight('#ffffff', '#8a7a60', 1.5));
  const viewSun = new THREE.DirectionalLight('#fff2d6', 1.6); viewSun.position.set(-1, 1.5, 1); viewScene.add(viewSun);
  const revolver = makeRevolver(spec.mySide); viewScene.add(revolver.root);
  const foeMesh = makeGunman(foeSide); scene.add(foeMesh.root);

  // ---- The two parties --------------------------------------------------------------------
  const me = { ...arena.spawns[myKey], pitch: 0, low: false, lowK: 0, speed: 0, invuln: 0, cock: 1, bloom: 0, kick: 0, dead: 0, fired: 0 };
  const foe = { ...arena.spawns[foeKey], pitch: 0, low: false, aim: 0, speed: 0, invuln: 0, cock: D.cockMs, alive: true };
  let brain = mode === 'ai' ? createBrain({ arena, role: foeKey, level: spec.difficulty || 'normal', rand, spawn: arena.spawns[foeKey] }) : null;
  const snaps = [];                            // pvp: the other player's recent positions
  // Intro and countdown run on the wall clock, so a slow phone still draws at the same moment as the server.
  let phase = 'intro', introUntil = performance.now() + 1000, countUntil = 0, liveEndsAt = 0;
  let timeLeft = D.seconds, grace = -1, linger = -1, lastSecond = 99, sendT = 0, resolveDone, finished = false;
  let waitingGo = mode === 'pvp', shots = 0;
  const input = createInput(hud, { coarse: touch, fireBtn: el.fire, duckBtn: el.duck, stick: el.stick, knob, onTouch: () => hud.classList.add('touch') });
  const stopWind = wind();

  // ---- HUD helpers ------------------------------------------------------------------------
  let msgTimer = 0;
  const say = (text, ms = 1300, big = false) => { el.msg.textContent = text; el.msg.className = 'hud-msg show' + (big ? ' big' : ''); clearTimeout(msgTimer); msgTimer = setTimeout(() => { el.msg.className = 'hud-msg'; }, ms); };
  let hudKey = '';
  function drawHud() {
    const key = `${d.men.atk},${d.men.def},${d.bullets.atk},${d.bullets.def},${d.shield}`;
    if (key === hudKey) return; hudKey = key;
    const hats = (n, max) => hatSvg.repeat(n) + `<span class="gone">${hatSvg.repeat(Math.max(0, max - n))}</span>`;
    el.myHats.innerHTML = hats(d.men[myKey], myKey === 'atk' ? d.atk0 : d.def0);
    el.foeHats.innerHTML = hats(d.men[foeKey], foeKey === 'atk' ? d.atk0 : d.def0);
    el.wall.hidden = !(d.shield > 0);
    el.gun.replaceChildren(cylinderSvg({ loaded: d.bullets[myKey], spent: Math.min(me.fired, 6 - d.bullets[myKey]), size: touch ? 58 : 74, label: `${d.bullets[myKey]} rounds left` }));
    el.fire.classList.toggle('empty', d.bullets[myKey] <= 0);
  }
  function resize() {
    const r = host.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return;
    world.resize(r.width, r.height);
    viewCam.aspect = r.width / r.height; viewCam.updateProjectionMatrix();
    hud.classList.toggle('portrait', r.height > r.width);
  }
  const ro = new ResizeObserver(resize); ro.observe(host); resize();

  // ---- Shooting ---------------------------------------------------------------------------
  const eyeY = () => ARENA.eye - (ARENA.eye - ARENA.eyeLow) * me.lowK;
  const aimDir = (yaw, pitch) => [-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)];
  const spreadNow = () => (me.low ? 0.0035 : 0.006) + Math.min(1, me.speed / ARENA.speed) * 0.03 + me.bloom * 0.034;
  const end = (o, dir, t) => [o[0] + dir[0] * t, o[1] + dir[1] * t, o[2] + dir[2] * t];
  const surface = (kind) => (kind === 'ground' ? 'ground' : /rock|well/.test(kind || '') ? 'rock' : 'wood');

  function land(target) {                       // a round has landed on `target` (ai mode keeps score here)
    const r = duelHit(d, target);
    if (!r) return;
    showHit(target, r);
  }
  function showHit(target, r) {
    if (r.absorbed) { say('The wall took it', 1200); sfx('thunk'); return; }
    if (target === myKey) {
      me.invuln = D.invulnMs; me.kick = 0.09;
      el.vignette.classList.remove('hit'); void el.vignette.offsetWidth; el.vignette.classList.add('hit');
      sfx('struck'); telegram.haptic('heavy');
      if (!r.wiped) say(d.men[myKey] === 1 ? 'Man down. One left.' : `Man down. ${d.men[myKey]} left.`, 1400);
    } else {
      foe.invuln = D.invulnMs; foeMesh.flinch(); if (brain) brain.hurt();
      el.hitmark.classList.remove('show'); void el.hitmark.offsetWidth; el.hitmark.classList.add('show');
      sfx('drop'); telegram.haptic('medium');
      if (!r.wiped) say(d.men[foeKey] === 1 ? 'One of theirs is down. One left.' : `One of theirs is down. ${d.men[foeKey]} left.`, 1200);
    }
    if (r.wiped) { if (target === myKey) me.dead = 0.001; else { foe.alive = false; foeMesh.fall(); } }
  }

  function fire() {
    if (phase !== 'live' || me.dead || me.cock < 1) return;
    if (d.bullets[myKey] <= 0) { sfx('dry'); return; }
    if (mode === 'ai') duelFire(d, myKey); else d.bullets[myKey]--;
    shots++; me.fired++; me.cock = 0; me.kick = 0.06; revolver.fire(); sfx('shot'); telegram.haptic('rigid');
    const s = spreadNow(), a = Math.random() * Math.PI * 2, rr = Math.sqrt(Math.random()) * s;
    const dir = aimDir(me.yaw + Math.cos(a) * rr, me.pitch + Math.sin(a) * rr);
    me.bloom = 1;
    const o = [me.x, eyeY(), me.z];
    const cov = rayCover(arena, o, dir);
    const tb = foe.alive ? rayBody(o, dir, foe.x, foe.z, foe.low) : Infinity;
    const hit = tb < cov.t && tb < 200;
    const t = Math.min(tb, cov.t, 160);
    const tip = end(o, dir, t);
    const right = [Math.cos(me.yaw), 0, -Math.sin(me.yaw)];
    world.tracer([o[0] + right[0] * 0.16 + dir[0] * 0.6, o[1] - 0.12 + dir[1] * 0.6, o[2] + right[2] * 0.16 + dir[2] * 0.6], tip);
    world.flash(end(o, dir, 0.7));
    if (hit) world.puff(tip, 'flesh'); else if (t < 160) { world.puff(tip, surface(cov.kind)); if (surface(cov.kind) === 'rock') sfx('ping', 0.5); }
    if (mode === 'ai') { if (hit && foe.invuln <= 0) land(foeKey); } else if (net) net.send({ t: 'shot', match: spec.matchId, o: o.map((n) => +n.toFixed(2)), d: dir.map((n) => +n.toFixed(4)), hit });
  }

  // The other side fires from `o` along `dir` (ai mode decides the hit here; pvp only draws it).
  function foeShot(o, dir, decided = null) {
    if (mode === 'ai' && !duelFire(d, foeKey)) return;
    foe.cock = 0;
    const cov = rayCover(arena, o, dir);
    const tb = me.dead ? Infinity : rayBody(o, dir, me.x, me.z, me.low);
    const hit = decided === null ? tb < cov.t : decided;
    const t = Math.min(hit ? tb : Infinity, cov.t, 160);
    const tip = end(o, dir, Number.isFinite(t) ? t : 60);
    world.tracer(foeMesh.muzzle(), tip); world.flash(foeMesh.muzzle());
    const dist = Math.hypot(o[0] - me.x, o[2] - me.z);
    sfx('shotFar', Math.max(0.45, 1 - dist / 60));
    if (!hit) {
      if (t < 160) world.puff(tip, surface(cov.kind));
      // A near miss cracks past your ear.
      const v = [me.x - o[0], eyeY() - o[1], me.z - o[2]], along = v[0] * dir[0] + v[1] * dir[1] + v[2] * dir[2];
      const off = Math.hypot(v[0] - dir[0] * along, v[1] - dir[1] * along, v[2] - dir[2] * along);
      if (along > 0 && along < t + 1 && off < 1.3) sfx('whiz');
    }
    if (mode === 'ai' && hit && me.invuln <= 0) land(myKey);
  }

  // ---- Live play against another player ---------------------------------------------------
  const offs = [];
  if (net) {
    offs.push(
      net.on('duel_go', (m) => {
        if (m.match !== spec.matchId || !waitingGo) return;
        waitingGo = false;
        if (m.mode === 'ai') { mode = 'ai'; brain = createBrain({ arena, role: foeKey, level: 'normal', rand, spawn: arena.spawns[foeKey] }); }
        if (m.seconds) timeLeft = m.seconds;
        phase = 'count'; countUntil = performance.now() + Math.max(500, m.in || D.countdownMs); liveEndsAt = countUntil + timeLeft * 1000;
      }),
      net.on('ds', (m) => { if (mode === 'pvp') { snaps.push({ at: performance.now(), s: m.s }); if (snaps.length > 12) snaps.shift(); } }),
      net.on('shot', (m) => {
        if (mode !== 'pvp') return;
        if (m.bullets) { d.bullets.atk = m.bullets.atk; d.bullets.def = m.bullets.def; }
        if (m.by === foeKey) foeShot(m.o, m.d, false);
      }),
      net.on('hit', (m) => {
        if (mode !== 'pvp') return;
        d.men.atk = m.men.atk; d.men.def = m.men.def; d.bullets.atk = m.bullets.atk; d.bullets.def = m.bullets.def; d.shield = m.shield;
        showHit(m.target, { absorbed: !!m.absorbed, wiped: d.men[m.target] === 0 });
      }),
      net.on('duel_end', (m) => {
        if (m.match !== spec.matchId || mode !== 'pvp' || finished) return;
        d.men.atk = d.atk0 - m.result.atkLost; d.men.def = d.def0 - m.result.defLost;
        duelEnd(d, m.result.reason || 'spent');
        if (m.result.reason === 'left') say('They left the street', 1500);
        phase = 'live'; linger = 0.9;
      }),
      net.on('status', (s) => { if (s !== 'ready' && mode === 'pvp' && !finished) { say('Connection lost', 1500); duelEnd(d, 'left'); linger = 1.2; } }),
    );
  }
  function foeFromNet() {
    if (!snaps.length) return;
    const now = performance.now() - 110;
    let a = snaps[0], b = snaps[snaps.length - 1];
    for (let i = snaps.length - 1; i > 0; i--) if (snaps[i - 1].at <= now) { a = snaps[i - 1]; b = snaps[i]; break; }
    const k = b.at > a.at ? Math.min(1.2, Math.max(0, (now - a.at) / (b.at - a.at))) : 1;
    const px = foe.x, pz = foe.z;
    foe.x = a.s[0] + (b.s[0] - a.s[0]) * k; foe.z = a.s[1] + (b.s[1] - a.s[1]) * k;
    let dy = b.s[2] - a.s[2]; while (dy > Math.PI) dy -= 2 * Math.PI; while (dy < -Math.PI) dy += 2 * Math.PI;
    foe.yaw = a.s[2] + dy * k; foe.pitch = a.s[3] + (b.s[3] - a.s[3]) * k;
    foe.low = !!(b.s[4] & 1); foe.aim = 1;
    foe.speed = Math.hypot(foe.x - px, foe.z - pz) / 0.016;
  }

  // ---- The loop ---------------------------------------------------------------------------
  let last = performance.now(), raf = 0;
  function frame(now) {
    raf = requestAnimationFrame(frame);
    let dt = Math.min(0.05, (now - last) / 1000); last = now;
    if (document.hidden && mode === 'ai') return;
    step(dt);
    drawHud();
    renderer.clear(); renderer.render(scene, camera);
    renderer.clearDepth(); renderer.render(viewScene, viewCam);
  }

  function step(dt) {
    const clock = performance.now();
    // Looking is always allowed; friction near the target helps thumbs.
    let [lx, ly] = input.takeLook();
    if (hud.classList.contains('touch') && foe.alive && phase === 'live') {
      const o = [me.x, eyeY(), me.z], dir = aimDir(me.yaw, me.pitch);
      const v = [foe.x - o[0], (foe.low ? 0.7 : 1.1) - o[1], foe.z - o[2]], len = Math.hypot(...v);
      const cos = (v[0] * dir[0] + v[1] * dir[1] + v[2] * dir[2]) / (len || 1);
      if (cos > 0.9962 && clearLine(arena, o, [foe.x, foe.low ? 0.9 : 1.5, foe.z])) { lx *= 0.5; ly *= 0.5; }
    }
    me.yaw += lx; me.pitch = Math.max(-1.2, Math.min(1.2, me.pitch + ly));

    if (phase === 'intro') {
      if (clock >= introUntil && !waitingGo) { phase = 'count'; countUntil = clock + D.countdownMs; }
    } else if (phase === 'count') {
      el.intro.classList.add('out');
      const sec = Math.ceil((countUntil - clock) / 1000);
      if (sec !== lastSecond && sec > 0 && sec <= 3) { lastSecond = sec; say(String(sec), 800, true); sfx('tick'); }
      if (clock >= countUntil) { phase = 'live'; say('Draw', 900, true); sfx('bell'); telegram.haptic('heavy'); }
    }

    const live = phase === 'live' && !d.over;
    // ---- me ----
    me.low = input.duck && !me.dead;
    me.lowK += ((me.low ? 1 : 0) - me.lowK) * Math.min(1, dt * 11);
    me.cock = Math.min(1, me.cock + dt * (1000 / D.cockMs));
    me.bloom = Math.max(0, me.bloom - dt * 2.1);
    me.kick = Math.max(0, me.kick - dt * 0.42);
    me.invuln = Math.max(0, me.invuln - dt * 1000);
    if (live && !me.dead) {
      let mx = input.moveX, mz = input.moveZ; const ml = Math.hypot(mx, mz); if (ml > 1) { mx /= ml; mz /= ml; }
      const sp = me.low ? ARENA.speedLow : ARENA.speed;
      const vx = (-Math.sin(me.yaw) * mz + Math.cos(me.yaw) * mx) * sp, vz = (-Math.cos(me.yaw) * mz - Math.sin(me.yaw) * mx) * sp;
      const [nx, nz] = slide(arena, me.x, me.z, vx * dt, vz * dt);
      me.speed = Math.hypot(nx - me.x, nz - me.z) / Math.max(dt, 1e-4); me.x = nx; me.z = nz;
      if (input.takeFire()) fire();
      const hint = input.needClick ? 'Click to take aim' : '';
      if (el.hint.textContent !== hint) el.hint.textContent = hint;
    } else { me.speed = 0; input.takeFire(); }
    if (me.dead) me.dead = Math.min(1, me.dead + dt * 1.3);

    // ---- them ----
    foe.invuln = Math.max(0, foe.invuln - dt * 1000);
    foe.cock = Math.min(D.cockMs, foe.cock + dt * 1000);
    if (mode === 'ai' && brain && foe.alive) {
      brain.update(dt, {
        foe: me, live, timeLeft, total: D.seconds, bullets: d.bullets[foeKey], ready: foe.cock >= D.cockMs,
        fire: (o, dir) => foeShot(o, dir),
      });
      Object.assign(foe, { x: brain.x, z: brain.z, yaw: brain.yaw, pitch: brain.pitch, low: brain.low, aim: brain.aim, speed: brain.speed });
    } else if (mode === 'pvp') {
      foeFromNet();
      sendT -= dt;
      if (sendT <= 0 && net && phase !== 'intro') { sendT = 0.066; net.send({ t: 'ds', match: spec.matchId, s: [+me.x.toFixed(2), +me.z.toFixed(2), +me.yaw.toFixed(3), +me.pitch.toFixed(3), (me.low ? 1 : 0) | (me.speed > 0.5 ? 2 : 0)] }); }
    }
    foeMesh.root.position.set(foe.x, 0, foe.z); foeMesh.root.rotation.y = foe.yaw;
    foeMesh.update(dt, { speed: foe.alive ? foe.speed : 0, low: foe.low ? 1 : 0, aim: foe.alive ? foe.aim : 0, pitch: foe.pitch });

    // ---- the clock and the end ----
    if (phase === 'live' && !d.over && mode === 'ai') {
      timeLeft -= dt;
      if (d.bullets.atk <= 0 && d.bullets.def <= 0) { if (linger < 0) linger = 0.9; }
      else if (d.bullets.atk <= 0) { if (grace < 0) { grace = D.graceMs / 1000; say(myKey === 'atk' ? 'Out of rounds. Falling back.' : 'They are out of rounds.', 1600); } grace -= dt; if (grace <= 0) duelEnd(d, 'spent'); }
      if (timeLeft <= 0 && !d.over) { timeLeft = 0; say('Time. The rest fight it out.', 1500); fightOut(d, rand); duelEnd(d, 'time'); if (d.men[myKey] === 0) me.dead = 0.001; if (d.men[foeKey] === 0) { foe.alive = false; foeMesh.fall(); } }
    } else if (phase === 'live' && mode === 'pvp' && !d.over) timeLeft = Math.max(0, (liveEndsAt - clock) / 1000);
    if (phase === 'live' && (d.over || linger >= 0)) {
      if (linger < 0) linger = 1.25;
      linger -= dt;
      if (linger <= 0) { if (!d.over) duelEnd(d, 'spent'); finish(); }
    }
    const tl = Math.ceil(timeLeft);
    el.clock.textContent = phase === 'live' || phase === 'done' ? `0:${String(Math.max(0, tl)).padStart(2, '0')}` : '';
    el.clock.classList.toggle('low', phase === 'live' && tl <= 10);

    // ---- camera, revolver, crosshair ----
    const fall = me.dead ? 1 - (1 - me.dead) ** 2 : 0;
    camera.position.set(me.x, eyeY() - fall * 1.1, me.z);
    camera.rotation.set(me.pitch + me.kick - fall * 0.5, me.yaw, fall * 0.9);
    revolver.update(dt, { speed: me.speed, low: me.lowK, ready: phase === 'live' && !me.dead, cockMs: D.cockMs, portrait: viewCam.aspect < 1 });
    const pxPerRad = (host.clientHeight || 600) / ((camera.fov * Math.PI) / 180);
    el.cross.style.setProperty('--gap', `${Math.max(5, spreadNow() * pxPerRad).toFixed(1)}px`);
    el.cross.classList.toggle('off', phase !== 'live' || !!me.dead);
    world.update(dt);
  }

  function finish() {
    if (finished) return;
    finished = true; phase = 'done'; el.hint.textContent = '';
    const r = duelResult(d);
    const lostMe = myKey === 'atk' ? r.atkLost : r.defLost, lostThem = myKey === 'atk' ? r.defLost : r.atkLost;
    const cleared = d.men.def === 0, reserve = spec.reserve || 0;
    let title;
    if (myKey === 'atk') title = cleared ? (reserve > 0 ? 'The street is yours' : `${spec.place.name} is yours`) : d.men.atk === 0 ? 'Your men are down' : `${spec.place.name} holds`;
    else title = cleared ? (reserve > 0 ? 'They took the street' : `${spec.place.name} has fallen`) : `You held ${spec.place.name}`;
    const note = cleared && reserve > 0 ? `${reserve} more ${reserve === 1 ? 'man holds' : 'men hold'} the territory.` : '';
    const good = myKey === 'atk' ? cleared : !cleared;
    sfx(good ? 'win' : 'loss');
    if (document.pointerLockElement && document.exitPointerLock) document.exitPointerLock();
    let auto = 0;
    const done = () => { clearTimeout(auto); close(r); };
    el.end.replaceChildren(
      h('div.end-title' + (good ? '.good' : '.bad'), title),
      h('div.end-tally', `You lost ${lostMe}. They lost ${lostThem}.`),
      note && h('div.end-note', note),
      h('button.btn', { onclick: done }, 'Back to the map'));
    el.end.hidden = false;
    auto = setTimeout(done, 4200);
  }

  function close(result) {
    cancelAnimationFrame(raf); ro.disconnect(); input.destroy(); stopWind(); clearTimeout(msgTimer);
    for (const off of offs) off();
    revolver.dispose();
    viewScene.traverse((o) => { if (o.geometry) o.geometry.dispose(); for (const m of [].concat(o.material || [])) m.dispose(); });
    world.dispose();
    host.replaceChildren();
    delete window.__duel;
    resolveDone({ atkLost: result.atkLost, defLost: result.defLost, mode, shots, ms: Math.round((D.seconds - timeLeft) * 1000) });
  }

  // For automated tests and troubleshooting from the console.
  window.__duel = {
    d, me, foe, arena, get phase() { return phase; }, get mode() { return mode; }, get timeLeft() { return timeLeft; },
    aimAt(x, y, z) { const v = [x - me.x, y - eyeY(), z - me.z]; me.yaw = Math.atan2(-v[0], -v[2]); me.pitch = Math.atan2(v[1], Math.hypot(v[0], v[2])); },
    fire() { me.bloom = 0; me.speed = 0; me.cock = 1; fire(); }, skip(t) { timeLeft = t; },
  };

  drawHud();
  // In a live duel, tell the server this screen is ready as soon as the street is built.
  if (waitingGo && net) { net.send({ t: 'duel_ready', match: spec.matchId, battle: spec.battleId }); el.intro.lastChild.textContent = `Waiting for ${spec.names.foe}…`; }
  raf = requestAnimationFrame(frame);
  return new Promise((resolve) => { resolveDone = resolve; });
}
