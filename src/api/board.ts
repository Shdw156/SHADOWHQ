// Barber board API (BUILD_SPEC §4, §10). Every route is shop-scoped and needs the board PIN cookie or the
// owner's session. Every action re-checks state on the server (conditional updates), writes an events row,
// and returns the fresh board so all devices agree.
import { Hono } from 'hono';
import {
  bookingStart, offers, orderQueue, updateAverage, normaliseUkMobile, isBookingOverdue
} from '../queue/engine.ts';
import type { Ticket } from '../queue/engine.ts';
import {
  getShopBySlug, loadContext, joinChoices, activeServices, minutesFor, nextFor, seatTargetFor, runsInto,
  walkinQueue, isOpenNow, dateRange, textsDue
} from '../data/context.ts';
import type { ShopContext } from '../data/context.ts';
import { createWalkin, rateClear, rateCount, rateHit, transition, eventStmt } from '../data/writes.ts';
import type { ShopRow, TicketRow } from '../data/rows.ts';
import { worksOnWeekday } from '../data/rows.ts';
import { addDays, fromIso, iso, weekdayOf } from '../lib/time.ts';
import { dayMid, dayShort, dayLong, hm } from '../lib/format.ts';
import { verifyPassword } from '../lib/crypto.ts';
import { cleanName, clientIp, fail, nowOf, readJson, shopHeader } from './util.ts';
import { aWord, inSeat, wordsOf } from '../lib/words.ts';
import type { AppEnv, C } from './util.ts';
import { afterChange } from './hooks.ts';
import { blockedToday } from '../sms/texts.ts';
import { PIN_LOCK_SECONDS, PIN_LOCK_TRIES, clearBoardCookie, issueBoardCookie, staffAllowed } from './auth.ts';
import { saveBooking } from './guest.ts';

const MIN = 60_000;
export const board = new Hono<AppEnv>();

const CONFLICT = 'Updated by another device.';

// ── Login ────────────────────────────────────────────────────────────────────

board.post('/api/s/:shop/board/login', async (c) => {
  const shop = await getShopBySlug(c.env.DB, c.req.param('shop'));
  if (!shop) return fail(c, 404, 'not_found', "This shop link isn't right.");
  const now = nowOf(c);
  const key = `pin:${shop.id}:${clientIp(c)}`;
  if ((await rateCount(c.env.DB, key, PIN_LOCK_SECONDS, now)) >= PIN_LOCK_TRIES) {
    return fail(c, 423, 'locked', 'Too many tries. Try again in 15 minutes.');
  }
  const body = await readJson(c);
  const pin = String(body.pin ?? '').replace(/\s/g, '');
  const ok = /^\d{6}$/.test(pin) && (await verifyPassword(pin, shop.board_pin_hash));
  if (!ok) {
    await rateHit(c.env.DB, key, 1_000_000, PIN_LOCK_SECONDS, now);
    const used = await rateCount(c.env.DB, key, PIN_LOCK_SECONDS, now);
    if (used >= PIN_LOCK_TRIES) return fail(c, 423, 'locked', 'Too many tries. Try again in 15 minutes.');
    return fail(c, 401, 'wrong_pin', "That PIN isn't right.", { triesLeft: PIN_LOCK_TRIES - used });
  }
  await rateClear(c.env.DB, key);
  await issueBoardCookie(c, shop, now);
  await eventStmt(c.env.DB, shop.id, null, 'board_login', { ip: clientIp(c).slice(0, 64) }, now).run();
  return c.json({ ok: true });
});

board.post('/api/s/:shop/board/logout', async (c) => {
  const shop = await getShopBySlug(c.env.DB, c.req.param('shop'));
  if (shop) clearBoardCookie(c, shop);
  return c.json({ ok: true });
});

// ── Guarded routes ───────────────────────────────────────────────────────────

type Handler = (c: C, shop: ShopRow, now: number) => Promise<Response>;

export function staff(h: Handler) {
  return async (c: C) => {
    const shop = await getShopBySlug(c.env.DB, c.req.param('shop') ?? '');
    if (!shop) return fail(c, 404, 'not_found', "This shop link isn't right.");
    const now = nowOf(c);
    if (!(await staffAllowed(c, shop, now))) return fail(c, 401, 'auth', 'Enter the board PIN.', { shop: shopHeader(shop) });
    return h(c, shop, now);
  };
}

