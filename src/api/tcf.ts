// TCF super-admin (/tcf, Shadow only): create shops, set plans and text allowances, add top-ups, see usage.
// The login comes from Wrangler secrets (TCF_ADMIN_EMAIL, TCF_ADMIN_PASSWORD_HASH), never from the database.
import { Hono } from 'hono';
import { eventStmt, rateClear, rateCount, rateHit } from '../data/writes.ts';
import { hashPassword, newId, randomCode, randomToken, timingSafeEqual, verifyPassword } from '../lib/crypto.ts';
import { addDays, iso, localDate, localToEpoch, monthStart } from '../lib/time.ts';
import { EMAIL_RE, appUrl, cleanName, clientIp, fail, nowOf, readJson } from './util.ts';
import type { AppEnv, C } from './util.ts';
import { clearTcfCookie, issueTcfCookie, tcfAllowed } from './auth.ts';
import { allowlist, COUNTED } from '../sms/texts.ts';
import { afterChange } from './hooks.ts';
import { KINDS, cap, isKind, wordsOf } from '../lib/words.ts';

export const tcf = new Hono<AppEnv>();

const LOGIN_TRIES = 5;
const LOCK_SECONDS = 15 * 60;
export const PLANS = ['starter', 'pro'];
/** The partial index `events_tcf` (migrations/0005) covers only these event types. SQLite uses it only when a query
 * repeats this exact condition, so every events query here starts with it. */
const TCF_EVENTS = "type IN ('request_pro','request_topup','sms_sender_refused','sms_undelivered')";
const DAY = 86_400_000;
/** Every table whose rows belong to a shop (migrations/0001), children first. Used to delete a shop. */
export const SHOP_TABLES = ['text_log', 'events', 'tickets', 'averages', 'services', 'barbers', 'hours', 'closures', 'screens', 'owners'] as const;
const RESERVED = new Set(['admin', 'tcf', 'tv', 'api', 'board', 'book', 'join', 'ticket', 'booking', 'privacy', 's', 't', 'b', 'www', 'chairline', 'static', 'js', 'css']);
// Monday–Friday 9:00–18:00, Saturday 9:00–17:00, Sunday closed. The owner changes these in settings.
const DEFAULT_HOURS: Record<number, [string, string] | null> = { 1: ['09:00', '18:00'], 2: ['09:00', '18:00'], 3: ['09:00', '18:00'], 4: ['09:00', '18:00'], 5: ['09:00', '18:00'], 6: ['09:00', '17:00'], 0: null };

tcf.post('/api/tcf/login', async (c) => {
  const now = nowOf(c);
  if (!tcfLoginSet(c)) return notSetUp(c);
  const key = `tcflogin:${clientIp(c)}`;
  if ((await rateCount(c.env.DB, key, LOCK_SECONDS, now)) >= LOGIN_TRIES) return fail(c, 423, 'locked', 'Too many tries. Try again in 15 minutes.');
  const b = await readJson(c);
  const email = String(b.email ?? '').trim().toLowerCase();
  const okEmail = timingSafeEqual(email.padEnd(200), (c.env.TCF_ADMIN_EMAIL ?? '').trim().toLowerCase().padEnd(200));
  const okPw = await verifyPassword(String(b.password ?? '').slice(0, 200), c.env.TCF_ADMIN_PASSWORD_HASH);
  if (!okEmail || !okPw) {
    await rateHit(c.env.DB, key, 1_000_000, LOCK_SECONDS, now);
    return fail(c, 401, 'wrong', "That email and password don't match.");
  }
  await rateClear(c.env.DB, key);
  await issueTcfCookie(c, now);
  return c.json({ ok: true });
});

tcf.post('/api/tcf/logout', (c) => { clearTcfCookie(c); return c.json({ ok: true }); });

const tcfLoginSet = (c: C) => !!c.env.TCF_ADMIN_EMAIL && !!c.env.TCF_ADMIN_PASSWORD_HASH;
/** Before the TCF login secrets exist, /tcf shows the page that makes them (in the browser) instead of a login. */
const notSetUp = (c: C) => fail(c, 403, 'not_set_up', "TCF admin isn't set up yet. Add TCF_ADMIN_EMAIL and TCF_ADMIN_PASSWORD_HASH as secrets in Cloudflare.");

