// Owner settings (BUILD_SPEC §6, §10). One owner per shop; the shop always comes from the session, never from
// the URL, so an owner can only ever read or change their own shop. Every write is validated, shop-scoped, and
// leaves an events row.
import { Hono } from 'hono';
import { getShopById, getShopBySlug } from '../data/context.ts';
import type { BarberRow, ServiceRow, ShopRow } from '../data/rows.ts';
import { barberServices, worksOnWeekday } from '../data/rows.ts';
import { eventStmt, rateClear, rateCount, rateHit } from '../data/writes.ts';
import { fromB64url, hashPassword, newId, randomToken, verifyPassword } from '../lib/crypto.ts';
import { accentPair, dayLong, dayMid, hm, isHexColour } from '../lib/format.ts';
import { addDays, fromIso, isDateStr, isHHMM, iso, localDate, monthStart, weekdayOf } from '../lib/time.ts';
import { appUrl, cleanName, clientIp, fail, nowOf, readJson } from './util.ts';
import type { AppEnv, C } from './util.ts';
import { clearOwnerCookie, issueOwnerCookie, ownerSession } from './auth.ts';
import type { OwnerSession } from './auth.ts';
import { listScreens } from './tv.ts';
import { textsUsedThisMonth } from '../sms/texts.ts';
import { isSeatWord, isStaffWord, plural, wordsOf } from '../lib/words.ts';

export const owner = new Hono<AppEnv>();

const LOGIN_TRIES = 10;
const LOGIN_LOCK_SECONDS = 15 * 60;
const MARK_MAX_BYTES = 500 * 1024;
export const BOOK_AHEAD = [7, 14, 28];
export const NOTICE = [0, 15, 30, 60, 120];
export const HOLD = [5, 10, 15];
export const COLOUR_PRESETS = ['#C9A96E', '#7A2E2E', '#1F3A5F', '#ECE8DF'];
// A dummy hash so a login for an unknown email takes as long as one for a real owner.
const DUMMY_HASH = 'pbkdf2$210000$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

// ── Texts used this month (resets on the 1st, UK time) ──────────────────────

export { textsUsedThisMonth };

// ── Login ────────────────────────────────────────────────────────────────────

owner.post('/api/owner/login', async (c) => {
  const now = nowOf(c);
  const key = `ownerlogin:${clientIp(c)}`;
  if ((await rateCount(c.env.DB, key, LOGIN_LOCK_SECONDS, now)) >= LOGIN_TRIES) {
    return fail(c, 423, 'locked', 'Too many tries. Try again in 15 minutes.');
  }
  const body = await readJson(c);
  const email = String(body.email ?? '').trim().toLowerCase().slice(0, 200);
  const password = String(body.password ?? '').slice(0, 200);
  const row = email ? await c.env.DB.prepare('SELECT id, shop_id, password_hash FROM owners WHERE email = ?')
    .bind(email).first<{ id: string; shop_id: string; password_hash: string }>() : null;
  const ok = await verifyPassword(password, row?.password_hash ?? DUMMY_HASH);
  if (!row || !ok) {
    await rateHit(c.env.DB, key, 1_000_000, LOGIN_LOCK_SECONDS, now);
    return fail(c, 401, 'wrong', "That email and password don't match.");
  }
  await rateClear(c.env.DB, key);
  await issueOwnerCookie(c, row, now);
  await eventStmt(c.env.DB, row.shop_id, null, 'owner_login', { ip: clientIp(c).slice(0, 64) }, now).run();
  return c.json({ ok: true });
});

owner.post('/api/owner/logout', (c) => {
  clearOwnerCookie(c);
  return c.json({ ok: true });
});

type Handler = (c: C, shop: ShopRow, me: OwnerSession, now: number) => Promise<Response>;
function signedIn(h: Handler) {
  return async (c: C) => {
    const now = nowOf(c);
    const me = await ownerSession(c, now);
    const shop = me ? await getShopById(c.env.DB, me.shopId) : null;
    if (!me || !shop) return fail(c, 401, 'auth', 'Sign in to change your settings.');
    return h(c, shop, me, now);
  };
}

// ── Read everything the settings page shows ─────────────────────────────────

