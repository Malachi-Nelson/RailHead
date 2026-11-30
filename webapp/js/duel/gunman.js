// The figures in the street and the revolver in your hand, built from boxes and cylinders.
import { THREE } from './world.js';

const LOOK = {
  R: { coat: '#2c313b', trim: '#24527a', hat: '#191b1f', trousers: '#3b3f48' },   // Railmen: company men in dark frock coats
  F: { coat: '#a98658', trim: '#a4384c', hat: '#5b3e25', trousers: '#6b5a44' },   // Frontiersmen: buckskin and a red bandana
};
const SKIN = '#c59b78';
const lam = (color) => new THREE.MeshLambertMaterial({ color });
function part(parent, geo, material, x, y, z) {
  const m = new THREE.Mesh(geo, material); m.position.set(x, y, z); m.castShadow = true; parent.add(m); return m;
}

// A gunman. The group's origin is at his feet; he faces -z until turned with `yaw`.
export function makeGunman(side) {
  const L = LOOK[side] || LOOK.F;
  const coat = lam(L.coat), trim = lam(L.trim), hat = lam(L.hat), leg = lam(L.trousers), skin = lam(SKIN), steel = lam('#22262b'), boot = lam('#2a1f17');
  const root = new THREE.Group();
  const body = new THREE.Group(); root.add(body);

  const legs = [-1, 1].map((s) => {
    const hip = new THREE.Group(); hip.position.set(s * 0.115, 0.86, 0); body.add(hip);
    part(hip, new THREE.BoxGeometry(0.17, 0.62, 0.19), leg, 0, -0.33, 0);
    part(hip, new THREE.BoxGeometry(0.18, 0.26, 0.26), boot, 0, -0.74, -0.03);
    return hip;
  });
  const torso = new THREE.Group(); torso.position.set(0, 0.86, 0); body.add(torso);
  part(torso, new THREE.BoxGeometry(0.46, 0.58, 0.25), coat, 0, 0.31, 0);
  part(torso, new THREE.BoxGeometry(0.5, 0.36, 0.28), coat, 0, -0.1, 0.01);        // coat skirts
  part(torso, new THREE.BoxGeometry(0.2, 0.44, 0.03), trim, 0, 0.3, -0.135);       // vest or shirt front
  part(torso, new THREE.BoxGeometry(0.3, 0.09, 0.27), trim, 0, 0.58, 0);           // collar or bandana
  const head = new THREE.Group(); head.position.set(0, 0.74, 0); torso.add(head);
  part(head, new THREE.BoxGeometry(0.2, 0.23, 0.21), skin, 0, 0, 0);
  part(head, new THREE.CylinderGeometry(0.3, 0.3, 0.025, 14), hat, 0, 0.125, 0);
  part(head, new THREE.CylinderGeometry(0.125, 0.145, 0.16, 12), hat, 0, 0.21, 0);
  part(head, new THREE.CylinderGeometry(0.148, 0.148, 0.03, 12), trim, 0, 0.145, 0);

  const armL = new THREE.Group(); armL.position.set(-0.29, 0.52, 0); torso.add(armL);
  part(armL, new THREE.BoxGeometry(0.12, 0.56, 0.13), coat, 0, -0.26, 0);
  part(armL, new THREE.BoxGeometry(0.1, 0.1, 0.11), skin, 0, -0.58, 0);
  const armR = new THREE.Group(); armR.position.set(0.29, 0.52, 0); torso.add(armR);
  part(armR, new THREE.BoxGeometry(0.12, 0.56, 0.13), coat, 0, -0.26, 0);
  part(armR, new THREE.BoxGeometry(0.1, 0.1, 0.11), skin, 0, -0.58, 0);
  const gun = new THREE.Group(); gun.position.set(0, -0.62, -0.04); armR.add(gun);
  part(gun, new THREE.BoxGeometry(0.04, 0.2, 0.06), steel, 0, -0.1, 0);
  part(gun, new THREE.BoxGeometry(0.045, 0.06, 0.1), steel, 0, 0.0, 0.03);

  // A small pennant over the hat so he can be picked out at a distance on a small screen.
  const tag = new THREE.Sprite(new THREE.SpriteMaterial({ color: L.trim, sizeAttenuation: false, depthWrite: false }));
  tag.scale.set(0.011, 0.011, 1); tag.material.rotation = Math.PI / 4; tag.position.set(0, 2.14, 0); root.add(tag);

  // ---- state driven from outside ----
  const g = { root, side, low: 0, aim: 0, pitch: 0, stride: 0, hurt: 0, dead: 0, phase: Math.random() * 6 };
  g.muzzle = () => { const v = new THREE.Vector3(0, -0.26, 0); gun.localToWorld(v); return [v.x, v.y, v.z]; };
  // speed in m/s; `low` 0..1 ducked; `aim` 0..1 gun raised; pitch in radians (up positive)
  g.update = (dt, { speed = 0, low = 0, aim = 0, pitch = 0 }) => {
    g.low += (low - g.low) * Math.min(1, dt * 12);
    g.aim += (aim - g.aim) * Math.min(1, dt * 10);
    g.pitch = pitch;
    g.stride += dt * speed * 2.6;
    g.hurt = Math.max(0, g.hurt - dt * 1.9);
    const swing = Math.sin(g.stride) * Math.min(1, speed / 3) * 0.7;
    const crouch = g.low;
    legs[0].rotation.x = swing - crouch * 1.0; legs[1].rotation.x = -swing - crouch * 0.35;
    legs[0].position.y = legs[1].position.y = 0.86 - crouch * 0.42;
    legs[0].position.z = -crouch * 0.1; legs[1].position.z = crouch * 0.18;
    torso.position.y = 0.86 - crouch * 0.46 + Math.abs(Math.sin(g.stride)) * 0.025 * Math.min(1, speed / 3);
    torso.rotation.x = -crouch * 0.42 + g.hurt * 0.5;
    torso.rotation.z = g.hurt * 0.25 * Math.sin(g.phase);
    head.rotation.x = crouch * 0.3 - g.pitch * 0.4 * g.aim;
    armL.rotation.x = -swing * 0.8 - crouch * 0.3;
    // Gun arm: hangs at the side, or comes up level along the line of aim.
    armR.rotation.x = (-Math.PI / 2 - torso.rotation.x - g.pitch) * g.aim + swing * 0.8 * (1 - g.aim);
    tag.position.y = 2.14 - crouch * 0.6; tag.visible = !g.dead;
    if (g.dead > 0) {
      g.dead = Math.min(1, g.dead + dt * 1.7);
      const k = 1 - (1 - g.dead) ** 3;
      body.rotation.x = k * 1.45; body.position.y = -k * 0.05; body.position.z = k * 0.55;
    }
  };
  g.flinch = () => { g.hurt = 1; g.phase = Math.random() * 6; };
  g.fall = () => { if (!g.dead) g.dead = 0.001; };
  g.stand = () => { g.dead = 0; body.rotation.x = 0; body.position.set(0, 0, 0); };
  return g;
}

