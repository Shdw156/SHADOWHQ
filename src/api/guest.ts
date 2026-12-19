// Guest API: join the line, the ticket, book a time, the booking page (BUILD_SPEC §3, §10).
import { Hono } from 'hono';
import {
  applyLate, canJoin, normaliseUkMobile, LATE_MINUTES
} from '../queue/engine.ts';
import {
  getShopBySlug, loadContext, estimatesById, joinChoices, activeServices, nextOpening, slotsFor,
  loadBookingWindow, slotsFromWindow, nextFreeFromWindow, minutesFor, walkinQueue, bookingDelayMinutes
} from '../data/context.ts';
import type { ShopContext } from '../data/context.ts';
import { createBooking, createWalkin, findActiveTicketByPhone, transition, rateHit } from '../data/writes.ts';
import type { TicketRow, ShopRow } from '../data/rows.ts';
import { barberServices, worksOnWeekday, SHOP_COLS } from '../data/rows.ts';
import { aWord, wordsOf } from '../lib/words.ts';
import { addDays, fromIso, iso, isDateStr, weekdayOf, localDate } from '../lib/time.ts';
import { ampm, dayLong, dayMid, dayShort, hm, hmLower, initial, weekdayName } from '../lib/format.ts';
import {
  cleanName, clientIp, fail, getCookie, nowOf, operatorOf, pollAllowed, readJson, setAppCookie, shopHeader, appUrl
} from './util.ts';
import type { AppEnv, C } from './util.ts';
import { afterChange } from './hooks.ts';
import { nearTextFor, reminderTextFor } from '../sms/texts.ts';

const MIN = 60_000;
export const guest = new Hono<AppEnv>();

const INVALID_JOIN = 'Add your first name and a UK mobile to hold your place.';
const INVALID_BOOK = 'Add your first name and a UK mobile to hold your booking.';

async function shopOr404(c: C): Promise<ShopRow | null> {
  return getShopBySlug(c.env.DB, c.req.param('shop') ?? '');
}

function barberName(ctx: ShopContext, id: string | null | undefined): string {
  if (!id) return 'First free';
  return ctx.barberRows.find((b) => b.id === id)?.name ?? 'First free';
}

function serviceName(ctx: ShopContext, id: string): string {
  return ctx.serviceRows.find((s) => s.id === id)?.name ?? 'Service';
}

export function closedMessage(ctx: ShopContext, reason: 'paused' | 'closed' | 'full', opensAt: number | null): string {
  if (reason === 'paused') return `${ctx.shop.short_name || ctx.shop.name} isn't taking online places right now. Walk-ins welcome.`;
  if (reason === 'full') return 'The list is full for today.';
  if (opensAt == null) return "We're closed.";
  const date = localDate(opensAt, ctx.tz);
  const dayWord = date === ctx.today ? 'today' : date === addDays(ctx.today, 1) ? 'tomorrow' : weekdayName(weekdayOf(date));
  return `We're closed. Opens ${dayWord} ${hmLower(opensAt, ctx.tz)}.`;
}

// ── Join page ────────────────────────────────────────────────────────────────