export async function settingsView(c: C, shop: ShopRow, me: OwnerSession, now: number) {
  const db = c.env.DB;
  const tz = shop.timezone || 'Europe/London';
  const today = localDate(now, tz);
  const [hours, closures, barbers, services, averages, used, screens] = await Promise.all([
    db.prepare('SELECT weekday, opens, closes FROM hours WHERE shop_id = ?').bind(shop.id).all<{ weekday: number; opens: string | null; closes: string | null }>(),
    db.prepare('SELECT date FROM closures WHERE shop_id = ? AND date >= ? ORDER BY date').bind(shop.id, today).all<{ date: string }>(),
    db.prepare('SELECT * FROM barbers WHERE shop_id = ? ORDER BY active DESC, chair, name').bind(shop.id).all<BarberRow>(),
    db.prepare('SELECT * FROM services WHERE shop_id = ? ORDER BY active DESC, sort, name').bind(shop.id).all<ServiceRow>(),
    db.prepare('SELECT barber_id, service_id, minutes FROM averages WHERE shop_id = ?').bind(shop.id).all<{ barber_id: string; service_id: string; minutes: number }>(),
    textsUsedThisMonth(db, shop.id, now, tz),
    listScreens(db, shop.id)
  ]);
  const wd = weekdayOf(today);
  const accent = accentPair(shop.colour);
  return {
    now, today, tz,
    owner: { email: me.email },
    shop: {
      slug: shop.slug, name: shop.name, short: shop.short_name ?? '', colour: shop.colour || '#C9A96E', accent: accent.dark,
      reviewUrl: shop.review_url ?? '', mark: shop.has_mark ? `/api/s/${shop.slug}/mark?v=${Date.now() % 100000}` : null,
      initial: (shop.name || '?').trim().charAt(0).toUpperCase(), plan: shop.plan, concept: !!shop.is_concept,
      holdMinutes: shop.hold_minutes, bookingsOn: !!shop.bookings_on, firstFreeOn: !!shop.first_free_on,
      bookDaysAhead: shop.book_days_ahead, bookNoticeMinutes: shop.book_notice_minutes, lastBooking: shop.last_booking,
      paused: !!shop.paused, ...wordsOf(shop),
      joinUrl: appUrl(c.env, `/s/${shop.slug}`), tvUrl: appUrl(c.env, '/tv'),
      backupTvUrl: appUrl(c.env, `/s/${shop.slug}/tv/${shop.display_key}`)
    },
    texts: { allowance: shop.text_allowance, topup: shop.text_topup, used },
    hours: [1, 2, 3, 4, 5, 6, 0].map((w) => {
      const h = hours.results.find((x) => x.weekday === w);
      return { weekday: w, opens: h?.opens ?? null, closes: h?.closes ?? null };
    }),
    closures: closures.results.map((r) => r.date),
    barbers: barbers.results.map((b) => {
      const onBreak = !!b.break_until && (fromIso(b.break_until) ?? 0) > now;
      return {
        id: b.id, name: b.name, chair: b.chair, workingDays: b.working_days && /^[01]{7}$/.test(b.working_days) ? b.working_days : '1111110',
        active: !!b.active, takesBookings: !!b.takes_bookings, services: barberServices(b),
        today: !b.active ? 'Removed' : onBreak ? 'On break' : worksOnWeekday(b.working_days, wd) ? 'Working' : 'Off today',
        averages: Object.fromEntries(averages.results.filter((a) => a.barber_id === b.id).map((a) => [a.service_id, a.minutes]))
      };
    }),
    services: services.results.map((s) => ({ id: s.id, name: s.name, minutes: s.default_minutes, active: !!s.active })),
    screens,
    contact: c.env.TCF_CONTACT_URL || null,
    presets: COLOUR_PRESETS
  };
}

owner.get('/api/owner/settings', signedIn(async (c, shop, me, now) => c.json(await settingsView(c, shop, me, now))));

// ── Save (the Save button: identity, hours, closures, chairs & services, bookings, hold) ─────────────────

class Invalid extends Error {
  constructor(message: string, public field: string) { super(message); }
}

const bool = (v: unknown) => v === true || v === 1 || v === '1';
const int = (v: unknown) => (typeof v === 'number' ? v : Number(v));
const hhmmMin = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5));