async function ticketRow(db: D1Database, shopId: string, id: string): Promise<TicketRow | null> {
  return db.prepare('SELECT * FROM tickets WHERE id = ? AND shop_id = ?').bind(id, shopId).first<TicketRow>();
}

const barberName = (ctx: ShopContext, id: string | null | undefined) => ctx.barberRows.find((b) => b.id === id)?.name ?? 'First free';
const serviceName = (ctx: ShopContext, id: string) => ctx.serviceRows.find((s) => s.id === id)?.name ?? 'Service';
const chairOf = (ctx: ShopContext, id: string | null | undefined) => ctx.barberRows.find((b) => b.id === id)?.chair ?? 0;

/** Today's bookings for one barber that still hold their time, soonest first. */
function bookedFor(ctx: ShopContext, barberId: string): Ticket[] {
  return ctx.tickets.filter((t) => t.bookedAt != null && t.status === 'booked' && t.barberPref === barberId)
    .sort((a, b) => bookingStart(a) - bookingStart(b));
}

/** Everything the board draws. */
export async function boardView(c: C, shop: ShopRow, now: number) {
  const db = c.env.DB;
  const ctx = await loadContext(db, shop, now);
  const [from, to] = dateRange(ctx.today, ctx.tz);
  const ahead = Math.max(1, Math.min(60, shop.book_days_ahead || 14));
  // Today's bookings, and closed days (holidays) for the Add booking day picker, in one round trip.
  const [dayQ, closedQ] = await db.batch([
    db.prepare(`SELECT id, name, service_id, barber_pref, status, booked_at, arrived_at FROM tickets
      WHERE shop_id = ? AND booked_at IS NOT NULL AND booked_at >= ? AND booked_at < ? ORDER BY booked_at`).bind(shop.id, iso(from), iso(to)),
    db.prepare('SELECT date FROM closures WHERE shop_id = ? AND date >= ? AND date <= ?').bind(shop.id, ctx.today, addDays(ctx.today, ahead - 1))
  ]);
  const dayR = dayQ as D1Result<{ id: string; name: string; service_id: string; barber_pref: string; status: string; booked_at: string; arrived_at: string | null }>;
  const closedDays = new Set((closedQ.results as { date: string }[]).map((r) => r.date));
  const rowById = new Map(ctx.ticketRows.map((r) => [r.id, r]));
  const hold = shop.hold_minutes * MIN;
  // NO TEXT – ALLOWANCE USED (§8): only looked up while someone with a mobile is still waiting for their text.
  const blocked = ctx.tickets.some((t) => t.source === 'remote' && t.nearSentAt == null) ? await blockedToday(db, ctx) : new Set<string>();
  // A wait can drop under 15 minutes without any tap (§7.5): an open board checks on each poll (no extra reads
  // unless a text is actually due), so near texts go on time between the 15-minute cron runs.
  if (textsDue(ctx, Number.MAX_SAFE_INTEGER).some((t) => !blocked.has(t.id))) await afterChange(c, shop.id);

  const chairs = ctx.barbers
    .filter((b) => b.working || ctx.tickets.some((t) => t.chairBarberId === b.id && (t.status === 'seated' || t.status === 'called')))
    .map((b) => {
      const books = bookedFor(ctx, b.id);
      const nb = books[0];
      const seated = ctx.tickets.find((t) => t.status === 'seated' && t.chairBarberId === b.id);
      const called = ctx.tickets.find((t) => t.status === 'called' && t.chairBarberId === b.id);
      const onBreak = b.breakUntil != null && b.breakUntil > now;
      const base = {
        barberId: b.id, name: b.name, chair: b.chair, breakUntil: onBreak ? b.breakUntil : null,
        nextBooking: nb ? { name: nb.name, at: bookingStart(nb) } : null
      };
      if (seated) {
        const end = Math.max((seated.seatedAt ?? now) + minutesFor(ctx, b.id, seated.serviceId) * MIN, now);
        const into = books.find((x) => bookingStart(x) < end);
        return {
          ...base, state: 'busy',
          seated: {
            ticketId: seated.id, name: seated.name, service: serviceName(ctx, seated.serviceId), seatedAt: seated.seatedAt,
            booked: seated.bookedAt != null, runsInto: into ? { name: into.name, at: bookingStart(into) } : null
          }
        };
      }
      if (called) {
        return {
          ...base, state: 'called',
          called: {
            ticketId: called.id, name: called.name, service: serviceName(ctx, called.serviceId), holdUntil: (called.calledAt ?? now) + hold,
            onTheWay: !!rowById.get(called.id)?.on_the_way, booked: called.bookedAt != null,
            at: called.bookedAt != null ? bookingStart(called) : null, arrived: called.arrivedAt != null
          }
        };
      }
      if (onBreak) return { ...base, state: 'break' };
      const n = nextFor(ctx, b.id);
      let next: Record<string, unknown>;
      if (n && n.bookedAt != null) {
        next = { kind: 'booking', ticketId: n.id, name: n.name, service: serviceName(ctx, n.serviceId), at: bookingStart(n), arrived: n.arrivedAt != null };
      } else if (n) {
        next = {
          kind: 'walkin', ticketId: n.id, name: n.name, service: serviceName(ctx, n.serviceId),
          doneBy: now + minutesFor(ctx, b.id, n.serviceId) * MIN, before: nb ? { name: nb.name, at: bookingStart(nb) } : null
        };
      } else if (nb) {
        next = { kind: 'keep', ticketId: nb.id, name: nb.name, at: bookingStart(nb) };
      } else next = { kind: 'none' };
      return { ...base, state: 'free', next };
    });

  const line = walkinQueue(ctx).map((t, i) => {
    const r = rowById.get(t.id) as TicketRow;
    return {
      id: t.id, pos: i + 1, no: r.display_no, name: t.name, remote: t.source === 'remote', service: serviceName(ctx, t.serviceId),
      serviceId: t.serviceId, pref: t.barberPref ? barberName(ctx, t.barberPref) : 'First free', prefId: t.barberPref,
      joinedAt: t.joinedAt, status: t.status, late: t.lateUntil != null && t.lateUntil > now, texted: t.nearSentAt != null,
      noText: t.nearSentAt == null && blocked.has(t.id),
      onTheWay: !!r.on_the_way, holdUntil: t.status === 'called' ? (t.calledAt ?? now) + hold : null,
      chair: t.status === 'called' ? chairOf(ctx, t.chairBarberId) : null
    };
  });

  const strip = ctx.tickets
    .filter((t) => t.bookedAt != null && (t.status === 'booked' || t.status === 'called'))
    .sort((a, b) => bookingStart(a) - bookingStart(b))
    .filter((t) => bookingStart(t) <= now + 3 * 60 * MIN)
    .map((t) => ({
      id: t.id, at: bookingStart(t), bookedAt: t.bookedAt, name: t.name, barberId: t.barberPref, barber: barberName(ctx, t.barberPref),
      service: serviceName(ctx, t.serviceId), status: t.status, arrived: t.arrivedAt != null,
      late: t.lateUntil != null, reminded: t.nearSentAt != null, noText: t.nearSentAt == null && blocked.has(t.id),
      overdue: isBookingOverdue(t, now) ? Math.round((now - bookingStart(t)) / MIN) : 0,
      holdUntil: t.status === 'called' ? (t.calledAt ?? now) + hold : null, onTheWay: !!rowById.get(t.id)?.on_the_way
    }));
  const left = ctx.tickets.filter((t) => t.bookedAt != null && t.status === 'booked').length;

  const services = activeServices(ctx);
  const first = services[0] ? joinChoices(ctx, services[0].id) : [];
  return {
    shop: { ...shopHeader(shop), holdMinutes: shop.hold_minutes },
    now, today: ctx.today, open: isOpenNow(ctx), paused: !!shop.paused,
    waiting: line.length, lineWait: first.length ? Math.min(...first.map((e) => e.waitMinutes)) : 0,
    chairs, line, bookings: strip, bookingsLeft: left,
    day: dayR.results.map((r) => ({
      id: r.id, at: fromIso(r.booked_at), name: r.name, barber: barberName(ctx, r.barber_pref), service: serviceName(ctx, r.service_id),
      status: r.status, arrived: !!r.arrived_at
    })),
    services: services.map((s) => ({ id: s.id, name: s.name, minutes: s.default_minutes })),
    barbers: ctx.barberRows.filter((b) => b.active).map((b) => ({
      id: b.id, name: b.name, chair: b.chair, services: ctx.barbers.find((x) => x.id === b.id)?.services ?? null,
      working: !!ctx.barbers.find((x) => x.id === b.id)?.working, takesBookings: !!b.takes_bookings,
      days: Array.from({ length: ahead }, (_, i) => worksOnWeekday(b.working_days, weekdayOf(addDays(ctx.today, i))))
    })),
    bookDays: Array.from({ length: ahead }, (_, i) => {
      const date = addDays(ctx.today, i);
      const h = ctx.hours.find((x) => x.weekday === weekdayOf(date));
      return { date, label: i === 0 ? 'TODAY' : dayShort(date), num: Number(date.slice(8)), mid: dayMid(date), long: dayLong(date), open: !closedDays.has(date) && !!h?.opens && !!h?.closes };
    })
  };
}