guest.get('/api/s/:shop/public', async (c) => {
  const shop = await shopOr404(c);
  if (!shop) return fail(c, 404, 'not_found', 'This shop link isn\'t right.');
  const now = nowOf(c);
  const ctx = await loadContext(c.env.DB, shop, now);
  const services = activeServices(ctx);
  const working = ctx.barbers.filter((b) => b.working);
  const estimates: Record<string, { pref: string | null; wait: number; startAt: number }[]> = {};
  for (const s of services) {
    estimates[s.id] = joinChoices(ctx, s.id).map((e) => ({ pref: e.barberPref, wait: e.waitMinutes, startAt: e.startAt }));
  }
  const waiting = walkinQueue(ctx).length;
  const first = services[0] ? estimates[services[0].id] ?? [] : [];
  const lineWait = first.length ? Math.min(...first.map((e) => e.wait)) : 0;
  const earliestStart = first.length ? Math.min(...first.map((e) => e.startAt)) : now;
  const can = canJoin({ paused: !!shop.paused, now, day: ctx.day, newGuestStartAt: earliestStart });
  const opensAt = can.ok || can.reason !== 'closed' ? null : await nextOpening(c.env.DB, ctx);
  // "You're already in" — the ticket cookie set when this phone joined.
  let mine: { url: string } | null = null;
  const tok = getCookie(c, 'cl_t_' + shop.slug);
  if (tok) {
    const t = await c.env.DB.prepare(`SELECT token, status FROM tickets WHERE token = ? AND shop_id = ?`).bind(tok, shop.id).first<{ token: string; status: string }>();
    if (t && ['waiting', 'near', 'called', 'seated'].includes(t.status)) mine = { url: `/s/${shop.slug}/t/${t.token}` };
  }
  return c.json({
    shop: shopHeader(shop),
    now,
    live: {
      waiting, paused: !!shop.paused, open: can.ok, reason: can.ok ? null : can.reason,
      message: can.ok ? null : closedMessage(ctx, can.reason, opensAt)
    },
    services: services.map((s) => ({ id: s.id, name: s.name, minutes: s.default_minutes })),
    barbers: working.map((b) => ({
      id: b.id, name: b.name, initial: initial(b.name), services: b.services ?? null,
      onBreak: b.breakUntil != null && b.breakUntil > now
    })),
    estimates,
    lineWait,
    closesAt: ctx.day?.closesAt ?? null,
    mine,
    contact: c.env.TCF_CONTACT_URL || null,
    operator: operatorOf(c.env)
  });
});

guest.post('/api/s/:shop/tickets', async (c) => {
  const shop = await shopOr404(c);
  if (!shop) return fail(c, 404, 'not_found', 'This shop link isn\'t right.');
  const now = nowOf(c);
  const body = await readJson(c);
  const name = cleanName(body.name);
  const phone = typeof body.phone === 'string' ? normaliseUkMobile(body.phone) : null;
  if (!name || !phone) return fail(c, 400, 'invalid', INVALID_JOIN);
  const ctx = await loadContext(c.env.DB, shop, now);
  const serviceId = String(body.serviceId ?? '');
  if (!activeServices(ctx).some((s) => s.id === serviceId)) return fail(c, 400, 'invalid', 'Choose a service.');
  const pref = body.barberPref == null || body.barberPref === '' ? null : String(body.barberPref);
  const choices = joinChoices(ctx, serviceId);
  const choice = choices.find((x) => x.barberPref === pref);
  if (!choice) return fail(c, 400, 'invalid', `Choose ${aWord(wordsOf(shop).staff)}.`);
  const ip = clientIp(c);
  if (!(await rateHit(c.env.DB, `join:ip:${shop.id}:${ip}`, 5, 600, now))) return fail(c, 429, 'rate', 'Too many tries. Please wait a few minutes.');
  // A phone that already holds a place just gets its ticket back, even if the list has since closed. That
  // doesn't count towards the number's daily join limit (a guest who lost the link can always get it back).
  const existing = await findActiveTicketByPhone(c.env.DB, shop.id, phone);
  if (!existing && !(await rateHit(c.env.DB, `join:phone:${shop.id}:${phone}`, 3, 86_400, now))) {
    return fail(c, 429, 'rate', 'That number has joined too many times today. Please ask in the shop.');
  }
  const can = canJoin({ paused: !!shop.paused, now, day: ctx.day, newGuestStartAt: choice.startAt });
  const res = await (async () => {
    if (existing) return { created: false, ticket: existing };
    if (!can.ok) return null;
    return createWalkin(c.env.DB, {
      shopId: shop.id, day: ctx.today, name, phone, source: 'remote', serviceId, barberPref: pref, addedBy: 'guest',
      now, position: walkinQueue(ctx).length + 1
    });
  })();
  if (!res) {
    if (can.ok) return fail(c, 409, 'closed', 'Something went wrong. Please try again.');
    const opensAt = can.reason === 'closed' ? await nextOpening(c.env.DB, ctx) : null;
    return fail(c, 409, can.reason, closedMessage(ctx, can.reason, opensAt));
  }
  setAppCookie(c, 'cl_t_' + shop.slug, res.ticket.token, 16 * 3600);
  if (res.created) await afterChange(c, shop.id);
  return c.json({ token: res.ticket.token, url: `/s/${shop.slug}/t/${res.ticket.token}`, existing: !res.created });
});

// ── Ticket page ──────────────────────────────────────────────────────────────

