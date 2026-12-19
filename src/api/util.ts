// Shared API helpers: errors, input cleaning, client IP, cookies, the shop header sent to every page.
import type { Context } from 'hono';
import { getCookie, setCookie } from 'hono/cookie';
import type { Env } from '../env.ts';
import type { ShopRow } from '../data/rows.ts';
import { accentPair, initial } from '../lib/format.ts';
import { wordsOf } from '../lib/words.ts';

export type AppEnv = { Bindings: Env; Variables: { now: number } };
export type C = Context<AppEnv>;

export function nowOf(c: C): number {
  return c.get('now') ?? Date.now();
}

export function fail(c: C, status: 400 | 401 | 403 | 404 | 409 | 410 | 423 | 429, error: string, message: string, extra: Record<string, unknown> = {}) {
  return c.json({ error, message, ...extra }, status);
}

export function clientIp(c: C): string {
  return c.req.header('cf-connecting-ip') || c.req.header('x-real-ip') || 'local';
}

/** First names etc.: strip HTML and URLs, collapse spaces, max length (§11). Returns '' if nothing usable is left. */
export function cleanName(input: unknown, max = 30): string {
  if (typeof input !== 'string') return '';
  let s = input.normalize('NFC');
  s = s.replace(/<[^>]*>/g, ' ');
  s = s.replace(/\b(?:https?:\/\/|www\.)\S*/gi, ' ');
  s = s.replace(/\b\S+\.(?:com|co|uk|net|org|io|me|ly|app|xyz|info|biz)\b\S*/gi, ' ');
  s = s.replace(/[<>"`{}\\[\]|^~]/g, '');
  s = s.replace(/[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u2028-\u202E\u2060-\u206F\uFEFF]/g, '');
  s = s.replace(/\s+/g, ' ').trim();
  return s.slice(0, max).trim();
}

export function cleanText(input: unknown, max: number): string {
  return cleanName(input, max);
}

export async function readJson(c: C): Promise<Record<string, unknown>> {
  try {
    const text = await c.req.text();
    if (text.length > 1_000_000) return {}; // same cap as the Content-Length check in app.ts
    const body = JSON.parse(text);
    return body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  } catch { return {}; }
}

export function isSecure(c: C): boolean {
  return new URL(c.req.url).protocol === 'https:';
}

export function setAppCookie(c: C, name: string, value: string, maxAgeSeconds: number, path = '/') {
  setCookie(c, name, value, { path, httpOnly: true, secure: isSecure(c), sameSite: 'Lax', maxAge: maxAgeSeconds });
}

export function clearAppCookie(c: C, name: string, path = '/') {
  setCookie(c, name, '', { path, httpOnly: true, secure: isSecure(c), sameSite: 'Lax', maxAge: 0 });
}

export { getCookie };

/** What every guest page needs to draw the shop header. No settings, no secrets. */
/** Who provides Chairline, for the privacy page, or null until the name and address are set (go-live checklist).
 *  Only what the law asks a website to show: a name, a postal address and an email. */
export function operatorOf(env: Pick<Env, 'OPERATOR_NAME' | 'OPERATOR_TRADING_AS' | 'OPERATOR_ADDRESS' | 'OPERATOR_EMAIL'>):
  { name: string; tradingAs: string | null; address: string; email: string | null } | null {
  const clean = (v: string | undefined) => (v ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
  const name = clean(env.OPERATOR_NAME), address = clean(env.OPERATOR_ADDRESS), email = clean(env.OPERATOR_EMAIL);
  if (!name || !address) return null;
  return { name, tradingAs: clean(env.OPERATOR_TRADING_AS) || null, address, email: EMAIL_RE.test(email) ? email : null };
}
export const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export function shopHeader(shop: ShopRow) {
  const accent = accentPair(shop.colour);
  return {
    slug: shop.slug,
    name: shop.name,
    short: shop.short_name || shop.name.split(' ')[0],
    initial: initial(shop.short_name || shop.name),
    mark: shop.has_mark ? `/api/s/${shop.slug}/mark` : null,
    accent: accent.dark,
    accentBone: accent.bone,
    concept: !!shop.is_concept,
    bookingsOn: !!shop.bookings_on,
    firstFreeOn: !!shop.first_free_on,
    tz: shop.timezone || 'Europe/London',
    ...wordsOf(shop)
  };
}

/** Best-effort, per-isolate throttle for high-frequency polling (1 per N seconds per key). No database writes. */
const pollSeen = new Map<string, number>();
export function pollAllowed(key: string, now: number, everyMs: number): boolean {
  const last = pollSeen.get(key);
  if (last !== undefined && now - last < everyMs) return false;
  pollSeen.set(key, now);
  if (pollSeen.size > 5000) {
    for (const [k, t] of pollSeen) if (now - t > 60_000) pollSeen.delete(k);
  }
  return true;
}

export function appUrl(env: Env, path: string): string {
  const d = env.APP_DOMAIN || 'localhost:8787';
  const scheme = d.startsWith('localhost') || d.startsWith('127.') ? 'http' : 'https';
  return `${scheme}://${d}${path}`;
}