async function done(c: C, shop: ShopRow, now: number, toast: string | null, extra: Record<string, unknown> = {}) {
  await afterChange(c, shop.id);
  return c.json({ ok: true, toast, ...extra, view: await boardView(c, shop, nowOf(c) || now) });
}

async function conflict(c: C, shop: ShopRow, now: number, message = CONFLICT) {
  return c.json({ error: 'conflict', message, view: await boardView(c, shop, now) }, 409);
}

/** A warning the barber can override ("Seat anyway", "Start break"). */
function confirm(c: C, message: string, action: string) {
  return fail(c, 409, 'confirm', message, { action });
}

board.get('/api/s/:shop/board', staff(async (c, shop, now) => c.json(await boardView(c, shop, now))));

// ── Line and bookings ────────────────────────────────────────────────────────

const WALKIN_OPEN = ['waiting', 'near'];
/** No other guest seated in, or called to, this chair (the same rule for Call, Seat and Undo). */
const CHAIR_FREE = `NOT EXISTS (SELECT 1 FROM tickets x WHERE x.shop_id = ? AND x.chair_barber_id = ? AND x.status IN ('seated','called') AND x.id <> ?)`;

board.post('/api/s/:shop/board/tickets/:id/call', staff(async (c, shop, now) => {
  const body = await readJson(c);
  const row = await ticketRow(c.env.DB, shop.id, c.req.param('id') ?? '');
  if (!row) return fail(c, 404, 'not_found', 'That guest has gone.');
  const ctx = await loadContext(c.env.DB, shop, now);
  const barberId = String(body.barberId ?? (row.booked_at ? row.barber_pref : '') ?? '');
  const barber = ctx.barbers.find((b) => b.id === barberId);
  const isBooking = row.booked_at != null;
  const from = isBooking ? ['booked'] : WALKIN_OPEN;
  if (!from.includes(row.status)) return conflict(c, shop, now);
  if (!barber || !barber.working) return fail(c, 409, 'no_chair', `That ${wordsOf(shop).seat} isn't working today.`);
  if (barber.breakUntil != null && barber.breakUntil > now) return fail(c, 409, 'no_chair', `${barber.name} is on break.`);
  if (!offers(barber, row.service_id)) return fail(c, 409, 'no_chair', `${barber.name} doesn't do ${serviceName(ctx, row.service_id).toLowerCase()}.`);
  if (isBooking && row.barber_pref !== barberId) return fail(c, 409, 'no_chair', `${row.name} is booked with ${barberName(ctx, row.barber_pref)}.`);
  if (ctx.tickets.some((t) => t.chairBarberId === barberId && (t.status === 'seated' || t.status === 'called'))) {
    return fail(c, 409, 'no_chair', `${barber.name}'s ${wordsOf(shop).seat} isn't free yet.`);
  }
  if (!isBooking && !body.force) {
    const into = runsInto(ctx, barberId, row.service_id);
    if (into) return confirm(c, `${barber.name} has ${into.name} booked at ${hm(bookingStart(into), ctx.tz)}.`, 'Call anyway');
  }
  const ok = await transition(c.env.DB, shop.id, row.id, from,
    { status: 'called', called_at: iso(now), chair_barber_id: barberId, on_the_way: 0 },
    { type: 'call', data: { from: row.status, chair: barber.chair, forced: !!body.force }, now },
    { sql: CHAIR_FREE, args: [shop.id, barberId, row.id] });
  if (!ok) return conflict(c, shop, now);
  return done(c, shop, now, `Called ${row.name} to ${wordsOf(shop).seat} ${barber.chair}.`);
}));

