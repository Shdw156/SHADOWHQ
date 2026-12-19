// TV display, pairing and the shop QR code (BUILD_SPEC §5, §5.1, §10, §11).
// Pairing: an unpaired screen asks for a code and gets a secret nonce. Staff claim the code on the board (or
// in owner settings). Only the screen holding the nonce can then collect the screen token, once. The token
// (32 random bytes) is stored hashed and only ever reads its own shop's TV data. Removing a screen revokes it.
import { Hono } from 'hono';
import { bookingStart, canJoin, displayWaitMinutes } from '../queue/engine.ts';
import { getShopById, getShopBySlug, loadContext, estimatesById, joinChoices, activeServices, nextOpening } from '../data/context.ts';
import type { ShopContext } from '../data/context.ts';
import type { ShopRow } from '../data/rows.ts';
import { rateClear, rateCount, rateHit } from '../data/writes.ts';
import { PAIR_ALPHABET, newId, randomCode, randomToken, sha256Hex, timingSafeEqual } from '../lib/crypto.ts';
import { firstName, hm } from '../lib/format.ts';
import { fromIso, iso } from '../lib/time.ts';
import { qrSvg } from '../lib/qr.ts';
import { qrPng } from '../lib/png.ts';
import { appUrl, cleanName, clearAppCookie, clientIp, fail, getCookie, nowOf, pollAllowed, readJson, setAppCookie, shopHeader } from './util.ts';
import type { AppEnv, C } from './util.ts';
import { closedMessage } from './guest.ts';
import { staff } from './board.ts';

const MIN = 60_000;
export const SCREEN_COOKIE = 'clt';
const SCREEN_COOKIE_SECONDS = 400 * 86_400; // the browser maximum (§11)
export const CODE_MINUTES = 10;
export const CLAIM_TRIES = 10; // wrong codes per shop per 10 minutes…
const CLAIM_WINDOW_SECONDS = 10 * 60;
const CLAIM_LOCK_SECONDS = 15 * 60; // …then claiming is locked for 15 minutes
const PENDING = 'pending:'; // token_hash placeholder until the screen collects its token
const SEEN_EVERY_MS = 2 * MIN; // last_seen_at is written at most this often per screen
const UP_NEXT = 6;

export const tv = new Hono<AppEnv>();

/** "k7p 2qd" → "K7P2QD"; null unless it's 6 characters from the pairing alphabet. */
export function normCode(input: unknown): string | null {
  const s = String(input ?? '').toUpperCase().replace(/[\s\-–·.]/g, '');
  if (s.length !== 6) return null;
  for (const ch of s) if (!PAIR_ALPHABET.includes(ch)) return null;
  return s;
}

// ── The TV view: first names only, never phone numbers (§5) ─────────────────

export async function tvView(c: C, shop: ShopRow, now: number) {
  const ctx = await loadContext(c.env.DB, shop, now);
  const est = estimatesById(ctx);
  const services = activeServices(ctx);
  const first = services[0] ? joinChoices(ctx, services[0].id) : [];
  const lineWait = first.length ? Math.min(...first.map((e) => e.waitMinutes)) : 0;
  const earliest = first.length ? Math.min(...first.map((e) => e.startAt)) : now;
  const can = canJoin({ paused: !!shop.paused, now, day: ctx.day, newGuestStartAt: earliest });
  const opensAt = !can.ok && can.reason === 'closed' ? await nextOpening(c.env.DB, ctx) : null;
  const barberName = (id: string | null | undefined) => ctx.barberRows.find((b) => b.id === id)?.name ?? '';

  const chairs = ctx.barbers
    .filter((b) => b.working || ctx.tickets.some((t) => t.chairBarberId === b.id && (t.status === 'seated' || t.status === 'called')))
    .sort((a, b) => a.chair - b.chair)
    .map((b) => {
      const seated = ctx.tickets.find((t) => t.status === 'seated' && t.chairBarberId === b.id);
      const called = ctx.tickets.find((t) => t.status === 'called' && t.chairBarberId === b.id);
      if (called) return { barber: b.name, state: 'called', guest: firstName(called.name) };
      if (seated) return { barber: b.name, state: 'busy', guest: firstName(seated.name) };
      if (b.breakUntil != null && b.breakUntil > now) return { barber: b.name, state: 'break', back: hm(b.breakUntil, ctx.tz) };
      return { barber: b.name, state: 'free' };
    });

  const upNext = upNextList(ctx, est, now).slice(0, UP_NEXT).map(({ t, startAt }) => {
    if (t.bookedAt != null) {
      return { name: firstName(t.name), booked: true, time: hm(t.bookedAt, ctx.tz), who: barberName(t.barberPref) };
    }
    const wait = displayWaitMinutes(startAt, now);
    return { name: firstName(t.name), booked: false, wait, who: t.barberPref ? barberName(t.barberPref) : 'First free' };
  });

  return {
    shop: shopHeader(shop),
    now,
    open: can.ok,
    message: can.ok ? null : closedMessage(ctx, can.reason, opensAt),
    lineWait,
    chairs,
    upNext,
    qr: `/api/s/${shop.slug}/qr.svg?src=tv`
  };
}

