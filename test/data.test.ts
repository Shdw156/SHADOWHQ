// Phase 1 — data layer tests with the Northgate seed on a real local D1 database.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { makeDb, seed, SAT_1420, MIN } from './helpers.ts';
import type { TestDb } from './helpers.ts';
import {
  getShopBySlug, loadContext, estimatesById, joinChoices, slotsFor, nextFor, seatTargetFor, runsInto, overdue,
  textsDue, walkinQueue, minutesFor, loadBookingWindow, nextFreeFromWindow, dayWindow
} from '../src/data/context.ts';
import { createBooking, createWalkin, rateHit, transition } from '../src/data/writes.ts';
import { sampleBookingDay } from '../src/seed.ts';
import { localToEpoch, localDate } from '../src/lib/time.ts';
import type { ShopRow } from '../src/data/rows.ts';

let t: TestDb;
let db: D1Database;
const at = (h: number, m: number) => Date.UTC(2026, 11, 5, h, m); // Saturday 5 Dec 2026 (GMT)

beforeAll(async () => { t = await makeDb(); db = t.db; });
afterAll(async () => { await t.mf.dispose(); });
beforeEach(async () => { await seed(db, SAT_1420); });

async function shop(): Promise<ShopRow> {
  return (await getShopBySlug(db, 'northgate')) as ShopRow;
}

describe('seed', () => {
  test('loads the Concept shop with 3 barbers, 3 services, 7 days of hours and 4 bookings', async () => {
    const s = await shop();
    expect(s.name).toBe('Northgate Barbers');
    expect(s.is_concept).toBe(1);
    expect(s.bookings_on).toBe(1);
    expect(s.first_free_on).toBe(1);
    const ctx = await loadContext(db, s, SAT_1420);
    expect(ctx.barbers.map((b) => [b.name, b.chair])).toEqual([['Dan', 1], ['Kofi', 2], ['Reece', 3]]);
    expect(ctx.services.map((v) => [v.name, v.defaultMinutes])).toEqual([['Skin fade', 30], ['Haircut', 25], ['Beard trim', 15]]);
    expect(ctx.hours).toHaveLength(7);
    const bookings = ctx.tickets.filter((x) => x.bookedAt != null);
    expect(bookings).toHaveLength(4);
    expect(new Set(bookings.map((b) => b.barberPref)).size).toBe(3); // spread across the barbers
    for (const b of bookings) expect(b.bookedAt!).toBeGreaterThan(SAT_1420); // all still to come
  });

  test('sample bookings are relative to now: today when there is time, else the next open day', () => {
    expect(sampleBookingDay(SAT_1420).date).toBe('2026-12-05');
    expect(sampleBookingDay(SAT_1420).base).toBe(at(15, 0)); // 2:20 + 35 min → next 15-minute step
    expect(sampleBookingDay(at(17, 30)).date).toBe('2026-12-06'); // Saturday closes at 6pm
  });

  test('opening hours: Saturday 8:30–6, Sunday 10–4, weekdays 9–7 (UK time)', async () => {
    const ctx = await loadContext(db, await shop(), SAT_1420);
    expect(ctx.day).toEqual({ opensAt: at(8, 30), closesAt: at(18, 0) });
    expect(dayWindow(ctx.hours, new Set(), '2026-12-06', ctx.tz)).toEqual({ opensAt: Date.UTC(2026, 11, 6, 10), closesAt: Date.UTC(2026, 11, 6, 16) });
    expect(dayWindow(ctx.hours, new Set(['2026-12-07']), '2026-12-07', ctx.tz)).toBeNull(); // holiday closure
  });
});