board.post('/api/s/:shop/board/tickets/:id/seat', staff(async (c, shop, now) => {
  const body = await readJson(c);
  const row = await ticketRow(c.env.DB, shop.id, c.req.param('id') ?? '');
  if (!row) return fail(c, 404, 'not_found', 'That guest has gone.');
  const ctx = await loadContext(c.env.DB, shop, now);
  const isBooking = row.booked_at != null;
  const from = isBooking ? ['booked', 'called'] : ['waiting', 'near', 'called'];
  if (!from.includes(row.status)) return conflict(c, shop, now);
  const t = ctx.tickets.find((x) => x.id === row.id);
  if (!t) return conflict(c, shop, now);
  let target: string | null;
  if (body.barberId) {
    const b = ctx.barbers.find((x) => x.id === body.barberId);
    const busy = ctx.tickets.some((x) => x.chairBarberId === body.barberId && x.id !== row.id && (x.status === 'seated' || x.status === 'called'));
    target = b && b.working && !busy && !(b.breakUntil != null && b.breakUntil > now) && offers(b, row.service_id) ? b.id : null;
    if (!target) return fail(c, 409, 'no_chair', `${b?.name ?? `That ${wordsOf(shop).staff}`}'s ${wordsOf(shop).seat} isn't free yet.`);
  } else {
    target = seatTargetFor(ctx, t);
  }
  if (!target) {
    const who = isBooking || row.barber_pref ? barberName(ctx, row.barber_pref) : null;
    return fail(c, 409, 'no_chair', who ? `${who}'s ${wordsOf(shop).seat} isn't free yet.` : `No free ${wordsOf(shop).seat} yet.`);
  }
  const barber = ctx.barbers.find((b) => b.id === target)!;
  if (!isBooking && !body.force) {
    const into = runsInto(ctx, target, row.service_id);
    if (into) return confirm(c, `${barber.name} has ${into.name} booked at ${hm(bookingStart(into), ctx.tz)}.`, 'Seat anyway');
  }
  const ok = await transition(c.env.DB, shop.id, row.id, from,
    { status: 'seated', seated_at: iso(now), chair_barber_id: target, ...(isBooking && !row.arrived_at ? { arrived_at: iso(now) } : {}) },
    { type: 'seat', data: { from: row.status, chair: barber.chair, forced: !!body.force }, now },
    { sql: CHAIR_FREE, args: [shop.id, target, row.id] });
  if (!ok) return conflict(c, shop, now);
  const toast = isBooking
    ? `${row.name} seated with ${barber.name}. Booked ${hm(fromIso(row.booked_at) as number, ctx.tz)}.`
    : `${row.name} seated with ${barber.name}.`;
  return done(c, shop, now, toast);
}));