async function ticketByToken(db: D1Database, token: string): Promise<{ t: TicketRow; shop: ShopRow } | null> {
  if (!/^[A-Za-z0-9_-]{22,64}$/.test(token)) return null;
  const t = await db.prepare('SELECT * FROM tickets WHERE token = ?').bind(token).first<TicketRow>();
  if (!t) return null;
  const shop = await db.prepare(`SELECT ${SHOP_COLS} FROM shops WHERE id = ?`).bind(t.shop_id).first<ShopRow>();
  return shop ? { t, shop } : null;
}

async function joinPosition(db: D1Database, t: TicketRow): Promise<number | null> {
  const ev = await db.prepare("SELECT data FROM events WHERE ticket_id = ? AND shop_id = ? AND type = 'join' LIMIT 1")
    .bind(t.id, t.shop_id).first<{ data: string }>();
  try { return ev ? Number(JSON.parse(ev.data).position) || null : null; } catch { return null; }
}

function chairInfo(ctx: ShopContext, barberId: string | null) {
  const b = ctx.barberRows.find((x) => x.id === barberId);
  return b ? { chair: b.chair, barber: b.name } : null;
}

async function ticketView(c: C, t: TicketRow, shop: ShopRow, now: number) {
  const ctx = await loadContext(c.env.DB, shop, now);
  const live = ctx.tickets.find((x) => x.id === t.id);
  const est = live ? estimatesById(ctx).get(t.id) : undefined;
  const startPos = (await joinPosition(c.env.DB, t)) ?? est?.position ?? 1;
  const position = est?.position ?? 0;
  const nearText = t.near_sent_at ? nearTextFor(c.env, shop, t) : null;
  return {
    shop: { ...shopHeader(shop), reviewUrl: shop.review_url || null },
    now,
    ticket: {
      kind: 'walkin',
      status: t.status,
      no: t.display_no,
      name: t.name,
      service: serviceName(ctx, t.service_id),
      barber: t.chair_barber_id ? barberName(ctx, t.chair_barber_id) : barberName(ctx, t.barber_pref),
      position,
      startPos: Math.max(startPos, position, 1),
      eta: est?.startAt ?? null,
      late: t.late_until != null,
      onTheWay: !!t.on_the_way,
      near: nearText ? { text: nearText.replace(/\s+\S+$/, ''), sentAt: fromIso(t.near_sent_at) } : null,
      called: t.status === 'called' && t.called_at ? {
        ...chairInfo(ctx, t.chair_barber_id), holdUntil: (fromIso(t.called_at) as number) + shop.hold_minutes * MIN
      } : null,
      seated: t.status === 'seated' ? chairInfo(ctx, t.chair_barber_id) : null
    }
  };
}

guest.get('/api/t/:token', async (c) => {
  const now = nowOf(c);
  const token = c.req.param('token');
  if (!pollAllowed('t:' + token, now, 5000)) return fail(c, 429, 'slow_down', 'Updating…');
  const found = await ticketByToken(c.env.DB, token);
  if (!found || found.t.booked_at) return fail(c, 404, 'not_found', 'We can\'t find that ticket.');
  return c.json(await ticketView(c, found.t, found.shop, now));
});

guest.post('/api/t/:token/late', async (c) => {
  const now = nowOf(c);
  const found = await ticketByToken(c.env.DB, c.req.param('token'));
  if (!found || found.t.booked_at) return fail(c, 404, 'not_found', 'We can\'t find that ticket.');
  const { t, shop } = found;
  if (t.late_until == null && ['waiting', 'near'].includes(t.status)) {
    const late = applyLate({ id: t.id, name: t.name, source: t.source, serviceId: t.service_id, barberPref: t.barber_pref, status: t.status, joinedAt: 0, lateUntil: null }, now);
    await transition(c.env.DB, shop.id, t.id, ['waiting', 'near'], { late_until: iso(late.lateUntil as number) }, { type: 'late', data: { minutes: LATE_MINUTES }, now });
    await afterChange(c, shop.id);
  }
  const fresh = await c.env.DB.prepare('SELECT * FROM tickets WHERE id = ? AND shop_id = ?').bind(t.id, shop.id).first<TicketRow>();
  return c.json(await ticketView(c, fresh as TicketRow, shop, now));
});