/** Walk-ins still waiting and today's bookings not yet in a chair, by estimated start (§5 "Up next"). */
function upNextList(ctx: ShopContext, est: ReturnType<typeof estimatesById>, now: number) {
  return ctx.tickets
    .filter((t) => (t.bookedAt == null ? t.status === 'waiting' || t.status === 'near' : t.status === 'booked'))
    .map((t) => ({ t, startAt: est.get(t.id)?.startAt ?? (t.bookedAt != null ? bookingStart(t) : now) }))
    .sort((a, b) => a.startAt - b.startAt);
}

// ── Pairing (screen side) ────────────────────────────────────────────────────

tv.post('/api/tv/pair', async (c) => {
  const now = nowOf(c);
  if (!(await rateHit(c.env.DB, `tvpair:${clientIp(c)}`, 30, 10 * 60, now))) {
    return fail(c, 429, 'slow', 'Too many new codes from this connection. Try again in a few minutes.');
  }
  const nonce = randomToken(32);
  const nonceHash = await sha256Hex(nonce);
  for (let i = 0; i < 5; i++) {
    const code = randomCode(6, PAIR_ALPHABET);
    const r = await c.env.DB.prepare('INSERT OR IGNORE INTO pair_codes (code, nonce_hash, created_at, expires_at) VALUES (?, ?, ?, ?)')
      .bind(code, nonceHash, iso(now), iso(now + CODE_MINUTES * MIN)).run();
    if ((r.meta.changes ?? 0) === 1) return c.json({ code, nonce, expiresAt: now + CODE_MINUTES * MIN, now });
  }
  return fail(c, 409, 'busy', 'Something went wrong. Please try again.');
});

tv.get('/api/tv/pair/:code', async (c) => {
  const now = nowOf(c);
  const code = normCode(c.req.param('code'));
  const nonce = c.req.query('nonce') ?? '';
  if (!code || nonce.length < 20) return c.json({ status: 'expired', now });
  // Polled every 3 s; a per-isolate throttle keeps a misbehaving screen from hammering D1.
  if (!pollAllowed(`tvpoll:${code}`, now, 1500)) return c.json({ status: 'waiting', now, retry: 3000 });
  const row = await c.env.DB.prepare('SELECT nonce_hash, expires_at, screen_id FROM pair_codes WHERE code = ?')
    .bind(code).first<{ nonce_hash: string; expires_at: string; screen_id: string | null }>();
  if (!row || !timingSafeEqual(row.nonce_hash, await sha256Hex(nonce))) return c.json({ status: 'expired', now });
  if (!row.screen_id) {
    const exp = fromIso(row.expires_at) ?? 0;
    return c.json(exp > now ? { status: 'waiting', expiresAt: exp, now } : { status: 'expired', now });
  }
  // Claimed: hand over the token exactly once. Deleting the code is the single-use guard.
  const del = await c.env.DB.prepare('DELETE FROM pair_codes WHERE code = ? AND nonce_hash = ? AND screen_id IS NOT NULL RETURNING screen_id')
    .bind(code, row.nonce_hash).first<{ screen_id: string }>();
  if (!del) return c.json({ status: 'expired', now });
  const token = randomToken(32);
  const upd = await c.env.DB.prepare(`UPDATE screens SET token_hash = ?, last_seen_at = ? WHERE id = ? AND token_hash LIKE '${PENDING}%' RETURNING shop_id`)
    .bind(await sha256Hex(token), iso(now), del.screen_id).first<{ shop_id: string }>();
  if (!upd) return c.json({ status: 'expired', now }); // removed before it was collected
  setAppCookie(c, SCREEN_COOKIE, token, SCREEN_COOKIE_SECONDS);
  return c.json({ status: 'paired', token, now });
});