board.post('/api/s/:shop/board/tickets/:id/no-show', staff(async (c, shop, now) => {
  const row = await ticketRow(c.env.DB, shop.id, c.req.param('id') ?? '');
  if (!row) return fail(c, 404, 'not_found', 'That guest has gone.');
  const isBooking = row.booked_at != null;
  const from = isBooking ? ['booked', 'called'] : ['waiting', 'near', 'called'];
  if (!from.includes(row.status)) return conflict(c, shop, now);
  const ok = await transition(c.env.DB, shop.id, row.id, from, { status: 'no_show', closed_at: iso(now) },
    { type: 'no_show', data: { from: row.status }, now });
  if (!ok) return conflict(c, shop, now);
  const tz = shop.timezone || 'Europe/London';
  const toast = isBooking
    ? `${row.name} marked as a no-show. ${hm(fromIso(row.booked_at) as number, tz)} is free again.`
    : `${row.name} marked as a no-show.`;
  return done(c, shop, now, toast, { undo: row.id });
}));

const UNDO_WINDOW = 10 * MIN;

board.post('/api/s/:shop/board/tickets/:id/undo', staff(async (c, shop, now) => {
  const row = await ticketRow(c.env.DB, shop.id, c.req.param('id') ?? '');
  if (!row || row.status !== 'no_show') return conflict(c, shop, now);
  const ev = await c.env.DB.prepare(`SELECT data, created_at FROM events WHERE shop_id = ? AND ticket_id = ? AND type = 'no_show'
      ORDER BY created_at DESC LIMIT 1`).bind(shop.id, row.id).first<{ data: string; created_at: string }>();
  if (!ev || now - (fromIso(ev.created_at) as number) > UNDO_WINDOW) return fail(c, 409, 'too_late', "It's too late to undo that.");
  let prev = '';
  try { prev = String(JSON.parse(ev.data).from ?? ''); } catch { /* bad data */ }
  if (!['waiting', 'near', 'called', 'booked'].includes(prev)) return conflict(c, shop, now);
  const isBooking = row.booked_at != null;
  // The same phone may have joined or booked again since: one place (and one upcoming booking) per number.
  const samePhone = `y.phone = ? AND y.id <> ? AND ${isBooking
    ? `y.booked_at IS NOT NULL AND y.status IN ('booked','called')`
    : `y.booked_at IS NULL AND y.status IN ('waiting','near','called','seated')`}`;
  const phoneArgs: (string | number | null)[] = [shop.id, row.phone, row.id];
  const phoneGuard = row.phone ? { sql: `NOT EXISTS (SELECT 1 FROM tickets y WHERE y.shop_id = ? AND ${samePhone})`, args: phoneArgs } : null;
  if (row.phone && await c.env.DB.prepare(`SELECT 1 FROM tickets y WHERE y.shop_id = ? AND ${samePhone} LIMIT 1`).bind(...phoneArgs).first()) {
    return fail(c, 409, 'conflict', isBooking ? `${row.name} has booked again since.` : `${row.name} has joined again since.`);
  }
  // A booking's time may have been taken again in the meantime: never double-book.
  const slotGuard = isBooking ? {
    sql: `NOT EXISTS (SELECT 1 FROM tickets x WHERE x.shop_id = ? AND x.barber_pref = ? AND x.booked_at IS NOT NULL AND x.id <> ?
      AND x.status IN ('booked','called','seated') AND x.booked_at < ? AND COALESCE(x.booked_end, x.booked_at) > ?)`,
    args: [shop.id, row.barber_pref, row.id, row.booked_end ?? row.booked_at, row.booked_at] as (string | number | null)[]
  } : null;
  const guardOf = (...gs: ({ sql: string; args: (string | number | null)[] } | null)[]) => {
    const list = gs.filter((g): g is { sql: string; args: (string | number | null)[] } => g != null);
    return list.length ? { sql: list.map((g) => g.sql).join(' AND '), args: list.flatMap((g) => g.args) } : undefined;
  };
  const undoEvent = (to: string) => ({ type: 'undo', data: { to }, now });
  let ok = false;
  let to = prev;
  if (prev === 'called' && row.chair_barber_id) {
    // Back to their chair only if nobody else has been seated in it or called to it since.
    ok = await transition(c.env.DB, shop.id, row.id, ['no_show'], { status: 'called', closed_at: null }, undoEvent('called'),
      guardOf({ sql: CHAIR_FREE, args: [shop.id, row.chair_barber_id, row.id] }, phoneGuard, slotGuard));
    // Otherwise back to the front of the line (their old place), not to a chair that's taken.
    if (!ok) to = isBooking ? 'booked' : row.near_sent_at ? 'near' : 'waiting';
  }
  if (!ok) {
    const set: Record<string, string | number | null> = { status: to, closed_at: null };
    if (prev === 'called' && to !== 'called') Object.assign(set, { called_at: null, chair_barber_id: null, on_the_way: 0 });
    ok = await transition(c.env.DB, shop.id, row.id, ['no_show'], set, undoEvent(to), guardOf(phoneGuard, slotGuard));
  }
  if (!ok) return conflict(c, shop, now, isBooking ? 'That time has been booked again.' : CONFLICT);
  return done(c, shop, now, `${row.name} is back.`);
}));

