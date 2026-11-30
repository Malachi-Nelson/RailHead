// Builds the 3D street for a shootout from an arena layout. Everything is made from simple
// shapes and textures painted in code, so there are no model or image files to download.
import * as THREE from '../../vendor/three.min.js';
import { ARENA } from '../../shared/arena.js';
import { makeRng, hashString } from '../../shared/rng.js';

export { THREE };

const BIOMES = {
  town: { ground: '#b39566', ground2: '#9c7f55', sky: ['#5f93bd', '#a9c6d6', '#f1dcae'], fog: '#ecd6a8', sun: '#fff1d0', amb: '#c9d6e6' },
  plains: { ground: '#a59f63', ground2: '#8c8a50', sky: ['#6aa0cf', '#b6d2e2', '#f4e8c4'], fog: '#efe4c0', sun: '#fff4d8', amb: '#cfdcea' },
  desert: { ground: '#cba36c', ground2: '#b98b58', sky: ['#4f89c0', '#a3c2d6', '#f6d9a2'], fog: '#f2d39d', sun: '#ffeec2', amb: '#d6dbe4' },
  mountain: { ground: '#8b8f70', ground2: '#757a5f', sky: ['#6f9ccc', '#b9cfe0', '#e9e6d6'], fog: '#e2e2d4', sun: '#fff6e2', amb: '#c8d6e8' },
};

function paint(w, h, draw, repeat) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(repeat[0], repeat[1]); }
  t.anisotropy = 4;
  return t;
}