owner.post('/api/owner/settings', signedIn(async (c, shop, me, now) => {
  const db = c.env.DB;
  const b = await readJson(c);
  const tz = shop.timezone || 'Europe/London';
  const today = localDate(now, tz);
  try {
    // Identity
    const name = cleanName(b.name, 60);
    if (name.length < 2) throw new Invalid('Add the shop name.', 'name');
    const short = String(b.short ?? '').trim();
    if (short && !/^(?=.*[A-Za-z])[A-Za-z0-9 ]{1,11}$/.test(short)) throw new Invalid('The name on texts can be up to 11 letters or numbers.', 'short');
    const colour = String(b.colour ?? '');
    if (!isHexColour(colour)) throw new Invalid('Pick a house colour.', 'colour');
    const reviewUrl = String(b.reviewUrl ?? '').trim();
    if (reviewUrl) {
      let ok = false;
      try { ok = new URL(reviewUrl).protocol === 'https:' && reviewUrl.length <= 300; } catch { ok = false; }
      if (!ok) throw new Invalid('The review link should start with https://', 'reviewUrl');
    }
    // The salon's words (src/lib/words.ts). Left out of the request: kept as they are.
    const cur = wordsOf(shop);
    if (b.staff !== undefined && !isStaffWord(b.staff)) throw new Invalid('Pick what your team are called.', 'staff');
    if (b.seat !== undefined && !isSeatWord(b.seat)) throw new Invalid('Pick where clients sit.', 'seat');
    const staffWord = b.staff === undefined ? cur.staff : (b.staff as string);
    const seatWord = b.seat === undefined ? cur.seat : (b.seat as string);

    // Hours
    const hoursIn = Array.isArray(b.hours) ? (b.hours as Record<string, unknown>[]) : [];
    const hours = new Map<number, { opens: string | null; closes: string | null }>();
    for (const h of hoursIn) {
      const w = int(h.weekday);
      if (!Number.isInteger(w) || w < 0 || w > 6) throw new Invalid('Check the opening hours.', 'hours');
      const opens = h.opens == null || h.opens === '' ? null : String(h.opens);
      const closes = h.closes == null || h.closes === '' ? null : String(h.closes);
      if ((opens == null) !== (closes == null)) throw new Invalid('Give both an opening and a closing time, or mark the day closed.', 'hours');
      if (opens != null && (!isHHMM(opens) || !isHHMM(closes) || hhmmMin(opens) >= hhmmMin(closes as string))) {
        throw new Invalid('Closing time must be after opening time.', 'hours');
      }
      hours.set(w, { opens, closes });
    }
    if (hours.size !== 7) throw new Invalid('Check the opening hours.', 'hours');

    // Closures (holidays): future dates only
    const closures = [...new Set((Array.isArray(b.closures) ? b.closures : []).map(String))].filter((d) => isDateStr(d) && d >= today).sort();
    if (closures.length > 100) throw new Invalid('That is a lot of closed days. Keep it under 100.', 'closures');
    if (closures.some((d) => d > addDays(today, 730))) throw new Invalid('Closed days can be up to two years ahead.', 'closures');

    // Bookings and board
    const bookDaysAhead = int(b.bookDaysAhead);
    if (!BOOK_AHEAD.includes(bookDaysAhead)) throw new Invalid('Pick how far ahead guests can book.', 'bookDaysAhead');
    const notice = int(b.bookNoticeMinutes);
    if (!NOTICE.includes(notice)) throw new Invalid('Pick the minimum notice.', 'bookNoticeMinutes');
    const lastBooking = b.lastBooking == null || b.lastBooking === '' ? null : String(b.lastBooking);
    if (lastBooking != null && (!isHHMM(lastBooking) || hhmmMin(lastBooking) % 15 !== 0)) throw new Invalid('The last booking time goes in 15-minute steps.', 'lastBooking');
    const hold = int(b.holdMinutes);
    if (!HOLD.includes(hold)) throw new Invalid('Pick how long to hold a called place.', 'holdMinutes');

    // Services
    const svcRows = (await db.prepare('SELECT * FROM services WHERE shop_id = ?').bind(shop.id).all<ServiceRow>()).results;
    const svcIn = Array.isArray(b.services) ? (b.services as Record<string, unknown>[]) : [];
    const services = svcIn.map((s, i) => {
      const row = svcRows.find((r) => r.id === s.id);
      if (!row) throw new Invalid('A service has changed. Reload the page.', 'services');
      const sname = cleanName(s.name, 30);
      if (!sname) throw new Invalid('Every service needs a name.', 'services');
      const minutes = int(s.minutes);
      if (!Number.isInteger(minutes) || minutes < 5 || minutes > 240) throw new Invalid(`${sname}: give the usual time in minutes (5–240).`, 'services');
      return { id: row.id, name: sname, minutes, active: bool(s.active), sort: i };
    });
    if (services.length !== svcRows.length) throw new Invalid('A service has changed. Reload the page.', 'services');
    const activeSvc = services.filter((s) => s.active).map((s) => s.id);
    if (!activeSvc.length) throw new Invalid('Keep at least one service.', 'services');

    // Barbers
    const brbRows = (await db.prepare('SELECT * FROM barbers WHERE shop_id = ?').bind(shop.id).all<BarberRow>()).results;
    const brbIn = Array.isArray(b.barbers) ? (b.barbers as Record<string, unknown>[]) : [];
    const barbers = brbIn.map((x) => {
      const row = brbRows.find((r) => r.id === x.id);
      if (!row) throw new Invalid(`A ${cur.staff} has changed. Reload the page.`, 'barbers');
      const bname = cleanName(x.name, 30);
      if (!bname) throw new Invalid(`Every ${cur.staff} needs a name.`, 'barbers');
      const chair = int(x.chair);
      if (!Number.isInteger(chair) || chair < 1 || chair > 30) throw new Invalid(`${bname}: the ${cur.seat} number should be 1–30.`, 'barbers');
      const days = String(x.workingDays ?? '');
      if (!/^[01]{7}$/.test(days)) throw new Invalid(`${bname}: check the working days.`, 'barbers');
      let svcs: string[] | null = null;
      if (Array.isArray(x.services)) {
        const ticked = (x.services as unknown[]).map(String).filter((id) => services.some((s) => s.id === id));
        if (!ticked.some((id) => activeSvc.includes(id)) && bool(x.active)) throw new Invalid(`${bname} needs at least one service.`, 'barbers');
        svcs = activeSvc.every((id) => ticked.includes(id)) ? null : ticked;
      }
      return { id: row.id, name: bname, chair, days, active: bool(x.active), takes: bool(x.takesBookings), services: svcs };
    });
    if (barbers.length !== brbRows.length) throw new Invalid(`A ${cur.staff} has changed. Reload the page.`, 'barbers');
    const active = barbers.filter((x) => x.active);
    if (!active.length) throw new Invalid(`Keep at least one ${cur.staff}.`, 'barbers');
    const chairs = active.map((x) => x.chair);
    if (new Set(chairs).size !== chairs.length) throw new Invalid(`Two ${plural(cur.staff)} have the same ${cur.seat} number.`, 'barbers');
    // Removing a barber or stopping their bookings must not strand upcoming bookings.
    for (const x of barbers.filter((y) => !y.active || !y.takes)) {
      const n = (await db.prepare(`SELECT COUNT(*) AS n FROM tickets WHERE shop_id = ? AND barber_pref = ? AND booked_at IS NOT NULL
          AND status IN ('booked','called') AND booked_at >= ?`).bind(shop.id, x.id, iso(now - 60 * 60_000)).first<{ n: number }>())?.n ?? 0;
      if (n > 0) {
        throw new Invalid(`${x.name} has ${n} booking${n === 1 ? '' : 's'} coming up. Cancel ${n === 1 ? 'it' : 'them'} on the board first, or keep ${x.name} taking bookings.`, 'barbers');
      }
    }
    // Nor must closing a day, changing a barber's days or services: the board couldn't call or seat those guests.
    const upcoming = (await db.prepare(`SELECT name, barber_pref, service_id, booked_at FROM tickets WHERE shop_id = ? AND booked_at IS NOT NULL
        AND status IN ('booked','called') AND booked_at >= ? ORDER BY booked_at`).bind(shop.id, iso(now - 60 * 60_000))
      .all<{ name: string; barber_pref: string | null; service_id: string; booked_at: string }>()).results;
    const stranded = upcoming.flatMap((t) => {
      const x = barbers.find((y) => y.id === t.barber_pref);
      if (!x) return [];
      const at = fromIso(t.booked_at) as number;
      const date = localDate(at, tz);
      const wd = weekdayOf(date);
      const why = closures.includes(date) ? 'field:closures'
        : !hours.get(wd)?.opens ? 'field:hours'
        : !worksOnWeekday(x.days, wd) ? 'field:barbers'
        : !activeSvc.includes(t.service_id) ? 'field:services'
        : x.services && !x.services.includes(t.service_id) ? 'field:barbers'
        : null;
      return why ? [{ barber: x.name, at, date, field: why.slice(6) }] : [];
    });
    if (stranded.length) {
      const f = stranded[0];
      const when = `${hm(f.at, tz)} on ${dayMid(f.date)} ${dayLong(f.date).split(' ').at(-1)}`;
      throw new Invalid(stranded.length === 1
        ? `${f.barber} has a booking at ${when} that this change would leave stranded. Cancel it on the board first, or undo the change.`
        : `${stranded.length} bookings fall on days or services this change removes (the first is ${f.barber}'s at ${when}). Cancel them on the board first, or undo the change.`,
      f.field);
    }

    const stmts: D1PreparedStatement[] = [
      db.prepare(`UPDATE shops SET name = ?, short_name = ?, colour = ?, review_url = ?, bookings_on = ?, first_free_on = ?,
          book_days_ahead = ?, book_notice_minutes = ?, last_booking = ?, hold_minutes = ?, staff_word = ?, seat_word = ? WHERE id = ?`)
        .bind(name, short || null, colour.toUpperCase(), reviewUrl || null, bool(b.bookingsOn) ? 1 : 0, bool(b.firstFreeOn) ? 1 : 0,
          bookDaysAhead, notice, lastBooking, hold, staffWord, seatWord, shop.id),
      db.prepare('DELETE FROM hours WHERE shop_id = ?').bind(shop.id),
      ...[...hours].map(([w, h]) => db.prepare('INSERT INTO hours (shop_id, weekday, opens, closes) VALUES (?, ?, ?, ?)').bind(shop.id, w, h.opens, h.closes)),
      db.prepare('DELETE FROM closures WHERE shop_id = ? AND date >= ?').bind(shop.id, today),
      ...closures.map((d) => db.prepare('INSERT INTO closures (shop_id, date) VALUES (?, ?)').bind(shop.id, d)),
      ...services.map((s) => db.prepare('UPDATE services SET name = ?, default_minutes = ?, active = ?, sort = ? WHERE id = ? AND shop_id = ?')
        .bind(s.name, s.minutes, s.active ? 1 : 0, s.sort, s.id, shop.id)),
      ...barbers.map((x) => db.prepare('UPDATE barbers SET name = ?, chair = ?, working_days = ?, active = ?, takes_bookings = ?, services = ? WHERE id = ? AND shop_id = ?')
        .bind(x.name, x.chair, x.days, x.active ? 1 : 0, x.takes ? 1 : 0, x.services ? JSON.stringify(x.services) : null, x.id, shop.id)),
      eventStmt(db, shop.id, null, 'settings_saved', { by: me.ownerId }, now)
    ];
    await db.batch(stmts);
  } catch (e) {
    if (e instanceof Invalid) return fail(c, 400, 'invalid', e.message, { field: e.field });
    throw e;
  }
  const fresh = (await getShopById(db, shop.id)) as ShopRow;
  return c.json({ ok: true, toast: 'Saved. Every screen updates within a few seconds.', view: await settingsView(c, fresh, me, now) });
}));