board.post('/api/s/:shop/board/tickets/:id/move', staff(async (c, shop, now) => {
  const body = await readJson(c);
  const dir = body.dir === 'down' ? 'down' : 'up';
  const ctx = await loadContext(c.env.DB, shop, now);
  const q = orderQueue(ctx.tickets);
  const i = q.findIndex((t) => t.id === c.req.param('id'));
  if (i < 0) return conflict(c, shop, now);
  const key = (t: Ticket) => t.sortOverride ?? t.joinedAt;
  let k: number | null = null;
  if (dir === 'up' && i > 0) k = i > 1 ? (key(q[i - 2]) + key(q[i - 1])) / 2 : key(q[i - 1]) - MIN;
  if (dir === 'down' && i < q.length - 1) k = i < q.length - 2 ? (key(q[i + 1]) + key(q[i + 2])) / 2 : key(q[i + 1]) + MIN;
  if (k == null) return done(c, shop, now, null);
  const ok = await transition(c.env.DB, shop.id, q[i].id, ['waiting', 'near', 'called'], { sort_override: k },
    { type: 'move', data: { dir }, now });
  if (!ok) return conflict(c, shop, now);
  return done(c, shop, now, `${q[i].name} moved ${dir}.`);
}));

board.post('/api/s/:shop/board/tickets/:id/arrived', staff(async (c, shop, now) => {
  const row = await ticketRow(c.env.DB, shop.id, c.req.param('id') ?? '');
  if (!row || !row.booked_at) return fail(c, 404, 'not_found', 'That booking has gone.');
  if (!['booked', 'called'].includes(row.status)) return conflict(c, shop, now);
  if (!row.arrived_at) {
    await transition(c.env.DB, shop.id, row.id, ['booked', 'called'], { arrived_at: iso(now) }, { type: 'arrived', data: { by: 'staff' }, now },
      { sql: 'arrived_at IS NULL', args: [] });
  }
  const tz = shop.timezone || 'Europe/London';
  const ctx = await loadContext(c.env.DB, shop, now);
  return done(c, shop, now, `${row.name} is here for ${hm(fromIso(row.booked_at) as number, tz)} with ${barberName(ctx, row.barber_pref)}.`);
}));