guest.post('/api/t/:token/leave', async (c) => {
  const now = nowOf(c);
  const found = await ticketByToken(c.env.DB, c.req.param('token'));
  if (!found || found.t.booked_at) return fail(c, 404, 'not_found', 'We can\'t find that ticket.');
  const { t, shop } = found;
  if (await transition(c.env.DB, shop.id, t.id, ['waiting', 'near', 'called'], { status: 'left', closed_at: iso(now) }, { type: 'leave', data: { from: t.status }, now })) {
    await afterChange(c, shop.id);
  }
  const fresh = await c.env.DB.prepare('SELECT * FROM tickets WHERE id = ? AND shop_id = ?').bind(t.id, shop.id).first<TicketRow>();
  return c.json(await ticketView(c, fresh as TicketRow, shop, now));
});

guest.post('/api/t/:token/on-the-way', async (c) => {
  const now = nowOf(c);
  const found = await ticketByToken(c.env.DB, c.req.param('token'));
  if (!found) return fail(c, 404, 'not_found', 'We can\'t find that ticket.');
  const { t, shop } = found;
  if (t.status === 'called' && !t.on_the_way) {
    await transition(c.env.DB, shop.id, t.id, ['called'], { on_the_way: 1 }, { type: 'on_the_way', now });
  }
  const fresh = await c.env.DB.prepare('SELECT * FROM tickets WHERE id = ? AND shop_id = ?').bind(t.id, shop.id).first<TicketRow>();
  if (fresh?.booked_at) return c.json(await bookingView(c, fresh, shop, now));
  return c.json(await ticketView(c, fresh as TicketRow, shop, now));
});

// ── Book a time ──────────────────────────────────────────────────────────────

function round5(n: number) {
  return Math.max(5, Math.round(n / 5) * 5);
}

guest.get('/api/s/:shop/book', async (c) => {
  const shop = await shopOr404(c);
  if (!shop) return fail(c, 404, 'not_found', 'This shop link isn\'t right.');
  if (!shop.bookings_on) return fail(c, 404, 'bookings_off', `${shop.name} isn't taking bookings online. Join the line instead.`);
  const now = nowOf(c);
  const ctx = await loadContext(c.env.DB, shop, now);
  const ahead = Math.max(1, Math.min(60, shop.book_days_ahead || 14));
  const lastDay = addDays(ctx.today, ahead - 1);
  const win = await loadBookingWindow(c.env.DB, ctx, ctx.today, lastDay);
  const services = activeServices(ctx);
  const barbers = ctx.barberRows.filter((b) => b.active && b.takes_bookings);
  const out = barbers.map((b) => {
    const offered = services.filter((s) => { const l = barberServices(b); return !l || l.includes(s.id); });
    const shortest = offered.slice().sort((a, z) => minutesFor(ctx, b.id, a.id) - minutesFor(ctx, b.id, z.id))[0];
    return {
      id: b.id, name: b.name, initial: initial(b.name),
      services: offered.map((s) => s.id),
      minutes: Object.fromEntries(offered.map((s) => [s.id, round5(minutesFor(ctx, b.id, s.id))])),
      nextFree: shortest ? nextFreeFromWindow(ctx, win, b.id, shortest.id) : null,
      days: Array.from({ length: ahead }, (_, i) => worksOnWeekday(b.working_days, weekdayOf(addDays(ctx.today, i))))
    };
  });
  const days = Array.from({ length: ahead }, (_, i) => {
    const date = addDays(ctx.today, i);
    const hours = ctx.hours.find((h) => h.weekday === weekdayOf(date));
    return {
      date, label: i === 0 ? 'TODAY' : dayShort(date), num: Number(date.slice(8)), mid: dayMid(date), long: dayLong(date),
      open: !win.closed.has(date) && !!hours?.opens && !!hours?.closes
    };
  });
  return c.json({
    shop: shopHeader(shop), now, today: ctx.today,
    services: services.map((s) => ({ id: s.id, name: s.name, minutes: s.default_minutes })),
    barbers: out, days
  });
});