type Handler = (c: C, now: number) => Promise<Response>;
function admin(h: Handler) {
  return async (c: C) => {
    const now = nowOf(c);
    if (!tcfLoginSet(c)) return notSetUp(c);
    if (!(await tcfAllowed(c, now))) return fail(c, 401, 'auth', 'Sign in to TCF admin.');
    return h(c, now);
  };
}

interface ShopListRow {
  id: string; slug: string; name: string; plan: string; text_allowance: number; text_topup: number; is_concept: number;
  paused: number; created_at: string; timezone: string; owner_email: string | null; screens: number; barbers: number;
  sender_refused: number; undelivered: number; staff_word: string; seat_word: string;
}

async function shopList(c: C, now: number) {
  const db = c.env.DB;
  const shops = (await db.prepare(`SELECT s.id, s.slug, s.name, s.plan, s.text_allowance, s.text_topup, s.is_concept, s.paused, s.created_at, s.timezone, s.staff_word, s.seat_word,
      (SELECT email FROM owners o WHERE o.shop_id = s.id LIMIT 1) AS owner_email,
      (SELECT COUNT(*) FROM screens x WHERE x.shop_id = s.id) AS screens,
      (SELECT COUNT(*) FROM barbers x WHERE x.shop_id = s.id AND x.active = 1) AS barbers,
      (SELECT COUNT(*) FROM events e WHERE ${TCF_EVENTS} AND e.type = 'sms_sender_refused' AND e.shop_id = s.id AND e.created_at >= ?1) AS sender_refused,
      (SELECT COUNT(*) FROM events e WHERE ${TCF_EVENTS} AND e.type = 'sms_undelivered' AND e.shop_id = s.id AND e.created_at >= ?1) AS undelivered
      FROM shops s ORDER BY s.created_at`).bind(iso(now - 30 * DAY)).all<ShopListRow>()).results;
  const out = [];
  for (const s of shops) {
    const tz = s.timezone || 'Europe/London';
    const today = localDate(now, tz);
    const [used, todayCounts] = await Promise.all([
      db.prepare(`SELECT COUNT(*) AS n FROM text_log WHERE shop_id = ? AND created_at >= ? AND ${COUNTED}`)
        .bind(s.id, iso(monthStart(now, tz))).first<{ n: number }>(),
      db.prepare(`SELECT SUM(CASE WHEN booked_at IS NULL THEN 1 ELSE 0 END) AS walkins, SUM(CASE WHEN booked_at IS NOT NULL THEN 1 ELSE 0 END) AS bookings
          FROM tickets WHERE shop_id = ? AND day = ?`).bind(s.id, today).first<{ walkins: number | null; bookings: number | null }>()
    ]);
    out.push({
      id: s.id, slug: s.slug, name: s.name, plan: s.plan, allowance: s.text_allowance, topup: s.text_topup, used: used?.n ?? 0,
      concept: !!s.is_concept, paused: !!s.paused, createdAt: s.created_at, ownerEmail: s.owner_email, screens: s.screens, barbers: s.barbers,
      ...wordsOf(s),
      today: { walkins: todayCounts?.walkins ?? 0, bookings: todayCounts?.bookings ?? 0 },
      joinUrl: appUrl(c.env, `/s/${s.slug}`),
      // §8/§15: the shop's own sender name was refused in the last 30 days, so its texts go from TCF's sender.
      senderRefused: s.sender_refused > 0,
      // Texts the network didn't deliver in the last 30 days (Twilio delivery reports).
      undelivered: s.undelivered
    });
  }
  const requests = (await db.prepare(`SELECT e.type, e.created_at, e.data, s.name, s.slug FROM events e JOIN shops s ON s.id = e.shop_id
      WHERE ${TCF_EVENTS} AND e.type IN ('request_topup','request_pro') AND e.created_at >= ? ORDER BY e.created_at DESC LIMIT 30`)
    .bind(iso(now - 30 * DAY)).all<{ type: string; created_at: string; data: string | null; name: string; slug: string }>()).results;
  return {
    now, shops: out, plans: PLANS,
    requests: requests.map((r) => ({ kind: r.type === 'request_pro' ? 'pro' : 'topup', at: Date.parse(r.created_at), shop: r.name, slug: r.slug }))
  };
}