// ── Immediate actions ────────────────────────────────────────────────────────

async function respond(c: C, shopId: string, me: OwnerSession, now: number, toast: string, extra: Record<string, unknown> = {}) {
  const shop = (await getShopById(c.env.DB, shopId)) as ShopRow;
  return c.json({ ok: true, toast, ...extra, view: await settingsView(c, shop, me, now) });
}

owner.post('/api/owner/barbers', signedIn(async (c, shop, me, now) => {
  const db = c.env.DB;
  const b = await readJson(c);
  const name = cleanName(b.name, 30);
  if (!name) return fail(c, 400, 'invalid', 'Add their name.', { field: 'newBarber' });
  const count = (await db.prepare('SELECT COUNT(*) AS n FROM barbers WHERE shop_id = ?').bind(shop.id).first<{ n: number }>())?.n ?? 0;
  if (count >= 30) return fail(c, 400, 'invalid', 'A shop can have up to 30 barbers.', { field: 'newBarber' });
  const top = (await db.prepare('SELECT MAX(chair) AS m FROM barbers WHERE shop_id = ? AND active = 1').bind(shop.id).first<{ m: number | null }>())?.m ?? 0;
  const id = newId('brb');
  await db.batch([
    db.prepare(`INSERT INTO barbers (id, shop_id, name, chair, working_days, active, takes_bookings, services) VALUES (?, ?, ?, ?, '1111110', 1, 1, NULL)`)
      .bind(id, shop.id, name, Math.min(30, top + 1)),
    eventStmt(db, shop.id, null, 'barber_added', { barber: id, name }, now)
  ]);
  return respond(c, shop.id, me, now, `${name} added. Set their days and services, then Save.`);
}));