guest.get('/api/s/:shop/slots', async (c) => {
  const shop = await shopOr404(c);
  if (!shop) return fail(c, 404, 'not_found', 'This shop link isn\'t right.');
  const now = nowOf(c);
  if (!(await rateHit(c.env.DB, `slots:${clientIp(c)}`, 60, 600, now))) return fail(c, 429, 'rate', 'Too many lookups. Please wait a few minutes.');
  const barberId = c.req.query('barber') ?? '';
  const serviceId = c.req.query('service') ?? '';
  const date = c.req.query('date') ?? '';
  if (!isDateStr(date)) return fail(c, 400, 'invalid', 'Pick a day.');
  const ctx = await loadContext(c.env.DB, shop, now);
  const slots = await slotsFor(c.env.DB, ctx, { barberId, serviceId, date });
  let next: { date: string; mid: string } | null = null;
  if (!slots.length) {
    const ahead = Math.max(1, Math.min(60, shop.book_days_ahead || 14));
    const last = addDays(ctx.today, ahead - 1);
    if (date < last) {
      const win = await loadBookingWindow(c.env.DB, ctx, addDays(date, 1), last, barberId);
      for (let d = addDays(date, 1); d <= last; d = addDays(d, 1)) {
        if (slotsFromWindow(ctx, win, { barberId, serviceId, date: d }).length) { next = { date: d, mid: dayMid(d) }; break; }
      }
    }
  }
  return c.json({ date, slots, nextWithSpace: next });
});

guest.post('/api/s/:shop/bookings', async (c) => {
  const shop = await shopOr404(c);
  if (!shop) return fail(c, 404, 'not_found', 'This shop link isn\'t right.');
  if (!shop.bookings_on) return fail(c, 409, 'bookings_off', `${shop.name} isn't taking bookings online.`);
  const now = nowOf(c);
  const body = await readJson(c);
  const name = cleanName(body.name);
  const phone = typeof body.phone === 'string' ? normaliseUkMobile(body.phone) : null;
  if (!name || !phone) return fail(c, 400, 'invalid', INVALID_BOOK);
  const barberId = String(body.barberId ?? '');
  const serviceId = String(body.serviceId ?? '');
  const date = String(body.date ?? '');
  const startAt = Number(body.startAt);
  if (!isDateStr(date) || !Number.isFinite(startAt)) return fail(c, 400, 'invalid', 'Pick a time.');
  const ip = clientIp(c);
  if (!(await rateHit(c.env.DB, `book:ip:${shop.id}:${ip}`, 5, 600, now))) return fail(c, 429, 'rate', 'Too many tries. Please wait a few minutes.');
  if (!(await rateHit(c.env.DB, `book:phone:${shop.id}:${phone}`, 3, 86_400, now))) return fail(c, 429, 'rate', 'That number has tried to book too many times today. Please call the shop.');
  return saveBooking(c, shop, { barberId, serviceId, date, startAt, name, phone, addedBy: 'guest' }, now);
});

/** Shared by guests and the board's Add booking: re-check the slot, then the conditional insert. */
export async function saveBooking(
  c: C, shop: ShopRow, b: { barberId: string; serviceId: string; date: string; startAt: number; name: string; phone: string | null; addedBy: 'guest' | 'staff' }, now: number
) {
  const ctx = await loadContext(c.env.DB, shop, now);
  const barber = ctx.barberRows.find((x) => x.id === b.barberId);
  if (!barber) return fail(c, 400, 'invalid', `Choose ${aWord(wordsOf(shop).staff)}.`);
  const slots = await slotsFor(c.env.DB, ctx, { barberId: b.barberId, serviceId: b.serviceId, date: b.date });
  const nearest = () => slots.slice().sort((x, y) => Math.abs(x - b.startAt) - Math.abs(y - b.startAt)).slice(0, 6).sort((x, y) => x - y);
  if (b.phone) {
    const existing = await c.env.DB.prepare(`SELECT * FROM tickets WHERE shop_id = ? AND phone = ? AND booked_at IS NOT NULL
        AND status IN ('booked','called') ORDER BY booked_at LIMIT 1`).bind(shop.id, b.phone).first<TicketRow>();
    if (existing) return hasBooking(c, ctx, existing);
  }
  if (!slots.includes(b.startAt)) {
    return fail(c, 409, 'slot_gone', "That time's just gone. Here are the nearest free times.", { slots: nearest() });
  }
  const res = await createBooking(c.env.DB, {
    shopId: shop.id, barberId: b.barberId, serviceId: b.serviceId, date: b.date, startAt: b.startAt,
    minutes: minutesFor(ctx, b.barberId, b.serviceId), name: b.name, phone: b.phone, addedBy: b.addedBy, now
  });
  if (!res.ok) {
    if (res.reason === 'has_booking') return hasBooking(c, ctx, res.existing);
    const again = await slotsFor(c.env.DB, ctx, { barberId: b.barberId, serviceId: b.serviceId, date: b.date });
    const near = again.slice().sort((x, y) => Math.abs(x - b.startAt) - Math.abs(y - b.startAt)).slice(0, 6).sort((x, y) => x - y);
    return fail(c, 409, 'slot_gone', "That time's just gone. Here are the nearest free times.", { slots: near });
  }
  await afterChange(c, shop.id);
  return c.json({ token: res.ticket.token, url: `/s/${shop.slug}/b/${res.ticket.token}`, id: res.ticket.id });
}