tcf.get('/api/tcf/shops', admin(async (c, now) => c.json(await shopList(c, now))));

// ── Pilot numbers (LAUNCH_PLAN step 8: the day-14 review) ────────────────────

const PERIODS = [7, 14, 30];

interface NumbersRow {
  walkins: number | null; from_home: number | null; walkins_served: number | null; walkins_left: number | null; walkin_no_shows: number | null;
  avg_wait: number | null; waits: number | null;
  bookings: number | null; booked_online: number | null; bookings_served: number | null; bookings_cancelled: number | null; booking_no_shows: number | null;
}

/** One shop's numbers over the last 7, 14 or 30 days (today included, shop time). Counts only: no names or numbers. */
tcf.get('/api/tcf/shops/:id/numbers', admin(async (c, now) => {
  const db = c.env.DB;
  const shop = await db.prepare('SELECT id, name, slug, timezone, created_at FROM shops WHERE id = ?').bind(c.req.param('id') ?? '')
    .first<{ id: string; name: string; slug: string; timezone: string | null; created_at: string }>();
  if (!shop) return fail(c, 404, 'not_found', 'That shop has gone.');
  const days = PERIODS.includes(Number(c.req.query('days'))) ? Number(c.req.query('days')) : 14;
  const tz = shop.timezone || 'Europe/London';
  const to = localDate(now, tz);
  const from = addDays(to, -(days - 1));
  const since = iso(localToEpoch(from, '00:00', tz));
  // A booking counts on its booked day, a walk-in on the day it joined (tickets.day), so future bookings aren't in yet.
  const [ticketsR, textsR, undeliveredR] = await db.batch([
    db.prepare(`SELECT
        SUM(booked_at IS NULL) AS walkins,
        SUM(booked_at IS NULL AND source = 'remote') AS from_home,
        SUM(booked_at IS NULL AND status = 'done') AS walkins_served,
        SUM(booked_at IS NULL AND status = 'left') AS walkins_left,
        SUM(booked_at IS NULL AND status = 'no_show') AS walkin_no_shows,
        AVG(CASE WHEN booked_at IS NULL AND seated_at IS NOT NULL THEN (julianday(seated_at) - julianday(joined_at)) * 1440 END) AS avg_wait,
        SUM(booked_at IS NULL AND seated_at IS NOT NULL) AS waits,
        SUM(booked_at IS NOT NULL) AS bookings,
        SUM(booked_at IS NOT NULL AND added_by = 'guest') AS booked_online,
        SUM(booked_at IS NOT NULL AND status = 'done') AS bookings_served,
        SUM(booked_at IS NOT NULL AND status = 'cancelled') AS bookings_cancelled,
        SUM(booked_at IS NOT NULL AND status = 'no_show') AS booking_no_shows
      FROM tickets WHERE shop_id = ? AND day >= ? AND day <= ?`).bind(shop.id, from, to),
    db.prepare(`SELECT COUNT(*) AS n FROM text_log WHERE shop_id = ? AND created_at >= ? AND ${COUNTED}`).bind(shop.id, since),
    db.prepare(`SELECT COUNT(*) AS n FROM events WHERE ${TCF_EVENTS} AND type = 'sms_undelivered' AND shop_id = ? AND created_at >= ?`).bind(shop.id, since)
  ]);
  const r = (ticketsR.results[0] ?? {}) as NumbersRow;
  const n = (v: number | null | undefined) => v ?? 0;
  const walkins = n(r.walkins);
  const bookings = n(r.bookings);
  return c.json({
    shop: { id: shop.id, name: shop.name, slug: shop.slug },
    days, from, to, periods: PERIODS,
    // The shop was set up part-way through the period: say so rather than show a short period as a full one.
    sinceSetUp: localDate(Date.parse(shop.created_at), tz) > from ? localDate(Date.parse(shop.created_at), tz) : null,
    walkins: {
      total: walkins, fromHome: n(r.from_home), atCounter: walkins - n(r.from_home),
      served: n(r.walkins_served), left: n(r.walkins_left), noShows: n(r.walkin_no_shows),
      avgWaitMinutes: n(r.waits) ? Math.round(r.avg_wait as number) : null
    },
    bookings: {
      total: bookings, online: n(r.booked_online), byStaff: bookings - n(r.booked_online),
      served: n(r.bookings_served), cancelled: n(r.bookings_cancelled), noShows: n(r.booking_no_shows)
    },
    texts: { sent: (textsR.results[0] as { n: number } | undefined)?.n ?? 0, undelivered: (undeliveredR.results[0] as { n: number } | undefined)?.n ?? 0 }
  });
}));