owner.post('/api/owner/services', signedIn(async (c, shop, me, now) => {
  const db = c.env.DB;
  const b = await readJson(c);
  const name = cleanName(b.name, 30);
  const minutes = int(b.minutes);
  if (!name) return fail(c, 400, 'invalid', 'Add the service name.', { field: 'newService' });
  if (!Number.isInteger(minutes) || minutes < 5 || minutes > 240) return fail(c, 400, 'invalid', 'Give the usual time in minutes (5–240).', { field: 'newService' });
  const count = (await db.prepare('SELECT COUNT(*) AS n, MAX(sort) AS m FROM services WHERE shop_id = ?').bind(shop.id).first<{ n: number; m: number | null }>());
  if ((count?.n ?? 0) >= 30) return fail(c, 400, 'invalid', 'A shop can have up to 30 services.', { field: 'newService' });
  const id = newId('svc');
  await db.batch([
    db.prepare('INSERT INTO services (id, shop_id, name, default_minutes, sort, active) VALUES (?, ?, ?, ?, ?, 1)').bind(id, shop.id, name, minutes, (count?.m ?? 0) + 1),
    eventStmt(db, shop.id, null, 'service_added', { service: id, name }, now)
  ]);
  return respond(c, shop.id, me, now, `${name} added. Every ${wordsOf(shop).staff} does it until you untick them.`);
}));