// The revolver seen in first person. `kind`: the Railmen carry the Dragoon, the Frontiersmen the Peacemaker.
export function makeRevolver(side) {
  const dragoon = side === 'R';
  const blue = lam(dragoon ? '#2b323b' : '#30353c'), brass = lam('#b8923a'), wood = lam(dragoon ? '#5a3921' : '#3f2a1c'), dark = lam('#111418');
  const L = LOOK[side] || LOOK.F;
  const root = new THREE.Group();
  const gun = new THREE.Group(); root.add(gun);
  const barrelLen = dragoon ? 0.21 : 0.15;
  const barrel = part(gun, new THREE.CylinderGeometry(0.0105, dragoon ? 0.0125 : 0.0105, barrelLen, dragoon ? 8 : 12), blue, 0, 0.028, -0.05 - barrelLen / 2); barrel.rotation.x = Math.PI / 2;
  part(gun, new THREE.BoxGeometry(0.004, 0.009, 0.006), blue, 0, 0.042, -0.05 - barrelLen + 0.012);            // front sight
  const under = part(gun, new THREE.CylinderGeometry(0.005, 0.005, barrelLen * 0.72, 6), dragoon ? blue : dark, dragoon ? 0 : 0.012, 0.01, -0.05 - barrelLen * 0.42); under.rotation.x = Math.PI / 2;   // loading lever / ejector rod
  part(gun, new THREE.BoxGeometry(0.028, 0.05, 0.09), blue, 0, 0.012, 0);                                       // frame
  const drum = new THREE.Group(); drum.position.set(0, 0.026, -0.012); gun.add(drum);
  const cyl = part(drum, new THREE.CylinderGeometry(0.0235, 0.0235, 0.052, 12), blue, 0, 0, 0); cyl.rotation.x = Math.PI / 2;
  for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2; part(drum, new THREE.BoxGeometry(0.008, 0.008, 0.036), dark, Math.cos(a) * 0.0225, Math.sin(a) * 0.0225, -0.004); }
  const hammer = new THREE.Group(); hammer.position.set(0, 0.04, 0.036); gun.add(hammer);
  part(hammer, new THREE.BoxGeometry(0.008, 0.03, 0.012), blue, 0, 0.012, 0.004);
  part(gun, new THREE.BoxGeometry(0.01, 0.006, 0.05), dragoon ? brass : blue, 0, -0.03, -0.004);                  // trigger guard
  part(gun, new THREE.BoxGeometry(0.004, 0.022, 0.006), dark, 0, -0.018, 0.0);                                    // trigger
  const grip = part(gun, new THREE.BoxGeometry(0.03, 0.1, 0.042), wood, 0, -0.05, 0.058); grip.rotation.x = 0.36;
  if (dragoon) { const strap = part(gun, new THREE.BoxGeometry(0.012, 0.1, 0.006), brass, 0, -0.045, 0.082); strap.rotation.x = 0.36; }
  // Hand and sleeve.
  const skin = lam(SKIN), sleeve = lam(L.coat);
  const hand = part(gun, new THREE.BoxGeometry(0.052, 0.085, 0.06), skin, 0, -0.058, 0.064); hand.rotation.x = 0.36;
  const arm = part(gun, new THREE.BoxGeometry(0.075, 0.075, 0.42), sleeve, 0.012, -0.12, 0.3); arm.rotation.x = 0.28;
  for (const m of [barrel, cyl, grip, hand, arm]) m.castShadow = false;
  root.traverse((o) => { o.castShadow = false; o.frustumCulled = false; });

  const flashTex = (() => {
    const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d');
    const r = g.createRadialGradient(64, 64, 2, 64, 64, 62); r.addColorStop(0, 'rgba(255,255,235,1)'); r.addColorStop(0.25, 'rgba(255,220,130,0.95)'); r.addColorStop(0.6, 'rgba(255,150,50,0.4)'); r.addColorStop(1, 'rgba(255,120,30,0)');
    g.fillStyle = r; g.beginPath();
    for (let i = 0; i < 14; i++) { const a = (i / 14) * Math.PI * 2, rr = i % 2 ? 26 : 62; g.lineTo(64 + Math.cos(a) * rr, 64 + Math.sin(a) * rr); }
    g.closePath(); g.fill();
    return new THREE.CanvasTexture(c);
  })();
  const flash = new THREE.Sprite(new THREE.SpriteMaterial({ map: flashTex, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false, transparent: true }));
  flash.position.set(0, 0.028, -0.06 - barrelLen - 0.04); flash.scale.setScalar(0.001); gun.add(flash);

  const v = { root, kick: 0, cock: 1, flashT: 0, bob: 0, sway: 0, lower: 0 };
  v.fire = () => { v.kick = 1; v.cock = 0; v.flashT = 0.055; flash.material.rotation = Math.random() * 6; };
  // cock: 0 just fired .. 1 hammer back and ready
  v.update = (dt, { speed = 0, low = 0, ready = true, cockMs = 450, portrait = false }) => {
    v.kick = Math.max(0, v.kick - dt * 5.2);
    v.cock = Math.min(1, v.cock + dt * (1000 / cockMs));
    v.flashT = Math.max(0, v.flashT - dt);
    v.bob += dt * speed * 2.4; v.sway += dt;
    v.lower += ((ready ? 0 : 1) - v.lower) * Math.min(1, dt * 7);
    const k = v.kick * v.kick;
    const x = portrait ? 0.105 : 0.2;
    gun.position.set(x + Math.sin(v.bob) * 0.006 * Math.min(1, speed / 3), -0.17 - Math.abs(Math.cos(v.bob)) * 0.008 * Math.min(1, speed / 3) - v.lower * 0.22 + Math.sin(v.sway * 1.3) * 0.0025, -0.44 + k * 0.07);
    gun.rotation.set(k * 0.55 - v.lower * 0.9 + low * 0.02, 0.06 + Math.sin(v.sway * 0.9) * 0.006, -0.04);
    // Hammer falls on firing, then is thumbed back while the cylinder turns one chamber.
    const c = v.cock;
    hammer.rotation.x = c < 0.25 ? 0 : Math.min(1, (c - 0.25) / 0.5) * 0.75;
    drum.rotation.z = Math.min(1, Math.max(0, (c - 0.3) / 0.5)) * (Math.PI / 3);   // six-fold symmetric, so it can reset unseen
    flash.scale.setScalar(v.flashT > 0 ? 0.2 + Math.random() * 0.07 : 0.001);
    flash.material.opacity = v.flashT > 0 ? 1 : 0;
  };
  v.muzzleLocal = [0, 0.028, -0.06 - barrelLen];
  v.dispose = () => { flashTex.dispose(); };
  return v;
}