function hasBooking(c: C, ctx: ShopContext, t: TicketRow) {
  const at = fromIso(t.booked_at) as number;
  const date = localDate(at, ctx.tz);
  const day = date === ctx.today ? 'today' : date === addDays(ctx.today, 1) ? 'tomorrow' : weekdayName(weekdayOf(date));
  return fail(c, 409, 'has_booking', `You've already got ${day} ${hm(at, ctx.tz)} with ${barberName(ctx, t.barber_pref)}.`, {
    url: `/s/${ctx.shop.slug}/b/${t.token}`
  });
}

// ── Booking page ─────────────────────────────────────────────────────────────

async function bookingView(c: C, t: TicketRow, shop: ShopRow, now: number) {
  const ctx = await loadContext(c.env.DB, shop, now);
  const at = fromIso(t.booked_at) as number;
  const date = localDate(at, ctx.tz);
  const reminder = t.near_sent_at ? reminderTextFor(c.env, shop, t, at, barberName(ctx, t.barber_pref), ctx.tz) : null;
  const behind = t.status === 'booked' && date === ctx.today ? bookingDelayMinutes(ctx, t.id) : 0;
  return {
    shop: { ...shopHeader(shop), reviewUrl: shop.review_url || null },
    now,
    booking: {
      kind: 'booking',
      status: t.status,
      no: t.display_no,
      name: t.name,
      service: serviceName(ctx, t.service_id),
      barber: barberName(ctx, t.barber_pref),
      at, date, today: date === ctx.today, dayLong: dayLong(date), dayMid: dayMid(date),
      time: hm(at, ctx.tz), ampm: ampm(at, ctx.tz),
      windowFrom: at - 15 * MIN,
      reminder: reminder ? { text: reminder.replace(/\s+\S+$/, ''), sentAt: fromIso(t.near_sent_at) } : null,
      behind: behind >= 5 ? behind : 0,
      late: t.late_until != null,
      arrived: t.arrived_at != null,
      called: t.status === 'called' && t.called_at ? {
        ...chairInfo(ctx, t.chair_barber_id), holdUntil: (fromIso(t.called_at) as number) + shop.hold_minutes * MIN
      } : null,
      onTheWay: !!t.on_the_way,
      seated: t.status === 'seated' ? chairInfo(ctx, t.chair_barber_id) : null,
      ics: `/api/b/${t.token}/ics`
    }
  };
}

async function bookingByToken(c: C) {
  const found = await ticketByToken(c.env.DB, c.req.param('token') ?? '');
  return found && found.t.booked_at ? found : null;
}

guest.get('/api/b/:token', async (c) => {
  const now = nowOf(c);
  if (!pollAllowed('b:' + c.req.param('token'), now, 5000)) return fail(c, 429, 'slow_down', 'Updating…');
  const found = await bookingByToken(c);
  if (!found) return fail(c, 404, 'not_found', 'We can\'t find that booking.');
  return c.json(await bookingView(c, found.t, found.shop, now));
});

guest.post('/api/b/:token/late', async (c) => {
  const now = nowOf(c);
  const found = await bookingByToken(c);
  if (!found) return fail(c, 404, 'not_found', 'We can\'t find that booking.');
  const { t, shop } = found;
  const at = fromIso(t.booked_at) as number;
  if (now < at - 15 * MIN) return fail(c, 409, 'too_early', 'You can tell us from 15 minutes before your time.');
  if (t.late_until == null && t.status === 'booked') {
    const late = applyLate({ id: t.id, name: t.name, source: t.source, serviceId: t.service_id, barberPref: t.barber_pref, status: 'booked', joinedAt: 0, bookedAt: at, lateUntil: null }, now);
    await transition(c.env.DB, shop.id, t.id, ['booked'], { late_until: iso(late.lateUntil as number) }, { type: 'late', now });
    await afterChange(c, shop.id);
  }
  const fresh = await c.env.DB.prepare('SELECT * FROM tickets WHERE id = ? AND shop_id = ?').bind(t.id, shop.id).first<TicketRow>();
  return c.json(await bookingView(c, fresh as TicketRow, shop, now));
});