export function buildWorld(canvas, arena, { quality = 'high' } = {}) {
  const P = BIOMES[arena.biome] || BIOMES.town;
  const rand = makeRng(hashString('world:' + arena.place));
  const high = quality !== 'low';
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: high, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, high ? 2 : 1.25));
  renderer.shadowMap.enabled = high;
  renderer.autoClear = false;

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(P.fog, 34, 150);
  const camera = new THREE.PerspectiveCamera(70, 1, 0.08, 400);
  camera.rotation.order = 'YXZ';
  const disposables = [];
  const keep = (x) => { disposables.push(x); return x; };

  // ---- Materials --------------------------------------------------------------------------
  const noise = (g, w, h, n, colours, size = 2) => { for (let i = 0; i < n; i++) { g.fillStyle = colours[(Math.random() * colours.length) | 0]; g.globalAlpha = 0.15 + Math.random() * 0.3; g.fillRect(Math.random() * w, Math.random() * h, size + Math.random() * size, size + Math.random() * size); } g.globalAlpha = 1; };
  const woodTex = keep(paint(128, 128, (g, w, h) => {
    g.fillStyle = '#7b5c3b'; g.fillRect(0, 0, w, h);
    for (let x = 0; x < w; x += 16) { g.fillStyle = ['#6f5133', '#85643f', '#775837', '#8a6a45'][(x / 16) % 4]; g.fillRect(x, 0, 15, h); g.fillStyle = 'rgba(40,24,10,0.55)'; g.fillRect(x + 15, 0, 1, h); }
    noise(g, w, h, 500, ['#5d4328', '#93724a'], 1);
    for (let i = 0; i < 14; i++) { g.fillStyle = 'rgba(45,28,12,0.35)'; g.fillRect(Math.random() * w, Math.random() * h, 1, 6 + Math.random() * 22); }
  }));
  const mat = (opts) => keep(new THREE.MeshLambertMaterial(opts));
  const M = {
    wood: mat({ map: woodTex }),
    woodDark: mat({ map: woodTex, color: '#8a7a6a' }),
    woodPale: mat({ map: woodTex, color: '#e2cfa8' }),
    iron: mat({ color: '#2a2c30' }),
    canvas: mat({ color: '#e9e1cb', side: THREE.DoubleSide }),
    hay: mat({ color: '#c8a94c' }),
    rock: mat({ color: arena.biome === 'desert' ? '#b0714a' : '#8b857b', flatShading: true }),
    stone: mat({ color: '#9a958a', flatShading: true }),
    water: mat({ color: '#5f8fa6' }),
    dark: mat({ color: '#15171a' }),
    glass: mat({ color: '#2b3a44' }),
    pine: mat({ color: '#2f4d3b', flatShading: true }),
    cactus: mat({ color: '#5b7a4a', flatShading: true }),
    snow: mat({ color: '#f1f3f4', flatShading: true }),
    far: keep(new THREE.MeshBasicMaterial({ color: arena.biome === 'desert' ? '#c98f66' : arena.biome === 'mountain' ? '#8795a3' : '#a9aa8e', fog: true })),
  };
  const add = (geo, material, x, y, z, parent = scene, shadow = true) => {
    const m = new THREE.Mesh(keep(geo), material);
    m.position.set(x, y, z); m.castShadow = shadow && high; m.receiveShadow = high;
    parent.add(m);
    return m;
  };
  const boxG = (w, h, d) => new THREE.BoxGeometry(w, h, d);
  const cylG = (r, h, seg = 10, r2 = r) => new THREE.CylinderGeometry(r2, r, h, seg);

  // ---- Sky, sun, ground -------------------------------------------------------------------
  const skyTex = keep(paint(4, 256, (g, w, h) => {
    const grad = g.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, P.sky[0]); grad.addColorStop(0.42, P.sky[1]); grad.addColorStop(0.5, P.sky[2]); grad.addColorStop(1, P.sky[2]);
    g.fillStyle = grad; g.fillRect(0, 0, w, h);
  }));
  const sky = new THREE.Mesh(keep(new THREE.SphereGeometry(300, 20, 14)), keep(new THREE.MeshBasicMaterial({ map: skyTex, side: THREE.BackSide, fog: false, depthWrite: false })));
  scene.add(sky);
  const sunDir = new THREE.Vector3(-0.52, 0.62, 0.36).normalize();
  const glow = keep(paint(128, 128, (g, w) => { const r = g.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2); r.addColorStop(0, 'rgba(255,250,225,1)'); r.addColorStop(0.18, 'rgba(255,240,190,0.9)'); r.addColorStop(0.4, 'rgba(255,225,150,0.25)'); r.addColorStop(1, 'rgba(255,220,140,0)'); g.fillStyle = r; g.fillRect(0, 0, w, w); }));
  const sunSprite = new THREE.Sprite(keep(new THREE.SpriteMaterial({ map: glow, fog: false, depthWrite: false, blending: THREE.AdditiveBlending })));
  sunSprite.position.copy(sunDir).multiplyScalar(260); sunSprite.scale.set(110, 110, 1); scene.add(sunSprite);
  const cloudTex = keep(paint(128, 64, (g, w, h) => { for (let i = 0; i < 9; i++) { const x = 20 + Math.random() * (w - 40), y = 22 + Math.random() * 20, r = 12 + Math.random() * 16; const gr = g.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, 'rgba(255,255,255,0.8)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, w, h); } }));
  for (let i = 0; i < 7; i++) {
    const c = new THREE.Sprite(keep(new THREE.SpriteMaterial({ map: cloudTex, fog: false, depthWrite: false, opacity: 0.75 })));
    const a = rand() * Math.PI * 2; c.position.set(Math.cos(a) * 220, 55 + rand() * 60, Math.sin(a) * 220); c.scale.set(90 + rand() * 80, 30 + rand() * 20, 1); scene.add(c);
  }

  scene.add(new THREE.HemisphereLight(P.amb, P.ground, high ? 1.25 : 1.6));
  const sun = new THREE.DirectionalLight(P.sun, high ? 2.3 : 1.9);
  sun.position.copy(sunDir).multiplyScalar(60);
  if (high) {
    sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
    const s = sun.shadow.camera; s.left = -30; s.right = 30; s.top = 30; s.bottom = -30; s.near = 5; s.far = 140;
    sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.03;
  }
  scene.add(sun); scene.add(sun.target);

  const groundTex = keep(paint(256, 256, (g, w, h) => {
    g.fillStyle = P.ground; g.fillRect(0, 0, w, h);
    noise(g, w, h, 2600, [P.ground2, '#00000022', '#ffffff22'], 2);
    if (arena.biome === 'plains' || arena.biome === 'mountain') { for (let i = 0; i < 500; i++) { g.strokeStyle = Math.random() < 0.5 ? '#7d8a45' : '#b7b06c'; g.globalAlpha = 0.5; g.beginPath(); const x = Math.random() * w, y = Math.random() * h; g.moveTo(x, y); g.lineTo(x + Math.random() * 3 - 1.5, y - 3 - Math.random() * 3); g.stroke(); } g.globalAlpha = 1; }
  }, [26, 26]));
  add(new THREE.PlaneGeometry(520, 520), mat({ map: groundTex }), 0, 0, 0, scene, false).rotation.x = -Math.PI / 2;
  if (arena.biome === 'town') {
    // The street itself: packed, rutted earth.
    const rut = keep(paint(64, 256, (g, w, h) => { g.fillStyle = '#a2845a'; g.fillRect(0, 0, w, h); noise(g, w, h, 500, ['#8d7049', '#b5986c'], 2); g.fillStyle = 'rgba(70,50,28,0.3)'; g.fillRect(18, 0, 4, h); g.fillRect(42, 0, 4, h); }, [1, 10]));
    add(new THREE.PlaneGeometry(ARENA.halfW * 2 + 2.4, 130), mat({ map: rut }), 0, 0.012, 0, scene, false).rotation.x = -Math.PI / 2;
  }

  // ---- Cover ------------------------------------------------------------------------------
  // Wheels turn on an axle that runs across the wagon (local z).
  const wheel = (g, x, y, z, r) => {
    add(cylG(r, 0.09, 14), M.woodDark, x, y, z, g).rotation.x = Math.PI / 2;
    add(cylG(r * 0.2, 0.14, 8), M.iron, x, y, z, g).rotation.x = Math.PI / 2;
  };
  const builders = {
    wagon(g, b) {
      const L = Math.max(b.w, b.d), W = Math.min(b.w, b.d);
      add(boxG(L, 0.5, W * 0.84), M.wood, 0, 0.98, 0, g);
      const hoop = new THREE.CylinderGeometry(W * 0.43, W * 0.43, L * 0.94, 12, 1, true, 0, Math.PI);
      hoop.rotateZ(Math.PI / 2);                                   // a half tube along the wagon, arched upward
      add(hoop, M.canvas, 0, 1.2, 0, g).scale.set(1, 1.55, 1);
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) wheel(g, sx * L * 0.34, 0.5, sz * (W * 0.5 - 0.02), 0.5);
      add(boxG(L * 0.9, 0.16, 0.1), M.woodDark, 0, 0.68, 0, g);
    },
    cart(g, b) {
      const L = Math.max(b.w, b.d), W = Math.min(b.w, b.d);
      add(boxG(L * 0.86, 0.14, W * 0.8), M.wood, 0, 0.72, 0, g);
      for (const s of [-1, 1]) { add(boxG(L * 0.86, 0.56, 0.07), M.wood, 0, 1.05, s * W * 0.4, g); wheel(g, 0, 0.5, s * (W * 0.5 - 0.02), 0.5); }
      add(boxG(0.07, 0.56, W * 0.8), M.wood, -L * 0.43, 1.05, 0, g); add(boxG(0.07, 0.56, W * 0.8), M.wood, L * 0.43, 1.05, 0, g);
      add(boxG(L * 0.7, 0.36, W * 0.66), M.hay, 0, 1.0, 0, g);
    },
    crates(g, b) {
      add(boxG(b.w * 0.94, 0.78, b.d * 0.94), M.wood, 0, 0.39, 0, g);
      const top = add(boxG(b.w * 0.66, 0.66, b.d * 0.66), M.woodPale, 0.08, 1.11, -0.05, g); top.rotation.y = 0.35;
    },
    barrels(g, b) {
      const r = Math.min(b.w, b.d) * 0.26;
      for (const [x, z, hh] of [[-r * 0.95, -r * 0.8, 1.05], [r * 0.95, -r * 0.6, 1.2], [0.05, r * 0.95, 1.12]]) {
        add(cylG(r * 0.92, hh, 12, r * 0.82), M.wood, x, hh / 2, z, g);
        for (const yy of [0.22, 0.78]) add(cylG(r * 0.95, 0.05, 12), M.iron, x, hh * yy, z, g, false);
      }
    },
    hay(g, b) {
      add(boxG(b.w * 0.96, 0.66, b.d * 0.94), M.hay, 0, 0.33, 0, g);
      const t = add(boxG(b.w * 0.6, 0.62, b.d * 0.9), M.hay, -b.w * 0.12, 0.97, 0, g); t.rotation.y = 0.08;
    },
    trough(g, b) {
      const L = Math.max(b.w, b.d), W = Math.min(b.w, b.d);
      add(boxG(L, 0.6, W), M.wood, 0, 0.6, 0, g); add(boxG(L * 0.92, 0.05, W * 0.8), M.water, 0, 0.9, 0, g, false);
      for (const s of [-1, 1]) add(boxG(0.14, 0.34, W), M.woodDark, s * L * 0.4, 0.17, 0, g);
    },
    rock(g, b) {
      const r = add(new THREE.DodecahedronGeometry(1, 0), M.rock, 0, b.h * 0.46, 0, g);
      r.scale.set(b.w * 0.62, b.h * 0.6, b.d * 0.62); r.rotation.set(rand() * 0.5, rand() * 6, rand() * 0.4);
      const r2 = add(new THREE.DodecahedronGeometry(1, 0), M.rock, b.w * 0.22, b.h * 0.22, b.d * 0.2, g);
      r2.scale.set(b.w * 0.34, b.h * 0.3, b.d * 0.34); r2.rotation.set(rand() * 3, rand() * 6, 0);
    },
    rockS(g, b) { builders.rock(g, b); },
    logs(g, b) {
      const L = Math.max(b.w, b.d);
      for (const [y, z, r] of [[0.3, -0.3, 0.3], [0.3, 0.3, 0.3], [0.82, 0, 0.3]]) { const l = add(cylG(r, L * 0.96, 9), M.wood, 0, y, z, g); l.rotation.z = Math.PI / 2; }
    },
    well(g, b) {
      add(cylG(b.w * 0.48, 0.95, 12), M.stone, 0, 0.475, 0, g);
      add(cylG(b.w * 0.38, 0.04, 12), M.dark, 0, 0.96, 0, g, false);
      for (const s of [-1, 1]) add(boxG(0.1, 1.5, 0.1), M.woodDark, s * b.w * 0.42, 1.2, 0, g);
      const roof = add(new THREE.ConeGeometry(b.w * 0.72, 0.5, 4), M.woodDark, 0, 2.15, 0, g); roof.rotation.y = Math.PI / 4;
    },
    wall(g, b) {
      const n = Math.round(b.w / 0.32);
      for (let i = 0; i < n; i++) {
        const x = -b.w / 2 + (i + 0.5) * (b.w / n), hh = b.h - 0.25 + ((i * 7) % 3) * 0.06;
        add(cylG(0.16, hh, 7), M.wood, x, hh / 2, 0, g); add(new THREE.ConeGeometry(0.16, 0.3, 7), M.wood, x, hh + 0.15, 0, g);
      }
      add(boxG(b.w, 0.12, 0.08), M.woodDark, 0, b.h * 0.62, 0.2, g, false);
    },
  };
  for (const b of arena.boxes) {
    const g = new THREE.Group(); g.position.set(b.x, 0, b.z);
    const inner = new THREE.Group(); if (b.turn) inner.rotation.y = Math.PI / 2; g.add(inner);
    // Builders lay long things along x; `turn` swings them along the street.
    (builders[b.kind] || builders.crates)(inner, b.turn ? { ...b, w: b.d, d: b.w } : b);
    scene.add(g);
  }

  // ---- Scenery outside the street ---------------------------------------------------------
  const edge = ARENA.halfW + 1.4;
  if (arena.biome === 'town') {
    const signs = ['SALOON', 'GENERAL STORE', 'ASSAY OFFICE', 'LIVERY', 'HOTEL', 'TELEGRAPH', 'BARBER', 'DRY GOODS', 'BANK', 'FREIGHT'];
    for (const side of [-1, 1]) {
      let z = -44;
      while (z < 44) {
        const w = 6 + rand() * 4.5, hh = 3.8 + rand() * 2.2, dep = 7, tint = ['#b9a27c', '#a89472', '#c2b08c', '#9f8a6a', '#b4a58a'][(rand() * 5) | 0];
        const g = new THREE.Group(); g.position.set(side * (edge + dep / 2), 0, z + w / 2); g.rotation.y = side > 0 ? -Math.PI / 2 : Math.PI / 2; scene.add(g);
        const wall = mat({ map: woodTex, color: tint });
        add(boxG(w, hh, dep), wall, 0, hh / 2, -dep / 2 + 0.01, g);
        add(boxG(w, hh + 1.3, 0.25), wall, 0, (hh + 1.3) / 2, dep / 2 - 0.13 - dep / 2, g);                     // false front
        add(boxG(w, 0.12, 2.1), M.woodDark, 0, 2.75, 1.05, g);                                               // porch roof
        add(boxG(w, 0.16, 2.1), M.woodDark, 0, 0.08, 1.05, g, false);                                        // boardwalk
        for (const px of [-w / 2 + 0.2, 0, w / 2 - 0.2]) add(boxG(0.14, 2.7, 0.14), M.woodDark, px, 1.4, 2.0, g);
        add(boxG(1.1, 2.1, 0.06), M.dark, 0, 1.05, 0.02, g, false);
        for (const wx of [-w * 0.3, w * 0.3]) add(boxG(1.0, 1.1, 0.06), M.glass, wx, 1.55, 0.02, g, false);
        const label = signs[(rand() * signs.length) | 0];
        const st = keep(paint(256, 48, (c, cw, ch) => { c.fillStyle = '#e8dcc0'; c.fillRect(0, 0, cw, ch); c.strokeStyle = '#3a2a1a'; c.lineWidth = 3; c.strokeRect(2, 2, cw - 4, ch - 4); c.fillStyle = '#2a1d12'; c.font = '900 26px Besley, Georgia, serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(label, cw / 2, ch / 2 + 2, cw - 16); }));
        add(boxG(Math.min(w - 0.8, 4.6), 0.8, 0.06), mat({ map: st }), 0, hh + 0.55, 0.03, g, false);
        z += w + 0.3 + rand() * 1.6;
      }
    }
    const tower = new THREE.Group(); tower.position.set(4, 0, -52); scene.add(tower);
    for (const [x, z] of [[-1.3, -1.3], [1.3, -1.3], [-1.3, 1.3], [1.3, 1.3]]) add(boxG(0.22, 7, 0.22), M.woodDark, x, 3.5, z, tower);
    add(cylG(2.1, 3, 12), M.wood, 0, 8.4, 0, tower); add(new THREE.ConeGeometry(2.4, 1.2, 12), M.woodDark, 0, 10.5, 0, tower);
  } else {
    // Open country: scatter what belongs there beyond the edges of the fight.
    for (let i = 0; i < 46; i++) {
      const far = i > 24, side = rand() < 0.5 ? -1 : 1;
      const x = side * (edge + 1 + rand() * (far ? 60 : 12)), z = (rand() * 2 - 1) * (far ? 90 : 40);
      if (arena.biome === 'desert') {
        if (rand() < 0.55) {
          const hh = 1.6 + rand() * 2.2, g = new THREE.Group(); g.position.set(x, 0, z); scene.add(g);
          add(cylG(0.26, hh, 7), M.cactus, 0, hh / 2, 0, g);
          if (rand() < 0.8) { const arm = add(cylG(0.16, 0.9, 6), M.cactus, 0.5, hh * 0.62, 0, g); add(cylG(0.16, 0.5, 6), M.cactus, 0.28, hh * 0.45, 0, g).rotation.z = Math.PI / 2; void arm; }
        } else { const r = add(new THREE.DodecahedronGeometry(1, 0), M.rock, x, 0.5, z); r.scale.set(1 + rand() * 2.4, 0.7 + rand() * 1.8, 1 + rand() * 2.2); r.rotation.y = rand() * 6; }
      } else if (arena.biome === 'mountain') {
        if (rand() < 0.7) {
          const s = 0.8 + rand() * 0.9, g = new THREE.Group(); g.position.set(x, 0, z); g.scale.setScalar(s); scene.add(g);
          add(cylG(0.2, 1.4, 6), M.woodDark, 0, 0.7, 0, g);
          for (const [y, r] of [[2.0, 1.5], [3.1, 1.15], [4.1, 0.8]]) add(new THREE.ConeGeometry(r, 1.9, 7), M.pine, 0, y, 0, g);
        } else { const r = add(new THREE.DodecahedronGeometry(1, 0), M.rock, x, 0.6, z); r.scale.set(1.2 + rand() * 2.6, 0.9 + rand() * 2, 1.2 + rand() * 2.4); r.rotation.y = rand() * 6; }
      } else if (rand() < 0.5) {
        // split-rail fence
        const g = new THREE.Group(); g.position.set(side * (edge + 0.6 + rand() * 3), 0, z); scene.add(g);
        for (const pz of [-1.5, 1.5]) add(boxG(0.14, 1.2, 0.14), M.woodDark, 0, 0.6, pz, g);
        for (const y of [0.45, 0.9]) add(boxG(0.08, 0.1, 3.2), M.wood, 0, y, 0, g);
      } else { const r = add(new THREE.SphereGeometry(1, 7, 5), mat({ color: '#8a8a50', flatShading: true }), x, 0.1, z, scene, false); r.scale.set(2 + rand() * 4, 0.5 + rand() * 0.7, 2 + rand() * 4); }
    }
  }
  if (arena.fort) {
    // A blockhouse and the back wall of the stockade behind the garrison.
    const back = new THREE.Group(); back.position.set(0, 0, -ARENA.halfL - 2.2); scene.add(back);
    for (let i = -18; i <= 18; i++) { const hh = 3 + ((i * 5) % 3) * 0.08; add(cylG(0.2, hh, 7), M.wood, i * 0.72, hh / 2, 0, back); add(new THREE.ConeGeometry(0.2, 0.36, 7), M.wood, i * 0.72, hh + 0.18, 0, back); }
    add(boxG(5, 3.4, 5), M.wood, -8.5, 1.7, -3.4, back); add(boxG(5.8, 2.2, 5.8), M.woodDark, -8.5, 4.5, -3.4, back);
    const roof = add(new THREE.ConeGeometry(4.6, 1.6, 4), M.woodDark, -8.5, 6.4, -3.4, back); roof.rotation.y = Math.PI / 4;
    add(cylG(0.07, 7.5, 6), M.woodDark, 7, 3.75, -2, back); add(boxG(1.7, 1.0, 0.03), mat({ color: '#a4384c' }), 7.9, 6.9, -2, back, false);
  }
  // The horizon: mesas, peaks or low hills, as flat silhouettes softened by haze.
  for (let i = 0; i < 26; i++) {
    const a = (i / 26) * Math.PI * 2 + rand() * 0.2, dist = 150 + rand() * 60;
    const x = Math.cos(a) * dist, z = Math.sin(a) * dist;
    if (arena.biome === 'desert') { const w = 30 + rand() * 50, hh = 14 + rand() * 22; add(cylG(w * 0.5, hh, 6, w * 0.4), M.far, x, hh / 2, z, scene, false).rotation.y = rand() * 3; }
    else if (arena.biome === 'mountain') {
      const w = 40 + rand() * 40, hh = 40 + rand() * 50;
      add(new THREE.ConeGeometry(w, hh, 5), M.far, x, hh / 2 - 2, z, scene, false).rotation.y = rand() * 3;
      add(new THREE.ConeGeometry(w * 0.3, hh * 0.3, 5), M.snow, x, hh * 0.85 - 2, z, scene, false);
    } else { const w = 50 + rand() * 60, hh = 6 + rand() * 9; const m = add(new THREE.SphereGeometry(1, 8, 5), M.far, x, 0, z, scene, false); m.scale.set(w, hh, w * 0.6); }
  }

  // ---- Effects: tracers, impact puffs, muzzle light -----------------------------------------
  const fx = [];
  const tracerGeo = keep(cylG(0.011, 1, 5)); tracerGeo.rotateX(Math.PI / 2);
  const puffTex = keep(paint(64, 64, (g, w) => { const r = g.createRadialGradient(w / 2, w / 2, 2, w / 2, w / 2, w / 2); r.addColorStop(0, 'rgba(255,255,255,0.9)'); r.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = r; g.fillRect(0, 0, w, w); }));
  const flashLight = new THREE.PointLight('#ffd9a0', 0, 14, 1.6); scene.add(flashLight);
  const PUFF = { ground: P.ground2, wood: '#8a6b47', rock: '#a59c90', flesh: '#7a1f1f', spark: '#ffe2a0' };
  const world = {
    THREE, scene, camera, renderer, sunDir,
    tracer(from, to) {
      const m = new THREE.Mesh(tracerGeo, new THREE.MeshBasicMaterial({ color: '#fff3c4', transparent: true, opacity: 0.85, fog: false }));
      const a = new THREE.Vector3(...from), b = new THREE.Vector3(...to), len = a.distanceTo(b);
      m.position.copy(a).lerp(b, 0.5); m.scale.set(1, 1, len); m.lookAt(b); scene.add(m);
      fx.push({ m, life: 0.11, max: 0.11, kind: 'tracer' });
    },
    puff(pos, kind = 'ground') {
      const n = kind === 'flesh' ? 5 : 4;
      for (let i = 0; i < n; i++) {
        const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: puffTex, color: PUFF[kind] || PUFF.ground, transparent: true, depthWrite: false, opacity: 0.8 }));
        s.position.set(pos[0], pos[1], pos[2]); s.scale.setScalar(0.12); scene.add(s);
        fx.push({ m: s, life: 0.5 + Math.random() * 0.25, max: 0.7, kind: 'puff', v: [(Math.random() - 0.5) * 1.6, 0.6 + Math.random() * 1.4, (Math.random() - 0.5) * 1.6] });
      }
    },
    flash(pos) { flashLight.position.set(pos[0], pos[1], pos[2]); flashLight.intensity = 26; },
    update(dt) {
      flashLight.intensity = Math.max(0, flashLight.intensity - dt * 320);
      for (let i = fx.length - 1; i >= 0; i--) {
        const f = fx[i]; f.life -= dt;
        if (f.life <= 0) { scene.remove(f.m); f.m.material.dispose(); fx.splice(i, 1); continue; }
        const k = f.life / f.max;
        if (f.kind === 'tracer') f.m.material.opacity = 0.85 * k;
        else { f.m.position.x += f.v[0] * dt; f.m.position.y += f.v[1] * dt; f.m.position.z += f.v[2] * dt; f.v[1] -= 2.2 * dt; f.m.scale.setScalar(0.12 + (1 - k) * 0.9); f.m.material.opacity = 0.8 * k; }
      }
    },
    resize(w, h) {
      renderer.setSize(w, h, false);
      const aspect = w / h;
      // Hold a usable horizontal view even on a tall phone screen.
      const hfov = aspect < 1 ? 60 : 84;
      const v = 2 * Math.atan(Math.tan((hfov * Math.PI) / 360) / aspect) * (180 / Math.PI);
      camera.fov = Math.min(100, Math.max(52, v)); camera.aspect = aspect; camera.updateProjectionMatrix();
    },
    dispose() {
      for (const f of fx) { scene.remove(f.m); f.m.material.dispose(); }
      scene.traverse((o) => {
        if (o.geometry) o.geometry.dispose();
        for (const m of [].concat(o.material || [])) { if (m.map && !disposables.includes(m.map)) m.map.dispose(); m.dispose(); }
      });
      for (const d of disposables) d.dispose();
      renderer.dispose();
    },
  };
  return world;
}