board.post('/api/s/:shop/board/tickets/:id/cancel', staff(async (c, shop, now) => {
  const row = await ticketRow(c.env.DB, shop.id, c.req.param('id') ?? '');
  if (!row || !row.booked_at) return fail(c, 404, 'not_found', 'That booking has gone.');
  const ok = await transition(c.env.DB, shop.id, row.id, ['booked', 'called'], { status: 'cancelled', closed_at: iso(now) },
    { type: 'cancel', data: { by: 'staff', from: row.status }, now });
  if (!ok) return conflict(c, shop, now);
  return done(c, shop, now, `${row.name}'s ${hm(fromIso(row.booked_at) as number, shop.timezone || 'Europe/London')} booking is cancelled.`);
}));

board.post('/api/s/:shop/board/walkins', staff(async (c, shop, now) => {
  const body = await readJson(c);
  const ctx = await loadContext(c.env.DB, shop, now);
  const serviceId = String(body.serviceId ?? '');
  if (!activeServices(ctx).some((s) => s.id === serviceId)) return fail(c, 400, 'invalid', 'Choose a service.');
  const pref = body.barberPref ? String(body.barberPref) : null;
  if (pref && !ctx.barberRows.some((b) => b.id === pref && b.active)) return fail(c, 400, 'invalid', `Choose ${aWord(wordsOf(shop).staff)}.`);
  const pos = walkinQueue(ctx).length + 1;
  let name = cleanName(body.name);
  if (!name) {
    const n = await c.env.DB.prepare('SELECT COALESCE(MAX(display_no), 0) + 1 AS n FROM tickets WHERE shop_id = ? AND day = ?')
      .bind(shop.id, ctx.today).first<{ n: number }>();
    name = `Walk-in ${n?.n ?? pos}`;
  }
  await createWalkin(c.env.DB, {
    shopId: shop.id, day: ctx.today, name, phone: null, source: 'walkin', serviceId, barberPref: pref, addedBy: 'staff', now, position: pos
  });
  return done(c, shop, now, `${name} added at No. ${String(pos).padStart(2, '0')}.`);
}));

board.post('/api/s/:shop/board/bookings', staff(async (c, shop, now) => {
  if (!shop.bookings_on) return fail(c, 409, 'bookings_off', 'Bookings are off. Turn them on in settings.');
  const body = await readJson(c);
  const name = cleanName(body.name);
  if (!name) return fail(c, 400, 'invalid', 'Add their first name.');
  let phone: string | null = null;
  if (typeof body.phone === 'string' && body.phone.trim()) {
    phone = normaliseUkMobile(body.phone);
    if (!phone) return fail(c, 400, 'invalid', "That mobile doesn't look right. Leave it empty for no reminder text.");
  }
  const res = await saveBooking(c, shop, {
    barberId: String(body.barberId ?? ''), serviceId: String(body.serviceId ?? ''), date: String(body.date ?? ''),
    startAt: Number(body.startAt), name, phone, addedBy: 'staff'
  }, now);
  if (res.status !== 200) return res;
  const at = Number(body.startAt);
  const ctx = await loadContext(c.env.DB, shop, now);
  return done(c, shop, now, `Booked: ${name}, ${hm(at, ctx.tz)} with ${barberName(ctx, String(body.barberId))}.`);
}));

// ── Chairs ───────────────────────────────────────────────────────────────────