// ── The paired screen ────────────────────────────────────────────────────────

function bearer(c: C): string | null {
  const h = c.req.header('authorization') ?? '';
  const m = /^Bearer\s+([A-Za-z0-9_-]{20,100})$/.exec(h);
  return m ? m[1] : null;
}

async function screenFor(c: C, token: string | null) {
  if (!token) return null;
  return c.env.DB.prepare('SELECT id, shop_id, last_seen_at FROM screens WHERE token_hash = ?')
    .bind(await sha256Hex(token)).first<{ id: string; shop_id: string; last_seen_at: string | null }>();
}

tv.get('/api/tv', async (c) => {
  const now = nowOf(c);
  const fromHeader = bearer(c);
  const fromCookie = getCookie(c, SCREEN_COOKIE) ?? null;
  let token = fromHeader;
  let screen = await screenFor(c, fromHeader);
  if (!screen && fromCookie && fromCookie !== fromHeader) { token = fromCookie; screen = await screenFor(c, fromCookie); }
  const shop = screen ? await getShopById(c.env.DB, screen.shop_id) : null;
  if (!screen || !shop || !token) {
    if (fromCookie) clearAppCookie(c, SCREEN_COOKIE);
    return fail(c, 401, 'unpaired', "This screen isn't paired.");
  }
  // Keep the cookie as a second copy of the token (the page also keeps it in localStorage).
  if (fromCookie !== token || c.req.query('boot')) setAppCookie(c, SCREEN_COOKIE, token, SCREEN_COOKIE_SECONDS);
  if (!screen.last_seen_at || (fromIso(screen.last_seen_at) ?? 0) < now - SEEN_EVERY_MS) {
    await c.env.DB.prepare('UPDATE screens SET last_seen_at = ? WHERE id = ? AND shop_id = ?').bind(iso(now), screen.id, shop.id).run();
  }
  return c.json(await tvView(c, shop, now));
});

/** Backup for TVs that forget everything on restart: the owner's secret link /s/{shop}/tv/{displayKey}. */
tv.get('/api/s/:shop/tv/:key', async (c) => {
  const shop = await getShopBySlug(c.env.DB, c.req.param('shop'));
  const key = c.req.param('key') ?? '';
  if (!shop || !shop.display_key || !timingSafeEqual(shop.display_key, key)) {
    return fail(c, 404, 'not_found', "This TV link isn't right. Ask the owner for the current link.");
  }
  return c.json(await tvView(c, shop, nowOf(c)));
});

// ── The shop's QR code (public: it's the join link) ─────────────────────────

tv.get('/api/s/:shop/qr.svg', async (c) => {
  const shop = await getShopBySlug(c.env.DB, c.req.param('shop'));
  if (!shop) return fail(c, 404, 'not_found', "This shop link isn't right.");
  const src = c.req.query('src');
  const onTv = src === 'tv';
  const url = appUrl(c.env, `/s/${shop.slug}`) + (onTv ? '?src=tv' : src === 'print' ? '?src=print' : '');
  const svg = qrSvg(url, { dark: '#121210', light: onTv ? null : '#FFFFFF', title: `Join ${shop.name}` });
  const headers: Record<string, string> = {
    'content-type': 'image/svg+xml; charset=utf-8',
    'cache-control': 'public, max-age=3600',
    'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'"
  };
  if (c.req.query('download')) headers['content-disposition'] = `attachment; filename="${shop.slug}-qr.svg"`;
  return c.body(svg, 200, headers);
});

/** Print version as PNG (owner settings → Board & print). Black on white, 24 px per module. */
tv.get('/api/s/:shop/qr.png', async (c) => {
  const shop = await getShopBySlug(c.env.DB, c.req.param('shop'));
  if (!shop) return fail(c, 404, 'not_found', "This shop link isn't right.");
  const png = await qrPng(appUrl(c.env, `/s/${shop.slug}`) + '?src=print');
  const headers: Record<string, string> = { 'content-type': 'image/png', 'cache-control': 'public, max-age=3600' };
  if (c.req.query('download')) headers['content-disposition'] = `attachment; filename="${shop.slug}-qr.png"`;
  return c.body(png as Uint8Array<ArrayBuffer>, 200, headers);
});

// ── Screens on the board / owner settings ───────────────────────────────────