guest.post('/api/b/:token/here', async (c) => {
  const now = nowOf(c);
  const found = await bookingByToken(c);
  if (!found) return fail(c, 404, 'not_found', 'We can\'t find that booking.');
  const { t, shop } = found;
  const at = fromIso(t.booked_at) as number;
  if (now < at - 15 * MIN) return fail(c, 409, 'too_early', 'You can tell us from 15 minutes before your time.');
  if (!t.arrived_at && ['booked', 'called'].includes(t.status)) {
    await transition(c.env.DB, shop.id, t.id, ['booked', 'called'], { arrived_at: iso(now) }, { type: 'arrived', data: { by: 'guest' }, now });
  }
  const fresh = await c.env.DB.prepare('SELECT * FROM tickets WHERE id = ? AND shop_id = ?').bind(t.id, shop.id).first<TicketRow>();
  return c.json(await bookingView(c, fresh as TicketRow, shop, now));
});

guest.post('/api/b/:token/cancel', async (c) => {
  const now = nowOf(c);
  const found = await bookingByToken(c);
  if (!found) return fail(c, 404, 'not_found', 'We can\'t find that booking.');
  const { t, shop } = found;
  if (await transition(c.env.DB, shop.id, t.id, ['booked', 'called'], { status: 'cancelled', closed_at: iso(now) }, { type: 'cancel', data: { by: 'guest', from: t.status }, now })) {
    await afterChange(c, shop.id);
  }
  const fresh = await c.env.DB.prepare('SELECT * FROM tickets WHERE id = ? AND shop_id = ?').bind(t.id, shop.id).first<TicketRow>();
  return c.json(await bookingView(c, fresh as TicketRow, shop, now));
});

function icsEscape(s: string) {
  return s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
}
function icsDate(epoch: number) {
  return new Date(epoch).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

guest.get('/api/b/:token/ics', async (c) => {
  const found = await bookingByToken(c);
  if (!found) return fail(c, 404, 'not_found', 'We can\'t find that booking.');
  const { t, shop } = found;
  const ctx = await loadContext(c.env.DB, shop, nowOf(c));
  const start = fromIso(t.booked_at) as number;
  const end = fromIso(t.booked_end) ?? start + 30 * MIN;
  const manage = appUrl(c.env, `/s/${shop.slug}/b/${t.token}`);
  const body = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//shdw.studios//Chairline//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${t.id}@chairline`,
    `DTSTAMP:${icsDate(Date.now())}`,
    `DTSTART:${icsDate(start)}`,
    `DTEND:${icsDate(end)}`,
    `SUMMARY:${icsEscape(`${serviceName(ctx, t.service_id)} with ${barberName(ctx, t.barber_pref)} at ${shop.name}`)}`,
    `LOCATION:${icsEscape(shop.name)}`,
    `DESCRIPTION:${icsEscape(`Running late or can't make it? ${manage}`)}`,
    `URL:${manage}`,
    'END:VEVENT', 'END:VCALENDAR', ''
  ].join('\r\n');
  return new Response(body, {
    headers: {
      'content-type': 'text/calendar; charset=utf-8',
      'content-disposition': 'attachment; filename="chairline-booking.ics"',
      'cache-control': 'no-store'
    }
  });
});

// ── Shortlink from texts: /t/{shortcode} ─────────────────────────────────────

guest.get('/t/:code', async (c) => {
  const code = c.req.param('code');
  if (!/^[A-Za-z0-9]{6,16}$/.test(code)) return c.redirect('/', 302);
  const t = await c.env.DB.prepare('SELECT t.token, t.booked_at, s.slug FROM tickets t JOIN shops s ON s.id = t.shop_id WHERE t.shortcode = ?')
    .bind(code).first<{ token: string; booked_at: string | null; slug: string }>();
  if (!t) return c.redirect('/', 302);
  return c.redirect(`/s/${t.slug}/${t.booked_at ? 'b' : 't'}/${t.token}`, 302);
});