board.post('/api/s/:shop/board/chairs/:barberId/finish', staff(async (c, shop, now) => {
  const barberId = c.req.param('barberId') ?? '';
  const row = await c.env.DB.prepare(`SELECT * FROM tickets WHERE shop_id = ? AND chair_barber_id = ? AND status = 'seated' LIMIT 1`)
    .bind(shop.id, barberId).first<TicketRow>();
  if (!row) return conflict(c, shop, now);
  const ctx = await loadContext(c.env.DB, shop, now);
  const actual = Math.round((now - (fromIso(row.seated_at) ?? now)) / MIN);
  const old = minutesFor(ctx, barberId, row.service_id);
  const next = updateAverage(old, actual);
  const ok = await transition(c.env.DB, shop.id, row.id, ['seated'], { status: 'done', finished_at: iso(now), closed_at: iso(now) },
    { type: 'finish', data: { minutes: actual, average: [old, next] }, now });
  if (!ok) return conflict(c, shop, now);
  if (actual >= 3) {
    await c.env.DB.prepare(`INSERT INTO averages (shop_id, barber_id, service_id, minutes) VALUES (?, ?, ?, ?)
        ON CONFLICT (barber_id, service_id) DO UPDATE SET minutes = excluded.minutes WHERE averages.shop_id = excluded.shop_id`)
      .bind(shop.id, barberId, row.service_id, next).run();
    return done(c, shop, now, `${row.name} finished · ${actual} min. Average updated.`);
  }
  return done(c, shop, now, `${row.name} finished · ${actual} min. Too short to count towards the average.`);
}));

board.post('/api/s/:shop/board/chairs/:barberId/break', staff(async (c, shop, now) => {
  const body = await readJson(c);
  const minutes = Math.round(Number(body.minutes));
  if (!Number.isFinite(minutes) || minutes < 5 || minutes > 240) return fail(c, 400, 'invalid', 'Choose a break between 5 minutes and 4 hours.');
  const ctx = await loadContext(c.env.DB, shop, now);
  const barber = ctx.barbers.find((b) => b.id === c.req.param('barberId'));
  if (!barber) return fail(c, 404, 'not_found', `That ${wordsOf(shop).staff} has gone.`);
  const until = now + minutes * MIN;
  const covered = bookedFor(ctx, barber.id).find((t) => bookingStart(t) < until && (t.bookedEnd ?? bookingStart(t)) > now);
  if (covered && !body.force) {
    return confirm(c, `${covered.name} is booked at ${hm(bookingStart(covered), ctx.tz)}. Start the break anyway?`, 'Start break');
  }
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE barbers SET break_until = ? WHERE id = ? AND shop_id = ?').bind(iso(until), barber.id, shop.id),
    eventStmt(c.env.DB, shop.id, null, 'break', { barber: barber.id, minutes }, now)
  ]);
  return done(c, shop, now, `${barber.name} on break until ${hm(until, ctx.tz)}.`);
}));

board.post('/api/s/:shop/board/chairs/:barberId/back', staff(async (c, shop, now) => {
  const id = c.req.param('barberId') ?? '';
  const b = await c.env.DB.prepare('SELECT name FROM barbers WHERE id = ? AND shop_id = ?').bind(id, shop.id).first<{ name: string }>();
  if (!b) return fail(c, 404, 'not_found', `That ${wordsOf(shop).staff} has gone.`);
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE barbers SET break_until = NULL WHERE id = ? AND shop_id = ?').bind(id, shop.id),
    eventStmt(c.env.DB, shop.id, null, 'back', { barber: id }, now)
  ]);
  return done(c, shop, now, `${b.name} is back ${inSeat(wordsOf(shop).seat)}.`);
}));

// ── Pause / resume (§4) ──────────────────────────────────────────────────────

board.post('/api/s/:shop/board/pause', staff(async (c, shop, now) => {
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE shops SET paused = 1 WHERE id = ?').bind(shop.id),
    eventStmt(c.env.DB, shop.id, null, 'pause', null, now)
  ]);
  return done(c, { ...shop, paused: 1 }, now, "Paused. Guests can't join online. Bookings still work.");
}));

board.post('/api/s/:shop/board/resume', staff(async (c, shop, now) => {
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE shops SET paused = 0 WHERE id = ?').bind(shop.id),
    eventStmt(c.env.DB, shop.id, null, 'resume', null, now)
  ]);
  return done(c, { ...shop, paused: 0 }, now, 'List open again.');
}));