export async function listScreens(db: D1Database, shopId: string) {
  const r = await db.prepare(`SELECT id, name, paired_at, last_seen_at, token_hash LIKE '${PENDING}%' AS pending FROM screens
      WHERE shop_id = ? ORDER BY paired_at`).bind(shopId).all<{ id: string; name: string; paired_at: string; last_seen_at: string | null; pending: number }>();
  return r.results.map((s) => ({
    id: s.id, name: s.name, pairedAt: fromIso(s.paired_at), lastSeenAt: fromIso(s.last_seen_at), pending: !!s.pending
  }));
}

tv.get('/api/s/:shop/board/screens', staff(async (c, shop) => c.json({ screens: await listScreens(c.env.DB, shop.id), tz: shop.timezone })));

tv.post('/api/s/:shop/board/screens/claim', staff(async (c, shop, now) => {
  const db = c.env.DB;
  const lockKey = `claimlock:${shop.id}`;
  const triesKey = `claim:${shop.id}`;
  if ((await rateCount(db, lockKey, CLAIM_LOCK_SECONDS, now)) > 0) {
    return fail(c, 423, 'locked', 'Too many wrong codes. Try again in 15 minutes.');
  }
  const body = await readJson(c);
  const code = normCode(body.code);
  if (!code) return fail(c, 400, 'invalid', 'Enter the 6-character code on the screen.');
  const count = (await db.prepare('SELECT COUNT(*) AS n FROM screens WHERE shop_id = ?').bind(shop.id).first<{ n: number }>())?.n ?? 0;
  const name = cleanName(body.name, 30) || `Screen ${count + 1}`;
  const screenId = newId('scr');
  const res = await db.batch([
    db.prepare('UPDATE pair_codes SET screen_id = ? WHERE code = ? AND screen_id IS NULL AND expires_at > ?').bind(screenId, code, iso(now)),
    db.prepare('INSERT INTO screens (id, shop_id, name, token_hash, paired_at) SELECT ?, ?, ?, ?, ? WHERE changes() = 1')
      .bind(screenId, shop.id, name, PENDING + randomToken(12), iso(now)),
    db.prepare('INSERT INTO events (id, shop_id, ticket_id, type, data, created_at) SELECT ?, ?, NULL, ?, ?, ? WHERE changes() = 1')
      .bind(newId('evt'), shop.id, 'screen_paired', JSON.stringify({ screen: screenId, name }), iso(now))
  ]);
  if ((res[1].meta.changes ?? 0) !== 1) {
    await rateHit(db, triesKey, 1_000_000, CLAIM_WINDOW_SECONDS, now);
    if ((await rateCount(db, triesKey, CLAIM_WINDOW_SECONDS, now)) >= CLAIM_TRIES) {
      await rateHit(db, lockKey, 1_000_000, CLAIM_LOCK_SECONDS, now);
      await rateClear(db, triesKey);
      return fail(c, 423, 'locked', 'Too many wrong codes. Try again in 15 minutes.');
    }
    return fail(c, 404, 'wrong_code', "That code doesn't match a screen. Check the TV and try again.");
  }
  return c.json({ ok: true, toast: 'Paired. Look at the screen.', screens: await listScreens(db, shop.id) });
}));

tv.delete('/api/s/:shop/board/screens/:id', staff(async (c, shop, now) => {
  const db = c.env.DB;
  const id = c.req.param('id') ?? '';
  const res = await db.batch([
    // pair_codes has no shop column: only this shop's own screen's code may go.
    db.prepare('DELETE FROM pair_codes WHERE screen_id = ? AND EXISTS (SELECT 1 FROM screens WHERE id = ? AND shop_id = ?)').bind(id, id, shop.id),
    db.prepare('DELETE FROM screens WHERE id = ? AND shop_id = ? RETURNING name').bind(id, shop.id),
    db.prepare('INSERT INTO events (id, shop_id, ticket_id, type, data, created_at) SELECT ?, ?, NULL, ?, ?, ? WHERE changes() = 1')
      .bind(newId('evt'), shop.id, 'screen_removed', JSON.stringify({ screen: id }), iso(now))
  ]);
  const gone = (res[1].results as { name: string }[])[0];
  if (!gone) return fail(c, 404, 'not_found', 'That screen has already gone.');
  return c.json({ ok: true, toast: `${gone.name} removed. It shows a new code now.`, screens: await listScreens(db, shop.id) });
}));