owner.post('/api/owner/averages/reset', signedIn(async (c, shop, me, now) => {
  const db = c.env.DB;
  const b = await readJson(c);
  const barberId = String(b.barberId ?? '');
  const serviceId = String(b.serviceId ?? '');
  const r = await db.prepare('DELETE FROM averages WHERE shop_id = ? AND barber_id = ? AND service_id = ?').bind(shop.id, barberId, serviceId).run();
  if (!(r.meta.changes ?? 0)) return fail(c, 404, 'not_found', 'Nothing to reset.');
  await eventStmt(db, shop.id, null, 'average_reset', { barberId, serviceId }, now).run();
  return respond(c, shop.id, me, now, 'Back to the default time. It learns again from the next Finished.');
}));

owner.post('/api/owner/pin', signedIn(async (c, shop, me, now) => {
  const b = await readJson(c);
  const pin = String(b.pin ?? '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(pin)) return fail(c, 400, 'invalid', 'The PIN is 6 numbers.', { field: 'pin' });
  if (/^(\d)\1{5}$/.test(pin) || pin === '123456' || pin === '654321') return fail(c, 400, 'invalid', 'Pick a PIN that is harder to guess.', { field: 'pin' });
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE shops SET board_pin_hash = ? WHERE id = ?').bind(await hashPassword(pin), shop.id),
    eventStmt(c.env.DB, shop.id, null, 'pin_changed', { by: me.ownerId }, now)
  ]);
  return respond(c, shop.id, me, now, 'PIN changed. Board devices sign in again with the new PIN.');
}));

owner.post('/api/owner/display-key', signedIn(async (c, shop, me, now) => {
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE shops SET display_key = ? WHERE id = ?').bind(randomToken(24), shop.id),
    eventStmt(c.env.DB, shop.id, null, 'display_key_rotated', { by: me.ownerId }, now)
  ]);
  return respond(c, shop.id, me, now, 'New backup TV link made. The old link stops working now.');
}));

owner.post('/api/owner/request', signedIn(async (c, shop, me, now) => {
  const b = await readJson(c);
  const kind = b.kind === 'pro' ? 'pro' : 'topup';
  // Max 5 requests a day, so a stuck button can't flood TCF.
  if (!(await rateHit(c.env.DB, `ownerreq:${shop.id}`, 5, 86_400, now))) return fail(c, 429, 'slow', 'TCF already has your request. They will be in touch.');
  await eventStmt(c.env.DB, shop.id, null, kind === 'pro' ? 'request_pro' : 'request_topup', { by: me.email }, now).run();
  const text = kind === 'pro' ? `${shop.name} (${shop.slug}) would like to move to Chairline Pro.` : `${shop.name} (${shop.slug}) would like to add 200 texts (£15).`;
  const contact = c.env.TCF_CONTACT_URL ? withText(c.env.TCF_CONTACT_URL, text) : null;
  return c.json({ ok: true, toast: 'Request sent to TCF. They will be in touch.', contact });
}));