describe('engine calls through the data layer', () => {
  test('estimateQueue: bookings hold their time; walk-ins are fitted around them', async () => {
    await seed(db, SAT_1420, true);
    const ctx = await loadContext(db, await shop(), SAT_1420);
    const est = estimatesById(ctx);
    const theo = ctx.tickets.find((x) => x.name === 'Theo')!;
    expect(est.get(theo.id)!.position).toBe(0);
    expect(est.get(theo.id)!.startAt).toBeGreaterThanOrEqual(theo.bookedAt!);
    const line = walkinQueue(ctx);
    expect(line.map((x) => x.name)).toEqual(['Leon', 'Amir', 'Sam', 'Jordan', 'Tyler']);
    expect(line.map((x) => est.get(x.id)!.position)).toEqual([1, 2, 3, 4, 5]);
  });

  test('joinEstimates: First free plus each working barber who does the service', async () => {
    const ctx = await loadContext(db, await shop(), SAT_1420);
    expect(joinChoices(ctx, 'svc_fade').map((c) => c.barberPref)).toEqual([null, 'brb_dan', 'brb_reece']); // Kofi doesn't do fades
    expect(joinChoices(ctx, 'svc_cut').map((c) => c.barberPref)).toEqual([null, 'brb_dan', 'brb_kofi', 'brb_reece']);
    await db.prepare('UPDATE shops SET first_free_on = 0').run();
    const ctx2 = await loadContext(db, await shop(), SAT_1420);
    expect(joinChoices(ctx2, 'svc_cut').map((c) => c.barberPref)).toEqual(['brb_dan', 'brb_kofi', 'brb_reece']);
  });

  test('availableSlots: skips the barber\'s bookings and the 30-minute notice', async () => {
    const ctx = await loadContext(db, await shop(), SAT_1420);
    const slots = await slotsFor(db, ctx, { barberId: 'brb_dan', serviceId: 'svc_fade', date: '2026-12-05' });
    expect(slots[0]).toBe(at(15, 30)); // 3:00 is Theo's; 2:50 notice → 3:00 is the first step
    expect(slots).not.toContain(at(14, 45));
    expect(slots.at(-1)).toBe(at(17, 30)); // a fade must finish by 6pm
    expect(await slotsFor(db, ctx, { barberId: 'brb_kofi', serviceId: 'svc_fade', date: '2026-12-05' })).toEqual([]);
    expect(await slotsFor(db, ctx, { barberId: 'brb_reece', serviceId: 'svc_cut', date: '2026-12-06' })).toEqual([]); // Reece is off Sundays
    expect(await slotsFor(db, ctx, { barberId: 'brb_dan', serviceId: 'svc_cut', date: '2026-12-19' })).toEqual([]); // beyond 14 days
  });

  test('slots respect the last booking time', async () => {
    await db.prepare("UPDATE shops SET last_booking = '16:00'").run();
    const ctx = await loadContext(db, await shop(), SAT_1420);
    const slots = await slotsFor(db, ctx, { barberId: 'brb_dan', serviceId: 'svc_cut', date: '2026-12-05' });
    expect(slots.at(-1)).toBe(at(16, 0));
  });

  test('next free time per barber over the booking window', async () => {
    const ctx = await loadContext(db, await shop(), SAT_1420);
    const win = await loadBookingWindow(db, ctx, ctx.today, '2026-12-18');
    expect(nextFreeFromWindow(ctx, win, 'brb_dan', 'svc_fade')).toBe(at(15, 30));
    expect(nextFreeFromWindow(ctx, win, 'brb_kofi', 'svc_cut')).toBe(at(15, 45)); // Ellis 3:15–3:40
  });

  test('nextForChair, seatTarget, runsIntoBooking, isBookingOverdue', async () => {
    const s = await shop();
    // A beard trim walk-in for Dan (fits before Theo at 3:00) and a fade (doesn't).
    await createWalkin(db, { shopId: s.id, day: '2026-12-05', name: 'Fadeguy', phone: null, source: 'walkin', serviceId: 'svc_fade', barberPref: 'brb_dan', addedBy: 'staff', now: SAT_1420 - 5 * MIN, position: 1 });
    await createWalkin(db, { shopId: s.id, day: '2026-12-05', name: 'Beardguy', phone: null, source: 'walkin', serviceId: 'svc_beard', barberPref: 'brb_dan', addedBy: 'staff', now: SAT_1420 - 4 * MIN, position: 2 });
    let ctx = await loadContext(db, s, SAT_1420);
    expect(nextFor(ctx, 'brb_dan')!.name).toBe('Fadeguy'); // 2:20 + 30 min finishes before Theo's 3:00
    const fade = ctx.tickets.find((x) => x.name === 'Fadeguy')!;
    expect(seatTargetFor(ctx, fade)).toBe('brb_dan');
    expect(runsInto(ctx, 'brb_dan', 'svc_fade')).toBeNull(); // 2:20 + 30 = 2:50, before 3:00
    ctx = await loadContext(db, s, at(14, 40));
    expect(runsInto(ctx, 'brb_dan', 'svc_fade')!.name).toBe('Theo'); // 2:40 + 30 runs past 3:00
    expect(nextFor(ctx, 'brb_dan')!.name).toBe('Beardguy'); // the fade no longer fits before 3:00; the beard trim does
    const ctx3 = await loadContext(db, s, at(14, 56));
    expect(nextFor(ctx3, 'brb_dan')!.name).toBe('Theo'); // due within 5 minutes
    const theo = ctx.tickets.find((x) => x.name === 'Theo')!;
    expect(overdue(ctx, theo)).toBe(false);
    const later = await loadContext(db, s, at(15, 11));
    expect(overdue(later, later.tickets.find((x) => x.name === 'Theo')!)).toBe(true);
    expect(minutesFor(ctx, 'brb_dan', 'svc_fade')).toBe(30);
  });

  test('shouldSendNear: the booking reminder is due an hour before; walk-in near text at 2nd in line', async () => {
    const s = await shop();
    const ctx = await loadContext(db, s, at(14, 5)); // Theo's 3:00 is 55 min away
    const due = textsDue(ctx, 10).map((x) => x.name);
    expect(due).toContain('Theo');
    expect(due).not.toContain('Nia'); // no mobile, no reminder
    expect(textsDue(ctx, 0)).toEqual([]); // allowance used up
    await createWalkin(db, { shopId: s.id, day: '2026-12-05', name: 'Remote', phone: '+447700900555', source: 'remote', serviceId: 'svc_cut', barberPref: null, addedBy: 'guest', now: SAT_1420, position: 1 });
    const ctx2 = await loadContext(db, s, SAT_1420);
    expect(textsDue(ctx2, 10).map((x) => x.name)).toContain('Remote');
  });
});

