// Everything that depends on where the game is running: inside Telegram or a plain browser.
const tg = (typeof window !== 'undefined' && window.Telegram && window.Telegram.WebApp) || null;

// The SDK object exists in any browser once its script loads; initData is only filled inside Telegram.
export const inTelegram = !!(tg && tg.initData);
const atLeast = (v) => inTelegram && typeof tg.isVersionAtLeast === 'function' && tg.isVersionAtLeast(v);
const tryCall = (fn) => { try { return fn(); } catch { return undefined; } };

export const telegram = {
  on: inTelegram,
  initData: inTelegram ? tg.initData : '',
  user: inTelegram && tg.initDataUnsafe ? tg.initDataUnsafe.user || null : null,
  startParam: (inTelegram && tg.initDataUnsafe && tg.initDataUnsafe.start_param) || new URLSearchParams(location.search).get('startapp') || '',
  platform: inTelegram ? tg.platform : 'web',

  start() {
    if (!inTelegram) return;
    tryCall(() => tg.ready());
    tryCall(() => tg.expand());
    // Dragging on the map or aiming must not drag the whole app closed.
    if (atLeast('7.7')) tryCall(() => tg.disableVerticalSwipes());
    if (atLeast('6.1')) { tryCall(() => tg.setHeaderColor('#1b2530')); tryCall(() => tg.setBackgroundColor('#1b2530')); }
    if (atLeast('7.10')) tryCall(() => tg.setBottomBarColor('#1b2530'));
  },

  // Ask before closing while a match is on screen.
  guardClose(onOff) {
    if (!atLeast('6.2')) return;
    tryCall(() => (onOff ? tg.enableClosingConfirmation() : tg.disableClosingConfirmation()));
  },

  // Telegram's own back arrow. Pass a handler to show it, null to hide it.
  back(handler) {
    if (!atLeast('6.1')) return;
    if (telegram._back) tryCall(() => tg.BackButton.offClick(telegram._back));
    telegram._back = handler || null;
    if (handler) { tryCall(() => tg.BackButton.onClick(handler)); tryCall(() => tg.BackButton.show()); } else tryCall(() => tg.BackButton.hide());
  },

  haptic(kind) {
    if (!atLeast('6.1')) return;
    tryCall(() => {
      if (kind === 'ok' || kind === 'warn' || kind === 'error') tg.HapticFeedback.notificationOccurred({ ok: 'success', warn: 'warning', error: 'error' }[kind]);
      else tg.HapticFeedback.impactOccurred(kind || 'light'); // light | medium | heavy | rigid | soft
    });
  },

  // Immersive mode for the shootout. Returns true if Telegram took the request.
  fullscreen(onOff) {
    if (!atLeast('8.0')) return false;
    return tryCall(() => { if (onOff) tg.requestFullscreen(); else tg.exitFullscreen(); return true; }) || false;
  },

  // Let the bot message this player when it is their turn.
  askToNotify() {
    return new Promise((resolve) => {
      if (!atLeast('6.9') || (telegram.user && telegram.user.allows_write_to_pm)) return resolve(true);
      const ok = tryCall(() => { tg.requestWriteAccess((granted) => resolve(!!granted)); return true; });
      if (!ok) resolve(false);
    });
  },

  // Open Telegram's share sheet with an invite link.
  share(url, text) {
    const link = `https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(text)}`;
    if (inTelegram) return tryCall(() => { tg.openTelegramLink(link); return true; }) || false;
    return false;
  },
};

// ---- Settings and saved practice game: kept on this device ----------------------------------
const memory = {};
export const store = {
  get(key, fallback = null) {
    try { const v = localStorage.getItem('railhead.' + key); return v === null ? (key in memory ? memory[key] : fallback) : JSON.parse(v); } catch { return key in memory ? memory[key] : fallback; }
  },
  set(key, value) {
    memory[key] = value;
    try { localStorage.setItem('railhead.' + key, JSON.stringify(value)); } catch { /* storage unavailable: memory only */ }
  },
  del(key) { delete memory[key]; try { localStorage.removeItem('railhead.' + key); } catch { /* ignore */ } },
};

const DEFAULTS = { sound: true, sensitivity: 1, quality: 'high', difficulty: 'normal', defend: true, hints: true };
export const settings = { ...DEFAULTS, ...(store.get('settings') || {}) };
export function saveSettings(patch) { Object.assign(settings, patch); store.set('settings', settings); }

// True on phones and tablets: the main pointer is a finger. A touchscreen laptop with a mouse counts as not-touch.
export const isTouch = () => typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
