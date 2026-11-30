// Proves that a player's sign-in data really came from Telegram.
// The Mini App hands the page a signed string (initData); the signature is an HMAC keyed with
// the bot's token, so only Telegram and this server can produce it.
import crypto from 'node:crypto';

export function verifyInitData(initData, botToken, maxAgeSeconds = 24 * 3600) {
  if (typeof initData !== 'string' || !initData || initData.length > 4096 || !botToken) return null;
  let params;
  try { params = new URLSearchParams(initData); } catch { return null; }
  const hash = params.get('hash');
  if (!hash || !/^[0-9a-f]{64}$/.test(hash)) return null;
  const pairs = [];
  for (const [k, v] of params) if (k !== 'hash') pairs.push(`${k}=${v}`);
  pairs.sort();
  const secret = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  const expected = crypto.createHmac('sha256', secret).update(pairs.join('\n')).digest();
  if (!crypto.timingSafeEqual(expected, Buffer.from(hash, 'hex'))) return null;
  const authDate = Number(params.get('auth_date'));
  if (!Number.isFinite(authDate) || (maxAgeSeconds && Date.now() / 1000 - authDate > maxAgeSeconds)) return null;
  const out = Object.fromEntries(params);
  if (out.user) { try { out.user = JSON.parse(out.user); } catch { return null; } }
  return out;
}

// Builds a correctly signed string, for tests.
export function signInitData(fields, botToken) {
  const pairs = Object.entries(fields).map(([k, v]) => `${k}=${v}`).sort();
  const secret = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  const hash = crypto.createHmac('sha256', secret).update(pairs.join('\n')).digest('hex');
  return new URLSearchParams({ ...fields, hash }).toString();
}