describe('writes', () => {
  test('one active walk-in per phone per shop: joining again returns the same ticket', async () => {
    const s = await shop();
    const w = { shopId: s.id, day: '2026-12-05', name: 'Jo', phone: '+447700900321', source: 'remote' as const, serviceId: 'svc_cut', barberPref: null, addedBy: 'guest' as const, now: SAT_1420, position: 1 };
    const a = await createWalkin(db, w);
    const b = await createWalkin(db, { ...w, name: 'Jo again' });
    expect(a.created).toBe(true);
    expect(b.created).toBe(false);
    expect(b.ticket.id).toBe(a.ticket.id);
    expect(a.ticket.token.length).toBeGreaterThanOrEqual(22);
    expect(a.ticket.display_no).toBe(5); // 4 bookings today already took 1–4
    const ev = await db.prepare("SELECT data FROM events WHERE ticket_id = ? AND type = 'join'").bind(a.ticket.id).first<{ data: string }>();
    expect(JSON.parse(ev!.data).position).toBe(1);
  });

  test('conditional insert: two bookings can never take the same time', async () => {
    const s = await shop();
    const base = { shopId: s.id, barberId: 'brb_dan', serviceId: 'svc_fade', date: '2026-12-05', minutes: 30, addedBy: 'guest' as const, now: SAT_1420 };
    const first = await createBooking(db, { ...base, startAt: at(15, 30), name: 'A', phone: '+447700900201' });
    expect(first.ok).toBe(true);
    const clash = await createBooking(db, { ...base, startAt: at(15, 45), name: 'B', phone: '+447700900202' });
    expect(clash).toEqual({ ok: false, reason: 'taken' });
    const theo = await createBooking(db, { ...base, startAt: at(14, 45), name: 'C', phone: '+447700900203' }); // runs into Theo at 3:00
    expect(theo.ok).toBe(false);
    const fine = await createBooking(db, { ...base, startAt: at(16, 0), name: 'D', phone: '+447700900204' });
    expect(fine.ok).toBe(true);
    const otherBarber = await createBooking(db, { ...base, barberId: 'brb_reece', startAt: at(15, 0), name: 'E', phone: '+447700900205' });
    expect(otherBarber.ok).toBe(true); // a different barber's chair is free at 3:00
  });

  test('race: 12 people booking the same time at once — exactly one succeeds', async () => {
    const s = await shop();
    const tries = Array.from({ length: 12 }, (_, i) => createBooking(db, {
      shopId: s.id, barberId: 'brb_reece', serviceId: 'svc_cut', date: '2026-12-05', startAt: at(16, 45), minutes: 25,
      name: 'R' + i, phone: '+4477009003' + String(10 + i), addedBy: 'guest', now: SAT_1420
    }));
    const res = await Promise.all(tries);
    expect(res.filter((r) => r.ok)).toHaveLength(1);
    const rows = await db.prepare("SELECT COUNT(*) AS n FROM tickets WHERE barber_pref = 'brb_reece' AND booked_at = ?").bind(new Date(at(16, 45)).toISOString()).first<{ n: number }>();
    expect(rows!.n).toBe(1);
  });

  test('a cancelled booking frees its time', async () => {
    const s = await shop();
    const ctx = await loadContext(db, s, SAT_1420);
    const theo = ctx.ticketRows.find((x) => x.name === 'Theo')!;
    expect(await transition(db, s.id, theo.id, ['booked'], { status: 'cancelled', closed_at: new Date(SAT_1420).toISOString() }, { type: 'cancel', now: SAT_1420 })).toBe(true);
    expect(await transition(db, s.id, theo.id, ['booked'], { status: 'cancelled' }, { type: 'cancel', now: SAT_1420 })).toBe(false); // already done
    const slots = await slotsFor(db, await loadContext(db, s, SAT_1420), { barberId: 'brb_dan', serviceId: 'svc_fade', date: '2026-12-05' });
    expect(slots[0]).toBe(at(15, 0));
  });

  test('one upcoming booking per phone per shop', async () => {
    const s = await shop();
    const base = { shopId: s.id, barberId: 'brb_dan', serviceId: 'svc_cut', date: '2026-12-05', minutes: 25, addedBy: 'guest' as const, now: SAT_1420, name: 'P', phone: '+447700900999' };
    expect((await createBooking(db, { ...base, startAt: at(16, 0) })).ok).toBe(true);
    const again = await createBooking(db, { ...base, startAt: at(17, 0) });
    expect(again.ok).toBe(false);
    expect(again.ok === false && again.reason).toBe('has_booking');
  });

  test('rate limits count within a window and reset after it', async () => {
    const key = 'test:' + Math.random();
    for (let i = 0; i < 5; i++) expect(await rateHit(db, key, 5, 600, SAT_1420 + i)).toBe(true);
    expect(await rateHit(db, key, 5, 600, SAT_1420 + 10)).toBe(false);
    expect(await rateHit(db, key, 5, 600, SAT_1420 + 11 * MIN)).toBe(true);
  });
});

