// All sound is synthesised with Web Audio: no audio files to download.
import { settings } from './platform.js';

let ctx = null, master = null, echo = null, noiseBuf = null;

function ensure() {
  if (!settings.sound) return null;
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    try { ctx = new AC(); } catch { return null; }
    master = ctx.createGain(); master.gain.value = 0.55; master.connect(ctx.destination);
    // A slap-back echo bus gives gunshots their open-air tail.
    const delay = ctx.createDelay(1); delay.delayTime.value = 0.19;
    const fb = ctx.createGain(); fb.gain.value = 0.32;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1400;
    echo = ctx.createGain(); echo.gain.value = 0.5;
    echo.connect(delay); delay.connect(lp); lp.connect(fb); fb.connect(delay); lp.connect(master);
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  return ctx;
}

// Browsers only allow sound after a tap or click: call this from the first one.
export function unlockAudio() { ensure(); }

function env(g, t, peak, attack, decay) {
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
}
function tone({ type = 'sine', f0, f1 = f0, at = 0, attack = 0.005, decay = 0.2, gain = 0.3, wet = 0 }) {
  const t = ctx.currentTime + at;
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + attack + decay);
  env(g, t, gain, attack, decay);
  o.connect(g); g.connect(master); if (wet) { const w = ctx.createGain(); w.gain.value = wet; g.connect(w); w.connect(echo); }
  o.start(t); o.stop(t + attack + decay + 0.05);
}
function noise({ at = 0, attack = 0.002, decay = 0.2, gain = 0.4, type = 'lowpass', f0 = 2000, f1 = f0, q = 0.7, wet = 0 }) {
  const t = ctx.currentTime + at;
  const src = ctx.createBufferSource(); src.buffer = noiseBuf; src.loop = true;
  const f = ctx.createBiquadFilter(); f.type = type; f.Q.value = q;
  f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(Math.max(30, f1), t + attack + decay);
  const g = ctx.createGain(); env(g, t, gain, attack, decay);
  src.connect(f); f.connect(g); g.connect(master); if (wet) { const w = ctx.createGain(); w.gain.value = wet; g.connect(w); w.connect(echo); }
  src.start(t, Math.random() * 0.5); src.stop(t + attack + decay + 0.05);
}

const SOUNDS = {
  // ---- map ----
  place() { tone({ type: 'triangle', f0: 520, f1: 380, decay: 0.07, gain: 0.16 }); noise({ decay: 0.03, gain: 0.08, f0: 3000, type: 'highpass' }); },
  turn() { tone({ f0: 880, decay: 0.5, gain: 0.16 }); tone({ f0: 1320, at: 0.01, decay: 0.35, gain: 0.07 }); },
  alarm() { for (let i = 0; i < 4; i++) noise({ at: [0, 0.07, 0.2, 0.27][i], decay: 0.025, gain: 0.25, type: 'bandpass', f0: 2400, q: 6 }); },
  win() { tone({ type: 'triangle', f0: 392, decay: 0.18, gain: 0.2 }); tone({ type: 'triangle', f0: 587, at: 0.14, decay: 0.3, gain: 0.2 }); },
  loss() { tone({ type: 'triangle', f0: 330, f1: 300, decay: 0.2, gain: 0.2 }); tone({ type: 'triangle', f0: 220, f1: 180, at: 0.16, decay: 0.4, gain: 0.2 }); },
  cut() { noise({ decay: 0.35, gain: 0.4, f0: 900, f1: 120 }); tone({ f0: 110, f1: 45, decay: 0.4, gain: 0.4 }); },
  whistle() {
    for (const f of [311, 370, 466]) {
      tone({ type: 'sawtooth', f0: f * 0.94, f1: f, attack: 0.12, decay: 1.5, gain: 0.07, wet: 0.5 });
      tone({ type: 'square', f0: f * 2 * 0.94, f1: f * 2, attack: 0.12, decay: 1.2, gain: 0.02 });
    }
    noise({ attack: 0.1, decay: 1.4, gain: 0.06, type: 'bandpass', f0: 1800, q: 1.2 });
  },
  // ---- shootout ----
  shot() {
    noise({ decay: 0.04, gain: 0.9, type: 'highpass', f0: 1800 });
    noise({ decay: 0.32, gain: 0.8, f0: 3200, f1: 260, wet: 0.7 });
    tone({ f0: 170, f1: 42, decay: 0.2, gain: 0.8, wet: 0.4 });
  },
  shotFar() {
    noise({ decay: 0.3, gain: 0.42, f0: 1500, f1: 200, wet: 0.9 });
    tone({ f0: 130, f1: 40, decay: 0.18, gain: 0.4, wet: 0.5 });
  },
  cock() { noise({ decay: 0.018, gain: 0.22, type: 'bandpass', f0: 3200, q: 5 }); noise({ at: 0.09, decay: 0.022, gain: 0.3, type: 'bandpass', f0: 2100, q: 5 }); },
  dry() { noise({ decay: 0.02, gain: 0.25, type: 'bandpass', f0: 2600, q: 7 }); },
  whiz() { noise({ attack: 0.03, decay: 0.16, gain: 0.3, type: 'bandpass', f0: 3600, f1: 900, q: 9 }); },
  thunk() { noise({ decay: 0.07, gain: 0.5, f0: 900, f1: 200 }); tone({ f0: 240, f1: 110, decay: 0.07, gain: 0.25 }); },
  ping() { tone({ type: 'triangle', f0: 2300, f1: 900, decay: 0.32, gain: 0.16, wet: 0.5 }); noise({ decay: 0.03, gain: 0.25, type: 'highpass', f0: 4000 }); },
  struck() { tone({ f0: 120, f1: 50, decay: 0.3, gain: 0.7 }); noise({ decay: 0.14, gain: 0.5, f0: 700, f1: 150 }); },
  drop() { tone({ type: 'triangle', f0: 660, decay: 0.09, gain: 0.2 }); tone({ type: 'triangle', f0: 990, at: 0.07, decay: 0.16, gain: 0.2 }); },
  tick() { noise({ decay: 0.02, gain: 0.25, type: 'bandpass', f0: 1800, q: 4 }); },
  bell() { for (const [f, g] of [[620, 0.3], [1240, 0.14], [1870, 0.08], [2480, 0.05]]) tone({ f0: f, decay: 1.1, gain: g, wet: 0.4 }); },
};

export function sfx(name, scale = 1) {
  if (!ensure() || !SOUNDS[name]) return;
  try {
    if (scale !== 1) { const keep = master.gain.value; master.gain.setValueAtTime(keep * scale, ctx.currentTime); SOUNDS[name](); master.gain.setValueAtTime(keep, ctx.currentTime + 0.01); } else SOUNDS[name]();
  } catch { /* a sound failing must never break the game */ }
}

// Soft wind for the street. Returns a function that stops it.
export function wind() {
  if (!ensure()) return () => {};
  const src = ctx.createBufferSource(); src.buffer = noiseBuf; src.loop = true;
  const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 420; f.Q.value = 0.6;
  const g = ctx.createGain(); g.gain.value = 0.0001;
  const lfo = ctx.createOscillator(), lg = ctx.createGain(); lfo.frequency.value = 0.13; lg.gain.value = 180; lfo.connect(lg); lg.connect(f.frequency);
  src.connect(f); f.connect(g); g.connect(master);
  g.gain.exponentialRampToValueAtTime(0.05, ctx.currentTime + 1.5);
  src.start(); lfo.start();
  return () => { try { g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.4); src.stop(ctx.currentTime + 0.5); lfo.stop(ctx.currentTime + 0.5); } catch { /* already stopped */ } };
}