/** Create a shop with sensible defaults; the owner login and board PIN are shown once, then only their hashes are kept. */
tcf.post('/api/tcf/shops', admin(async (c, now) => {
  const db = c.env.DB;
  const b = await readJson(c);
  const name = cleanName(b.name, 60);
  if (name.length < 2) return fail(c, 400, 'invalid', 'Add the shop name.', { field: 'name' });
  const slug = String(b.slug ?? '').trim().toLowerCase();
  if (!/^[a-z0-9](?:[a-z0-9-]{1,38})[a-z0-9]$/.test(slug) || slug.includes('--')) {
    return fail(c, 400, 'invalid', 'The link name is 3–40 lowercase letters, numbers or dashes.', { field: 'slug' });
  }
  if (RESERVED.has(slug)) return fail(c, 400, 'invalid', 'That link name is reserved. Pick another.', { field: 'slug' });
  const email = String(b.ownerEmail ?? '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) return fail(c, 400, 'invalid', "That owner email doesn't look right.", { field: 'ownerEmail' });
  const plan = PLANS.includes(String(b.plan)) ? String(b.plan) : 'starter';
  const allowance = Number(b.allowance ?? 200);
  if (!Number.isInteger(allowance) || allowance < 0 || allowance > 100_000) return fail(c, 400, 'invalid', 'The text allowance should be a whole number.', { field: 'allowance' });
  const concept = !!b.concept;
  // The type of business sets the words clients see and the starter services. Left out: a barbershop, as before.
  if (b.kind !== undefined && !isKind(b.kind)) return fail(c, 400, 'invalid', 'Pick the type of business.', { field: 'kind' });
  const kind = isKind(b.kind) ? b.kind : 'barber';
  const k = KINDS[kind];
  if (await db.prepare('SELECT 1 FROM shops WHERE slug = ?').bind(slug).first()) return fail(c, 409, 'taken', 'That link name is already used.', { field: 'slug' });
  if (await db.prepare('SELECT 1 FROM owners WHERE email = ?').bind(email).first()) return fail(c, 409, 'taken', 'That email already owns a shop.', { field: 'ownerEmail' });

  const shopId = newId('shop');
  const password = randomCode(4, 'abcdefghjkmnpqrstuvwxyz') + '-' + randomCode(4, 'abcdefghjkmnpqrstuvwxyz23456789') + '-' + randomCode(4, 'abcdefghjkmnpqrstuvwxyz23456789');
  let pin = randomCode(6, '0123456789');
  while (/^(\d)\1{5}$/.test(pin) || pin === '123456') pin = randomCode(6, '0123456789');
  const [pwHash, pinHash] = await Promise.all([hashPassword(password), hashPassword(pin)]);
  const created = iso(now);
  const short = name.replace(/[^A-Za-z0-9 ]/g, '').split(' ').filter(Boolean)[0]?.slice(0, 11) || null;
  const stmts: D1PreparedStatement[] = [
    db.prepare(`INSERT INTO shops (id, slug, name, short_name, colour, plan, text_allowance, text_topup, hold_minutes, paused, bookings_on, first_free_on,
        book_days_ahead, book_notice_minutes, last_booking, board_pin_hash, display_key, timezone, is_concept, created_at, staff_word, seat_word)
        VALUES (?, ?, ?, ?, '#C9A96E', ?, ?, 0, 10, 0, 1, 1, 14, 30, NULL, ?, ?, 'Europe/London', ?, ?, ?, ?)`)
      .bind(shopId, slug, name, short, plan, allowance, pinHash, randomToken(24), concept ? 1 : 0, created, k.staff, k.seat),
    db.prepare('INSERT INTO owners (id, shop_id, email, password_hash, created_at) VALUES (?, ?, ?, ?, ?)').bind(newId('own'), shopId, email, pwHash, created),
    ...Object.entries(DEFAULT_HOURS).map(([wd, h]) => db.prepare('INSERT INTO hours (shop_id, weekday, opens, closes) VALUES (?, ?, ?, ?)').bind(shopId, Number(wd), h?.[0] ?? null, h?.[1] ?? null)),
    ...k.services.map(([n, m], i) => db.prepare('INSERT INTO services (id, shop_id, name, default_minutes, sort, active) VALUES (?, ?, ?, ?, ?, 1)').bind(newId('svc'), shopId, n, m, i)),
    db.prepare(`INSERT INTO barbers (id, shop_id, name, chair, working_days, active, takes_bookings, services) VALUES (?, ?, ?, 1, '1111110', 1, 1, NULL)`).bind(newId('brb'), shopId, `${cap(k.staff)} 1`),
    eventStmt(db, shopId, null, 'shop_created', { by: 'tcf', plan, allowance, concept, kind }, now)
  ];
  await db.batch(stmts);
  return c.json({
    ok: true,
    created: { slug, name, ownerEmail: email, password, pin, joinUrl: appUrl(c.env, `/s/${slug}`), adminUrl: appUrl(c.env, '/admin'), boardUrl: appUrl(c.env, `/s/${slug}/board`) },
    ...(await shopList(c, now))
  });
}));

tcf.post('/api/tcf/shops/:id', admin(async (c, now) => {
  const db = c.env.DB;
  const id = c.req.param('id') ?? '';
  const b = await readJson(c);
  const shop = await db.prepare('SELECT id, plan, text_allowance, is_concept FROM shops WHERE id = ?').bind(id).first<{ id: string; plan: string; text_allowance: number; is_concept: number }>();
  if (!shop) return fail(c, 404, 'not_found', 'That shop has gone.');
  const plan = b.plan === undefined ? shop.plan : String(b.plan);
  if (!PLANS.includes(plan)) return fail(c, 400, 'invalid', 'Pick a plan.');
  const allowance = b.allowance === undefined ? shop.text_allowance : Number(b.allowance);
  if (!Number.isInteger(allowance) || allowance < 0 || allowance > 100_000) return fail(c, 400, 'invalid', 'The text allowance should be a whole number.');
  const concept = b.concept === undefined ? !!shop.is_concept : !!b.concept;
  await db.batch([
    db.prepare('UPDATE shops SET plan = ?, text_allowance = ?, is_concept = ? WHERE id = ?').bind(plan, allowance, concept ? 1 : 0, id),
    eventStmt(db, id, null, 'plan_changed', { plan, allowance, concept, by: 'tcf' }, now)
  ]);
  await afterChange(c, id); // a bigger allowance sends any text that was waiting for it
  return c.json({ ok: true, toast: 'Saved.', ...(await shopList(c, now)) });
}));

/** Delete a shop and every row that belongs to it: the end of a salon's agreement (clauses 5.11 and 8.4).
 * TCF types the shop's link name to confirm. Nothing of the shop is kept; other shops are untouched. */
tcf.post('/api/tcf/shops/:id/delete', admin(async (c, now) => {
  const db = c.env.DB;
  const id = c.req.param('id') ?? '';
  const b = await readJson(c);
  const shop = await db.prepare('SELECT id, slug, name FROM shops WHERE id = ?').bind(id).first<{ id: string; slug: string; name: string }>();
  if (!shop) return fail(c, 404, 'not_found', 'That shop has gone.');
  if (String(b.confirm ?? '').trim().toLowerCase() !== shop.slug) {
    return fail(c, 400, 'invalid', `Type ${shop.slug} exactly to delete ${shop.name}.`, { field: 'confirm' });
  }
  await db.batch([
    db.prepare('DELETE FROM pair_codes WHERE screen_id IN (SELECT id FROM screens WHERE shop_id = ?)').bind(id),
    ...SHOP_TABLES.map((t) => db.prepare(`DELETE FROM ${t} WHERE shop_id = ?`).bind(id)),
    // Rate-limit keys hold a phone number or IP with the shop id inside (join:phone:<shop>:<phone>); they'd expire in 2 days anyway.
    db.prepare("DELETE FROM rate_limits WHERE instr(key, ':' || ?1 || ':') > 0 OR substr(key, -length(':' || ?1)) = ':' || ?1").bind(id),
    db.prepare('DELETE FROM shops WHERE id = ?').bind(id)
  ]);
  return c.json({ ok: true, toast: `${shop.name} and all its data are deleted.`, ...(await shopList(c, now)) });
}));


/** Top-ups are extra texts on top of the monthly allowance. They don't reset on the 1st; they're used once the month's allowance runs out. */
tcf.post('/api/tcf/shops/:id/topup', admin(async (c, now) => {
  const db = c.env.DB;
  const id = c.req.param('id') ?? '';
  const b = await readJson(c);
  const texts = Number(b.texts ?? 200);
  if (!Number.isInteger(texts) || texts < 1 || texts > 10_000) return fail(c, 400, 'invalid', 'Top up between 1 and 10,000 texts.');
  const r = await db.prepare('UPDATE shops SET text_topup = text_topup + ? WHERE id = ?').bind(texts, id).run();
  if (!(r.meta.changes ?? 0)) return fail(c, 404, 'not_found', 'That shop has gone.');
  await eventStmt(db, id, null, 'topup', { texts, by: 'tcf' }, now).run();
  await afterChange(c, id); // texts that were due but blocked go out now
  return c.json({ ok: true, toast: `Added ${texts} texts.`, ...(await shopList(c, now)) });
}));

tcf.post('/api/tcf/shops/:id/reset-owner', admin(async (c, now) => {
  const db = c.env.DB;
  const id = c.req.param('id') ?? '';
  const password = randomCode(4, 'abcdefghjkmnpqrstuvwxyz') + '-' + randomCode(4, 'abcdefghjkmnpqrstuvwxyz23456789') + '-' + randomCode(4, 'abcdefghjkmnpqrstuvwxyz23456789');
  const r = await db.prepare('UPDATE owners SET password_hash = ? WHERE shop_id = ? RETURNING email').bind(await hashPassword(password), id).first<{ email: string }>();
  if (!r) return fail(c, 404, 'not_found', 'That shop has no owner login.');
  await eventStmt(db, id, null, 'owner_password_reset', { by: 'tcf' }, now).run();
  return c.json({ ok: true, reset: { email: r.email, password } });
}));

/** Daily Worker requests from Cloudflare's analytics (optional: needs CF_ACCOUNT_ID and an Account Analytics read token). */
tcf.get('/api/tcf/usage', admin(async (c, now) => {
  if (!c.env.CF_ACCOUNT_ID || !c.env.CF_ANALYTICS_TOKEN) {
    return c.json({ configured: false, days: [], freeLimit: 100_000 });
  }
  const query = `query ($account: String!, $start: Time!, $end: Time!) { viewer { accounts(filter: { accountTag: $account }) {
    workersInvocationsAdaptive(limit: 1000, filter: { scriptName: "chairline", datetime_geq: $start, datetime_leq: $end }) {
      sum { requests errors } dimensions { date } } } } }`;
  try {
    const res = await fetch('https://api.cloudflare.com/client/v4/graphql', {
      method: 'POST',
      headers: { authorization: `Bearer ${c.env.CF_ANALYTICS_TOKEN}`, 'content-type': 'application/json' },
      body: JSON.stringify({ query, variables: { account: c.env.CF_ACCOUNT_ID, start: iso(now - 7 * 86_400_000), end: iso(now) } }),
      signal: AbortSignal.timeout(8000)
    });
    const data = (await res.json()) as { data?: { viewer?: { accounts?: { workersInvocationsAdaptive?: { sum: { requests: number; errors: number }; dimensions: { date: string } }[] }[] } }; errors?: { message: string }[] };
    if (!res.ok || data.errors?.length) return c.json({ configured: true, error: data.errors?.[0]?.message ?? `HTTP ${res.status}`, days: [], freeLimit: 100_000 });
    const byDay = new Map<string, { requests: number; errors: number }>();
    for (const r of data.data?.viewer?.accounts?.[0]?.workersInvocationsAdaptive ?? []) {
      const d = byDay.get(r.dimensions.date) ?? { requests: 0, errors: 0 };
      d.requests += r.sum.requests; d.errors += r.sum.errors;
      byDay.set(r.dimensions.date, d);
    }
    return c.json({ configured: true, days: [...byDay].sort().map(([date, v]) => ({ date, ...v })), freeLimit: 100_000 });
  } catch (e) {
    return c.json({ configured: true, error: String((e as Error).message ?? e), days: [], freeLimit: 100_000 });
  }
}));

/**
 * The go-live checklist on /tcf: what's connected and what's missing. Only yes/no facts and shapes ("looks like a
 * Twilio Account SID") ever leave the server, never a secret's value. APP_DOMAIN and TCF_CONTACT_URL are plain vars
 * (they appear in every text and page anyway), so they're shown as they are.
 */
tcf.get('/api/tcf/setup', admin(async (c) => {
  const e = c.env;
  const domain = (e.APP_DOMAIN ?? '').trim();
  const shape = (v: string | undefined, re: RegExp) => (!v ? 'missing' : re.test(v.trim()) ? 'ok' : 'check');
  const row = await e.DB.prepare('SELECT COUNT(*) AS shops, COALESCE(SUM(is_concept), 0) AS concept FROM shops').first<{ shops: number; concept: number }>();
  return c.json({
    appDomain: domain,
    appDomainLive: !!domain && !/^(localhost|127\.|0\.0\.0\.0|\[::1\])/.test(domain),
    sessionSecret: (e.SESSION_SECRET ?? '').length >= 32,
    tcfLogin: true,
    smsProvider: e.SMS_PROVIDER === 'twilio' ? 'twilio' : 'fake',
    twilioSid: shape(e.TWILIO_ACCOUNT_SID, /^AC[0-9a-f]{32}$/i),
    twilioToken: shape(e.TWILIO_AUTH_TOKEN, /^[0-9a-f]{32}$/i),
    messagingService: shape(e.TWILIO_MESSAGING_SERVICE_SID, /^MG[0-9a-f]{32}$/i),
    testPhones: allowlist(e).size,
    testPhonesIgnored: (e.TEST_PHONE_ALLOWLIST ?? '').split(',').filter((p) => p.trim()).length - allowlist(e).size,
    contactUrl: e.TCF_CONTACT_URL ?? null,
    analytics: !!e.CF_ACCOUNT_ID && !!e.CF_ANALYTICS_TOKEN,
    shops: row?.shops ?? 0,
    conceptShops: row?.concept ?? 0,
    operator: {
      name: !!(e.OPERATOR_NAME ?? '').trim(),
      address: !!(e.OPERATOR_ADDRESS ?? '').trim(),
      email: !(e.OPERATOR_EMAIL ?? '').trim() ? 'missing' : EMAIL_RE.test(e.OPERATOR_EMAIL!.trim()) ? 'ok' : 'check',
      tradingAs: (e.OPERATOR_TRADING_AS ?? '').trim() || null
    }
  });
}));