describe('UK time and the clocks changing (§15)', () => {
  test('a booking made in October (BST) for a day in November (GMT) lands at the right wall-clock time', async () => {
    const s = await shop();
    const october = Date.UTC(2026, 9, 20, 10, 0); // Tue 20 Oct 2026, 11:00 BST
    const ctx = await loadContext(db, { ...s, book_days_ahead: 28 }, october);
    expect(localDate(october, 'Europe/London')).toBe('2026-10-20');
    const slots = await slotsFor(db, ctx, { barberId: 'brb_dan', serviceId: 'svc_cut', date: '2026-11-02' });
    expect(slots[0]).toBe(Date.UTC(2026, 10, 2, 9, 0)); // 9:00 GMT = 09:00Z
    const octSlots = await slotsFor(db, ctx, { barberId: 'brb_dan', serviceId: 'svc_cut', date: '2026-10-21' });
    expect(octSlots[0]).toBe(Date.UTC(2026, 9, 21, 8, 0)); // 9:00 BST = 08:00Z
  });

  test('opening times on both clock-change Sundays', async () => {
    const ctx = await loadContext(db, await shop(), SAT_1420);
    expect(dayWindow(ctx.hours, new Set(), '2026-10-25', 'Europe/London')!.opensAt).toBe(Date.UTC(2026, 9, 25, 10)); // GMT from 2am
    expect(dayWindow(ctx.hours, new Set(), '2027-03-28', 'Europe/London')!.opensAt).toBe(Date.UTC(2027, 2, 28, 9)); // BST from 1am
    expect(localToEpoch('2026-10-24', '18:00', 'Europe/London')).toBe(Date.UTC(2026, 9, 24, 17));
  });
});