function withText(url: string, text: string): string {
  try {
    const u = new URL(url);
    if (u.hostname === 'wa.me' || u.hostname.endsWith('whatsapp.com')) { u.searchParams.set('text', text); return u.toString(); }
    if (u.protocol === 'mailto:') return `${url}${url.includes('?') ? '&' : '?'}subject=${encodeURIComponent('Chairline')}&body=${encodeURIComponent(text)}`;
    return u.toString();
  } catch { return url; }
}

// ── Mark (logo): PNG or SVG up to 500 KB ─────────────────────────────────────

/** Rejects SVGs that could run code if opened directly (they're also served with a sandboxing CSP). */
export function safeSvg(svg: string): boolean {
  if (!/<svg[\s>]/i.test(svg)) return false;
  return !/<script|<foreignObject|<iframe|<embed|<object|\bon[a-z]+\s*=|javascript:|data:text\/html|<!ENTITY|\bhref\s*=\s*(?!["']?#)/i.test(svg);
}

owner.post('/api/owner/mark', signedIn(async (c, shop, me, now) => {
  const b = await readJson(c);
  if (b.remove) {
    await c.env.DB.batch([
      c.env.DB.prepare('UPDATE shops SET mark_url = NULL WHERE id = ?').bind(shop.id),
      eventStmt(c.env.DB, shop.id, null, 'mark_removed', null, now)
    ]);
    return respond(c, shop.id, me, now, 'Mark removed. Screens show the first letter.');
  }
  const m = /^data:(image\/png|image\/svg\+xml);base64,([A-Za-z0-9+/=_-]+)$/.exec(String(b.dataUrl ?? ''));
  if (!m) return fail(c, 400, 'invalid', 'Upload a PNG or SVG file.', { field: 'mark' });
  let bytes: Uint8Array;
  try { bytes = fromB64url(m[2].replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')); } catch { return fail(c, 400, 'invalid', 'Upload a PNG or SVG file.', { field: 'mark' }); }
  if (bytes.length > MARK_MAX_BYTES) return fail(c, 400, 'invalid', 'That file is over 500 KB. Try a smaller one.', { field: 'mark' });
  if (m[1] === 'image/png') {
    const sig = [137, 80, 78, 71, 13, 10, 26, 10];
    if (!sig.every((v, i) => bytes[i] === v)) return fail(c, 400, 'invalid', "That file isn't a PNG.", { field: 'mark' });
  } else if (!safeSvg(new TextDecoder().decode(bytes))) {
    return fail(c, 400, 'invalid', "That SVG can't be used. Export it again as a plain SVG or a PNG.", { field: 'mark' });
  }
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE shops SET mark_url = ? WHERE id = ?').bind(`data:${m[1]};base64,${m[2]}`, shop.id),
    eventStmt(c.env.DB, shop.id, null, 'mark_changed', { type: m[1], bytes: bytes.length }, now)
  ]);
  return respond(c, shop.id, me, now, 'Mark updated on every screen.');
}));

/** The shop's mark, served from the database with a sandboxing CSP (an SVG can never run script here). */
owner.get('/api/s/:shop/mark', async (c) => {
  const shop = await getShopBySlug(c.env.DB, c.req.param('shop'));
  if (!shop || !shop.has_mark) return fail(c, 404, 'not_found', 'No mark.');
  const row = await c.env.DB.prepare('SELECT mark_url FROM shops WHERE id = ?').bind(shop.id).first<{ mark_url: string | null }>();
  const m = /^data:(image\/png|image\/svg\+xml);base64,(.+)$/.exec(row?.mark_url ?? '');
  if (!m) return fail(c, 404, 'not_found', 'No mark.');
  const bytes = fromB64url(m[2].replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''));
  return c.body(bytes as Uint8Array<ArrayBuffer>, 200, {
    'content-type': m[1],
    'cache-control': 'public, max-age=300',
    'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox"
  });
});
