// The Telegram bot: answers /start with a button that opens the game, and messages players when
// it is their move. Plain HTTPS calls to the Bot API; no library needed.
export class TelegramBot {
  constructor({ token, publicUrl, log = console.log }) {
    this.token = token; this.url = (publicUrl || '').replace(/\/+$/, ''); this.log = log;
    this.username = null; this.hasMainApp = false; this.running = false; this.offset = 0;
  }

  async api(method, payload = {}, timeoutMs = 40000) {
    const res = await fetch(`https://api.telegram.org/bot${this.token}/${method}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload), signal: AbortSignal.timeout(timeoutMs),
    });
    const body = await res.json().catch(() => ({}));
    if (!body.ok) throw new Error(`${method}: ${body.description || res.status}`);
    return body.result;
  }

  playButton(text, startParam = '') {
    return { inline_keyboard: [[{ text, web_app: { url: this.url + '/' + (startParam ? `?startapp=${encodeURIComponent(startParam)}` : '') } }]] };
  }

  async start() {
    const me = await this.api('getMe', {}, 15000);
    this.username = me.username; this.hasMainApp = !!me.has_main_web_app;
    this.log(`Telegram bot @${me.username} is connected.`);
    if (!this.url.startsWith('https://')) { this.log('PUBLIC_URL is not an https:// address yet, so the bot cannot show a Play button.'); return; }
    await this.api('setMyCommands', { commands: [{ command: 'start', description: 'Play RailHead' }] }).catch((e) => this.log(e.message));
    await this.api('setChatMenuButton', { menu_button: { type: 'web_app', text: 'Play', web_app: { url: this.url + '/' } } }).catch((e) => this.log(e.message));
    this.running = true;
    this.poll();
  }

  async poll() {
    while (this.running) {
      try {
        const updates = await this.api('getUpdates', { offset: this.offset, timeout: 30, allowed_updates: ['message'] }, 45000);
        for (const u of updates) { this.offset = u.update_id + 1; this.onUpdate(u).catch((e) => this.log('bot:', e.message)); }
      } catch (e) {
        if (!this.running) break;
        this.log('bot: ' + e.message + ' (retrying)');
        await new Promise((r) => setTimeout(r, 4000));
      }
    }
  }

  async onUpdate(u) {
    const m = u.message;
    if (!m || !m.text || m.chat.type !== 'private') return;
    const [cmd, param = ''] = m.text.trim().split(/\s+/);
    if (cmd.split('@')[0] !== '/start') return;
    const invited = /^j_[A-Za-z0-9]{4,12}$/.test(param);
    await this.api('sendMessage', {
      chat_id: m.chat.id,
      text: invited
        ? 'You have been called out. Open the match to take the other side.'
        : 'RailHead: drive the railroad to the Pacific, or stop it. Every fight is settled with six-guns.',
      reply_markup: this.playButton(invited ? 'Open the match' : 'Play RailHead', invited ? param : ''),
    });
  }

  // Tell a player something happened while they were away. Failures are ignored: a player who
  // has blocked the bot simply does not get reminders.
  notify(chatId, text) {
    if (!this.running) return;
    this.api('sendMessage', { chat_id: chatId, text, reply_markup: this.playButton('Open RailHead') }, 15000).catch(() => {});
  }

  stop() { this.running = false; }
}
