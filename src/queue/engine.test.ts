// Run: npm test (Vitest). Originally node:test; only the import of `test` changed.
import { test } from 'vitest';
import assert from 'node:assert/strict';
import {
  orderQueue, updateAverage, estimateQueue, joinEstimates, canJoin, applyLate, shouldSendNear,
  seatTarget, nextForChair, ticketsToExpire, normaliseUkMobile, ordinal, nearTextBody, displayWaitMinutes,
  availableSlots, bookingReminderBody, isBookingOverdue, bookingStart, runsIntoBooking
} from './engine.ts';
import type { Ticket, Barber, Service, Averages } from './engine.ts';

const MIN = 60_000;
const NOW = Date.UTC(2026, 10, 28, 14, 20); // Sat 28 Nov 2026, 2:20pm UK
const services: Service[] = [
  { id: 'fade', name: 'Skin fade', defaultMinutes: 30 },
  { id: 'cut', name: 'Haircut', defaultMinutes: 25 },
  { id: 'beard', name: 'Beard trim', defaultMinutes: 15 }
];
const barbers = (over: Partial<Record<string, Partial<Barber>>> = {}): Barber[] => [
  { id: 'dan', name: 'Dan', chair: 1, working: true, breakUntil: null, ...over.dan },
  { id: 'kofi', name: 'Kofi', chair: 2, working: true, breakUntil: null, ...over.kofi },
  { id: 'reece', name: 'Reece', chair: 3, working: true, breakUntil: null, ...over.reece }
];
const noAvg: Averages = {};
let seq = 0;
function tk(p: Partial<Ticket>): Ticket {
  seq += 1;
  return {
    id: p.id ?? 't' + seq, name: p.name ?? 'Guest' + seq, source: p.source ?? 'remote',
    phone: p.phone === undefined ? '+447700900' + String(100 + seq) : p.phone,
    serviceId: p.serviceId ?? 'fade', barberPref: p.barberPref ?? null, status: p.status ?? 'waiting',
    joinedAt: p.joinedAt ?? NOW - (100 - seq) * MIN, lateUntil: p.lateUntil ?? null,
    sortOverride: p.sortOverride ?? null, nearSentAt: p.nearSentAt ?? null, calledAt: p.calledAt ?? null,
    seatedAt: p.seatedAt ?? null, chairBarberId: p.chairBarberId ?? null,
    bookedAt: p.bookedAt ?? null, arrivedAt: p.arrivedAt ?? null, bookedEnd: p.bookedEnd ?? null
  };
}
const byId = (est: ReturnType<typeof estimateQueue>) => Object.fromEntries(est.map((e) => [e.ticketId, e]));

test('orderQueue keeps open tickets in join order and respects staff reordering', () => {
  const a = tk({ id: 'a', joinedAt: NOW - 30 * MIN });
  const b = tk({ id: 'b', joinedAt: NOW - 20 * MIN });
  const c = tk({ id: 'c', joinedAt: NOW - 10 * MIN, sortOverride: NOW - 40 * MIN }); // moved to the top
  const done = tk({ id: 'd', joinedAt: NOW - 50 * MIN, status: 'done' });
  assert.deepEqual(orderQueue([a, b, c, done]).map((t) => t.id), ['c', 'a', 'b']);
});

test('updateAverage blends 70/30, ignores mis-taps, clamps silly values', () => {
  assert.equal(updateAverage(30, 40), 33);
  assert.equal(updateAverage(30, 2), 30);
  assert.equal(updateAverage(30, 500), 57);
  assert.equal(updateAverage(30, 4), 23); // clamped up to 5
});

test('all chairs free: first three go now, the fourth waits for the first chair', () => {
  const ts = [tk({ id: 'a' }), tk({ id: 'b' }), tk({ id: 'c' }), tk({ id: 'd' })];
  const e = byId(estimateQueue({ now: NOW, barbers: barbers(), services, averages: noAvg, tickets: ts }));
  assert.equal(e.a.startAt, NOW); assert.equal(e.a.barberId, 'dan');
  assert.equal(e.b.startAt, NOW); assert.equal(e.b.barberId, 'kofi');
  assert.equal(e.c.startAt, NOW); assert.equal(e.c.barberId, 'reece');
  assert.equal(e.d.startAt, NOW + 30 * MIN);
  assert.deepEqual([e.a.position, e.d.position], [1, 4]);
});

test('barber in the chair and barber on break are both allowed for', () => {
  const seated = tk({ id: 's', status: 'seated', chairBarberId: 'dan', seatedAt: NOW - 10 * MIN, serviceId: 'fade' });
  const A = tk({ id: 'A', barberPref: 'dan', serviceId: 'cut' });
  const B = tk({ id: 'B', serviceId: 'cut' });
  const C = tk({ id: 'C', serviceId: 'fade' });
  const e = byId(estimateQueue({
    now: NOW, barbers: barbers({ reece: { breakUntil: NOW + 15 * MIN } }), services, averages: noAvg, tickets: [seated, A, B, C]
  }));
  assert.equal(e.A.startAt, NOW + 20 * MIN); assert.equal(e.A.barberId, 'dan');
  assert.equal(e.B.startAt, NOW); assert.equal(e.B.barberId, 'kofi');
  assert.equal(e.C.startAt, NOW + 15 * MIN); assert.equal(e.C.barberId, 'reece');
});

test('a cut that is running over still shows at least 2 minutes left', () => {
  const seated = tk({ status: 'seated', chairBarberId: 'dan', seatedAt: NOW - 60 * MIN, serviceId: 'fade' });
  const A = tk({ id: 'A', barberPref: 'dan' });
  const e = byId(estimateQueue({ now: NOW, barbers: barbers(), services, averages: noAvg, tickets: [seated, A] }));
  assert.equal(e.A.startAt, NOW + 2 * MIN);
});

test('everyone choosing one barber queues behind that barber only', () => {
  const ts = [tk({ id: 'k1', barberPref: 'kofi', serviceId: 'cut' }), tk({ id: 'k2', barberPref: 'kofi', serviceId: 'cut' }), tk({ id: 'k3', barberPref: 'kofi', serviceId: 'cut' })];
  const e = byId(estimateQueue({ now: NOW, barbers: barbers(), services, averages: noAvg, tickets: ts }));
  assert.deepEqual([e.k1.startAt, e.k2.startAt, e.k3.startAt], [NOW, NOW + 25 * MIN, NOW + 50 * MIN]);
});

test('learned averages are used instead of defaults', () => {
  const avg: Averages = { kofi: { fade: 40 } };
  const ts = [tk({ id: 'x', barberPref: 'kofi' }), tk({ id: 'y', barberPref: 'kofi' })];
  const e = byId(estimateQueue({ now: NOW, barbers: barbers(), services, averages: avg, tickets: ts }));
  assert.equal(e.y.startAt, NOW + 40 * MIN);
});

test('a late guest keeps their number but the person behind can go first', () => {
  const only = barbers({ kofi: { working: false }, reece: { working: false } });
  const late = applyLate(tk({ id: 'late' }), NOW);
  const next = tk({ id: 'next' });
  const e = byId(estimateQueue({ now: NOW, barbers: only, services, averages: noAvg, tickets: [late, next] }));
  assert.equal(e.next.startAt, NOW);
  assert.equal(e.late.startAt, NOW + 30 * MIN);
  assert.equal(e.late.position, 1); // still shown as 1st in the list
  assert.equal(applyLate(late, NOW + 5 * MIN).lateUntil, NOW + 10 * MIN); // only once
});

test('a late guest who is back in time keeps their place', () => {
  const only = barbers({ kofi: { working: false }, reece: { working: false } });
  const seated = tk({ status: 'seated', chairBarberId: 'dan', seatedAt: NOW, serviceId: 'fade' }); // Dan free at +30
  const late = applyLate(tk({ id: 'late' }), NOW); // ready at +10
  const next = tk({ id: 'next' });
  const e = byId(estimateQueue({ now: NOW, barbers: only, services, averages: noAvg, tickets: [seated, late, next] }));
  assert.equal(e.late.startAt, NOW + 30 * MIN);
  assert.equal(e.next.startAt, NOW + 60 * MIN);
});

test('a called guest is placed on their chair first', () => {
  const called = tk({ id: 'c', status: 'called', chairBarberId: 'reece', calledAt: NOW });
  const w = tk({ id: 'w', barberPref: 'reece' });
  const e = byId(estimateQueue({ now: NOW, barbers: barbers(), services, averages: noAvg, tickets: [w, called] }));
  assert.equal(e.c.startAt, NOW);
  assert.equal(e.w.startAt, NOW + 30 * MIN);
});

test('no working barbers gives no estimates', () => {
  const none = barbers({ dan: { working: false }, kofi: { working: false }, reece: { working: false } });
  assert.deepEqual(estimateQueue({ now: NOW, barbers: none, services, averages: noAvg, tickets: [tk({})] }), []);
});

test('join page estimates for each choice', () => {
  const seated = tk({ status: 'seated', chairBarberId: 'dan', seatedAt: NOW - 10 * MIN, serviceId: 'fade' });
  const res = joinEstimates({ now: NOW, barbers: barbers(), services, averages: noAvg, tickets: [seated], serviceId: 'cut' });
  const by = Object.fromEntries(res.map((r) => [String(r.barberPref), r.waitMinutes]));
  assert.equal(by['null'], 0);
  assert.equal(by['dan'], 20);
  assert.equal(by['kofi'], 0);
  assert.equal(displayWaitMinutes(NOW + 11 * MIN, NOW), 15);
});

test('canJoin: paused, closed, full, ok', () => {
  const day = { opensAt: NOW - 5 * 60 * MIN, closesAt: NOW + 3 * 60 * MIN };
  assert.deepEqual(canJoin({ paused: true, now: NOW, day, newGuestStartAt: NOW }), { ok: false, reason: 'paused' });
  assert.deepEqual(canJoin({ paused: false, now: NOW, day: null, newGuestStartAt: NOW }), { ok: false, reason: 'closed' });
  assert.deepEqual(canJoin({ paused: false, now: day.closesAt, day, newGuestStartAt: NOW }), { ok: false, reason: 'closed' });
  assert.deepEqual(canJoin({ paused: false, now: NOW, day, newGuestStartAt: day.closesAt }), { ok: false, reason: 'full' });
  assert.deepEqual(canJoin({ paused: false, now: NOW, day, newGuestStartAt: NOW + 30 * MIN }), { ok: true });
});

test('near text: sent at 2nd in line or within 15 minutes, never twice, never to walk-ins', () => {
  const t = tk({});
  const base = { ticket: t, now: NOW, allowanceLeft: 10, shopOpen: true };
  assert.equal(shouldSendNear({ ...base, estimate: { ticketId: t.id, position: 2, startAt: NOW + 40 * MIN, barberId: 'dan' } }), true);
  assert.equal(shouldSendNear({ ...base, estimate: { ticketId: t.id, position: 5, startAt: NOW + 14 * MIN, barberId: 'dan' } }), true);
  assert.equal(shouldSendNear({ ...base, estimate: { ticketId: t.id, position: 5, startAt: NOW + 40 * MIN, barberId: 'dan' } }), false);
  const e = { ticketId: t.id, position: 1, startAt: NOW, barberId: 'dan' };
  assert.equal(shouldSendNear({ ...base, ticket: { ...t, nearSentAt: NOW - MIN }, estimate: e }), false);
  assert.equal(shouldSendNear({ ...base, ticket: { ...t, source: 'walkin', phone: null }, estimate: e }), false);
  assert.equal(shouldSendNear({ ...base, allowanceLeft: 0, estimate: e }), false);
  assert.equal(shouldSendNear({ ...base, shopOpen: false, estimate: e }), false);
  assert.equal(shouldSendNear({ ...base, estimate: undefined }), false);
});

test('seatTarget: matches choice, skips busy and break chairs, called guests keep their chair', () => {
  const seated = tk({ status: 'seated', chairBarberId: 'dan', seatedAt: NOW });
  const wantsDan = tk({ barberPref: 'dan' });
  const anyone = tk({});
  const bs = barbers({ kofi: { breakUntil: NOW + 10 * MIN } });
  const all = [seated, wantsDan, anyone];
  assert.equal(seatTarget(wantsDan, bs, all, NOW), null);
  assert.equal(seatTarget(anyone, bs, all, NOW), 'reece');
  const called = tk({ status: 'called', chairBarberId: 'kofi' });
  assert.equal(seatTarget(called, barbers(), [called], NOW), 'kofi');
});

test('nextForChair skips guests waiting for another barber', () => {
  const a = tk({ id: 'a', barberPref: 'dan' });
  const b = tk({ id: 'b', barberPref: null });
  assert.equal(nextForChair('kofi', [a, b])?.id, 'b');
  assert.equal(nextForChair('dan', [a, b])?.id, 'a');
  assert.equal(nextForChair('reece', [a]), null);
});

test('no-show then undo restores the same order', () => {
  const ts = [tk({ id: 'a' }), tk({ id: 'b' }), tk({ id: 'c' })];
  const without = ts.map((t) => (t.id === 'b' ? { ...t, status: 'no_show' as const } : t));
  assert.deepEqual(orderQueue(without).map((t) => t.id), ['a', 'c']);
  assert.deepEqual(orderQueue(ts).map((t) => t.id), ['a', 'b', 'c']);
});

test('leaving removes the guest and everyone behind moves up', () => {
  const ts = [tk({ id: 'a' }), tk({ id: 'b' }), tk({ id: 'c' }), tk({ id: 'd' })];
  const left = ts.map((t) => (t.id === 'a' ? { ...t, status: 'left' as const } : t));
  const e = byId(estimateQueue({ now: NOW, barbers: barbers(), services, averages: noAvg, tickets: left }));
  assert.equal(e.b.position, 1);
  assert.equal(e.d.position, 3);
  assert.equal(e.d.startAt, NOW);
});

test('end of day expires open tickets one hour after closing', () => {
  const day = { opensAt: NOW - 6 * 60 * MIN, closesAt: NOW };
  const ts = [tk({ id: 'a' }), tk({ id: 'b', status: 'done' })];
  assert.deepEqual(ticketsToExpire(ts, NOW + 59 * MIN, day), []);
  assert.deepEqual(ticketsToExpire(ts, NOW + 60 * MIN, day), ['a']);
});

test('UK mobile validation', () => {
  assert.equal(normaliseUkMobile('07700 900123'), '+447700900123');
  assert.equal(normaliseUkMobile('+44 7700-900123'), '+447700900123');
  assert.equal(normaliseUkMobile('0044 7700 900123'), '+447700900123');
  assert.equal(normaliseUkMobile('0161 123 4567'), null);
  assert.equal(normaliseUkMobile('0770090012'), null);
});

test('ordinals', () => {
  assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 22, 23].map(ordinal), ['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '23rd']);
});

test('the text fits one SMS segment and uses only GSM characters', () => {
  const body = nearTextBody({ name: 'Christopher', shop: 'Northgate Barbers', holdMinutes: 10, link: 'chairline.tcfcore.com/t/AB12CD' });
  assert.ok(body.length <= 160, `length ${body.length}`);
  assert.match(body, /^[A-Za-z0-9 .,'\-:\/]+$/);
  assert.ok(!/offer|discount|review/i.test(body));
});

// ───────────────────────── Bookings + walk-ins (§7.8) ─────────────────────────
const bk = (p: Partial<Ticket>) => tk({ status: 'booked', barberPref: 'dan', joinedAt: NOW - 24 * 60 * MIN, ...p });
const danOnly = () => barbers({ kofi: { working: false }, reece: { working: false } });
const sim = (b: Barber[], tickets: Ticket[]) => byId(estimateQueue({ now: NOW, barbers: b, services, averages: noAvg, tickets }));

test('a booking holds its time: a walk-in fade that would run into it goes after', () => {
  const e = sim(danOnly(), [bk({ id: 'B', bookedAt: NOW + 20 * MIN }), tk({ id: 'w', serviceId: 'fade' })]);
  assert.equal(e.B.startAt, NOW + 20 * MIN);
  assert.equal(e.B.position, 0);
  assert.equal(e.w.startAt, NOW + 50 * MIN);
  assert.equal(e.w.position, 1);
});

test('a short walk-in fills the gap before a booking', () => {
  const e = sim(danOnly(), [bk({ id: 'B', bookedAt: NOW + 20 * MIN }), tk({ id: 'w', serviceId: 'beard' })]);
  assert.equal(e.w.startAt, NOW);
  assert.equal(e.B.startAt, NOW + 20 * MIN);
});

test('gap filling keeps queue positions; the fade waits for the booking to finish', () => {
  const e = sim(danOnly(), [
    bk({ id: 'B', bookedAt: NOW + 20 * MIN }),
    tk({ id: 'f', serviceId: 'fade', joinedAt: NOW - 10 * MIN }),
    tk({ id: 'b', serviceId: 'beard', joinedAt: NOW - 5 * MIN })
  ]);
  assert.equal(e.f.position, 1);
  assert.equal(e.b.position, 2);
  assert.equal(e.b.startAt, NOW);
  assert.equal(e.f.startAt, NOW + 50 * MIN);
});

test('a cut running over pushes the booking back (2-minute floor)', () => {
  const e = sim(danOnly(), [
    tk({ id: 's', status: 'seated', seatedAt: NOW - 40 * MIN, chairBarberId: 'dan' }),
    bk({ id: 'B', bookedAt: NOW })
  ]);
  assert.equal(e.B.startAt, NOW + 2 * MIN);
});

test('walk-ins flow to the other chairs around a booking', () => {
  const b = barbers({ reece: { working: false } });
  const e = sim(b, [
    bk({ id: 'B', bookedAt: NOW + 10 * MIN }),
    tk({ id: 'w1', serviceId: 'fade', joinedAt: NOW - 10 * MIN }),
    tk({ id: 'w2', serviceId: 'fade', joinedAt: NOW - 5 * MIN })
  ]);
  assert.deepEqual([e.w1.barberId, e.w1.startAt], ['kofi', NOW]);
  assert.deepEqual([e.B.barberId, e.B.startAt], ['dan', NOW + 10 * MIN]);
  assert.deepEqual([e.w2.barberId, e.w2.startAt], ['kofi', NOW + 30 * MIN]);
});

test('a due booking goes before a waiting walk-in', () => {
  const e = sim(danOnly(), [bk({ id: 'B', bookedAt: NOW - 3 * MIN }), tk({ id: 'w', serviceId: 'beard' })]);
  assert.equal(e.B.startAt, NOW);
  assert.equal(e.w.startAt, NOW + 30 * MIN);
});

test('bookings never appear in the walk-in line', () => {
  const q = orderQueue([
    bk({ id: 'B', bookedAt: NOW + 30 * MIN }),
    bk({ id: 'C', bookedAt: NOW, status: 'called', calledAt: NOW, chairBarberId: 'dan' }),
    tk({ id: 'w' })
  ]);
  assert.deepEqual(q.map((t) => t.id), ['w']);
});

test('a called booking keeps its chair', () => {
  const e = sim(danOnly(), [
    bk({ id: 'B', bookedAt: NOW, status: 'called', calledAt: NOW, chairBarberId: 'dan' }),
    tk({ id: 'w', serviceId: 'beard' })
  ]);
  assert.equal(e.B.startAt, NOW);
  assert.equal(e.w.startAt, NOW + 30 * MIN);
});

test('availableSlots skips clashes, the notice period and closing time', () => {
  const day = { opensAt: Date.UTC(2026, 10, 28, 9), closesAt: Date.UTC(2026, 10, 28, 18) };
  const at = (h: number, m: number) => Date.UTC(2026, 10, 28, h, m);
  const slots = availableSlots({
    now: NOW, day, barber: barbers()[0], serviceId: 'fade', services, averages: noAvg,
    tickets: [bk({ bookedAt: at(15, 30) }), bk({ bookedAt: at(16, 30), status: 'cancelled' })]
  });
  assert.equal(slots[0], at(15, 0)); // 2:20pm now + 30 min notice → 3:00pm
  assert.ok(!slots.includes(at(15, 15)) && !slots.includes(at(15, 30)) && !slots.includes(at(15, 45)));
  assert.ok(slots.includes(at(16, 0)) && slots.includes(at(16, 30))); // a cancelled booking frees its time
  assert.equal(slots[slots.length - 1], at(17, 30)); // a 30-min fade must finish by 6pm
});

test('availableSlots is empty for a barber who is off or does not do the service', () => {
  const day = { opensAt: NOW - 5 * 60 * MIN, closesAt: NOW + 4 * 60 * MIN };
  const base = { now: NOW, day, serviceId: 'fade', services, averages: noAvg, tickets: [] };
  assert.deepEqual(availableSlots({ ...base, barber: { ...barbers()[0], working: false } }), []);
  assert.deepEqual(availableSlots({ ...base, barber: { ...barbers()[1], services: ['cut', 'beard'] } }), []);
});

test('the booking reminder goes once, in the last hour before the booking', () => {
  const go = (t: Ticket, shopOpen = true) => shouldSendNear({ ticket: t, estimate: undefined, now: NOW, allowanceLeft: 10, shopOpen });
  assert.equal(go(bk({ bookedAt: NOW + 60 * MIN })), true);
  assert.equal(go(bk({ bookedAt: NOW + 61 * MIN })), false);
  assert.equal(go(bk({ bookedAt: NOW + 30 * MIN, nearSentAt: NOW - MIN })), false);
  assert.equal(go(bk({ bookedAt: NOW - MIN })), false);
  assert.equal(go(bk({ bookedAt: NOW + 30 * MIN }), false), true); // early-morning booking, shop not open yet
  assert.equal(go(bk({ bookedAt: NOW + 30 * MIN, phone: null })), false);
  assert.equal(shouldSendNear({ ticket: bk({ bookedAt: NOW + 30 * MIN }), estimate: undefined, now: NOW, allowanceLeft: 0, shopOpen: true }), false);
});

test('booking reminder fits one GSM text', () => {
  const body = bookingReminderBody({ name: 'Marcus', shop: 'Fade Room', time: '3:40pm', barber: 'Dan', link: 'chairline.tcfcore.com/b/x7k2p9' });
  assert.ok(body.length <= 160, String(body.length));
  assert.match(body, /^[A-Za-z0-9 .,:?'\/!-]+$/);
});

test('nextForChair: due booking first, then a walk-in that fits, otherwise wait for the booking', () => {
  const ctx = { now: NOW, barbers: danOnly(), services, averages: noAvg };
  const w = tk({ id: 'w', serviceId: 'fade' });
  const beard = tk({ id: 'beard', serviceId: 'beard' });
  assert.equal(nextForChair('dan', [w, bk({ id: 'B', bookedAt: NOW + 3 * MIN })], ctx)?.id, 'B');
  assert.equal(nextForChair('dan', [w, beard, bk({ id: 'B', bookedAt: NOW + 20 * MIN })], ctx)?.id, 'beard');
  assert.equal(nextForChair('dan', [w, bk({ id: 'B', bookedAt: NOW + 20 * MIN })], ctx), null);
  assert.equal(nextForChair('dan', [w, bk({ id: 'B', bookedAt: NOW + 20 * MIN, arrivedAt: NOW - MIN })], ctx)?.id, 'B');
  assert.equal(nextForChair('dan', [w], ctx)?.id, 'w'); // no bookings: same as before
});

test('a barber who does not do a service is never given it', () => {
  const b = barbers({ dan: { services: ['cut', 'beard'] }, reece: { working: false } });
  const e = sim(b, [tk({ id: 'f1', serviceId: 'fade' }), tk({ id: 'f2', serviceId: 'fade', barberPref: 'dan' })]);
  assert.equal(e.f1.barberId, 'kofi');
  assert.equal(e.f2.barberId, 'kofi'); // asked for Dan, but Dan doesn't do fades → first free who does
  assert.equal(e.f2.startAt, NOW + 30 * MIN);
  const choices = joinEstimates({ now: NOW, barbers: b, services, averages: noAvg, tickets: [], serviceId: 'fade' });
  assert.deepEqual(choices.map((c) => c.barberPref), [null, 'kofi']);
});

test('First free can be switched off so guests must pick a barber', () => {
  const choices = joinEstimates({ now: NOW, barbers: barbers(), services, averages: noAvg, tickets: [], serviceId: 'cut', allowFirstFree: false });
  assert.deepEqual(choices.map((c) => c.barberPref), ['dan', 'kofi', 'reece']);
});

test('a walk-in being seated avoids a chair whose booking is due', () => {
  const b = barbers({ reece: { working: false } });
  const tickets = [bk({ bookedAt: NOW + 2 * MIN })];
  assert.equal(seatTarget(tk({ id: 'w' }), b, tickets, NOW), 'kofi');
  assert.equal(seatTarget(tk({ id: 'w' }), danOnly(), tickets, NOW), 'dan'); // only chair: staff decide
});

test('no-show flag after 10 minutes; bookings close with the day', () => {
  assert.equal(isBookingOverdue(bk({ bookedAt: NOW - 11 * MIN }), NOW), true);
  assert.equal(isBookingOverdue(bk({ bookedAt: NOW - 9 * MIN }), NOW), false);
  assert.equal(isBookingOverdue(bk({ bookedAt: NOW - 11 * MIN, arrivedAt: NOW - 12 * MIN }), NOW), false);
  const day = { opensAt: NOW - 8 * 60 * MIN, closesAt: NOW - 61 * MIN };
  assert.deepEqual(ticketsToExpire([bk({ id: 'B', bookedAt: NOW - 90 * MIN }), tk({ id: 'w' }), tk({ id: 'd', status: 'done' })], NOW, day).sort(), ['B', 'w']);
});

test('a booked guest running late: the slot waits 10 min past their time and a short walk-in can go first', () => {
  const late = applyLate(bk({ id: 'B', bookedAt: NOW }), NOW - 5 * MIN);
  assert.equal(late.lateUntil, NOW + 10 * MIN); // 10 min past the booked time, not past when they pressed it
  assert.equal(bookingStart(late), NOW + 10 * MIN);
  const e = sim(danOnly(), [late, tk({ id: 'w', serviceId: 'beard', lateUntil: null })]);
  assert.equal(e.B.startAt, NOW + 10 * MIN); // beard (15) doesn't fit in 10 min, so it waits
  const later = { ...late, lateUntil: NOW + 15 * MIN };
  const e2 = sim(danOnly(), [later, tk({ id: 'w', serviceId: 'beard' })]);
  assert.equal(e2.w.startAt, NOW);
  assert.equal(e2.B.startAt, NOW + 15 * MIN);
  assert.equal(isBookingOverdue(later, NOW + 20 * MIN), false); // grace runs from the late time
  assert.equal(isBookingOverdue(later, NOW + 26 * MIN), true);
});

test('availableSlots uses the reserved end saved with a booking, not today\'s average', () => {
  const day = { opensAt: Date.UTC(2026, 10, 28, 9), closesAt: Date.UTC(2026, 10, 28, 18) };
  const at = (h: number, m: number) => Date.UTC(2026, 10, 28, h, m);
  const tickets = [bk({ bookedAt: at(15, 0), bookedEnd: at(15, 30) })];
  const slowDan: Averages = { dan: { fade: 45, cut: 25 } }; // Dan got slower since the booking was made
  const slots = availableSlots({ now: NOW, day, barber: barbers()[0], serviceId: 'cut', services, averages: slowDan, tickets });
  assert.ok(slots.includes(at(15, 30))); // the old booking still ends at 3:30
  assert.ok(!slots.includes(at(15, 15)));
});

test('nextForChair matches the estimates: a guest whose barber is off or does not do the service can be taken by anyone', () => {
  const b = barbers({ kofi: { services: ['cut', 'beard'] }, reece: { working: false } });
  const ctx = { now: NOW, barbers: b, services, averages: noAvg };
  assert.equal(nextForChair('dan', [tk({ id: 'k', serviceId: 'fade', barberPref: 'kofi' })], ctx)?.id, 'k'); // Kofi doesn't do fades
  assert.equal(nextForChair('dan', [tk({ id: 'r', serviceId: 'cut', barberPref: 'reece' })], ctx)?.id, 'r'); // Reece is off today
  assert.equal(nextForChair('dan', [tk({ id: 'o', serviceId: 'cut', barberPref: 'kofi' })], ctx), null); // waiting for Kofi
  assert.equal(nextForChair('kofi', [tk({ id: 'f', serviceId: 'fade' })], ctx), null); // Kofi is never given a fade
});

test('runsIntoBooking: the board warns before a walk-in is seated into a booked time', () => {
  const tickets = [bk({ id: 'B', bookedAt: NOW + 20 * MIN }), bk({ id: 'C', bookedAt: NOW + 5 * MIN, status: 'cancelled' })];
  const at = (serviceId: string) => runsIntoBooking({ now: NOW, barberId: 'dan', serviceId, tickets, services, averages: noAvg });
  assert.equal(at('fade')?.id, 'B'); // 30 min would run past 20 min
  assert.equal(at('beard'), null); // 15 min finishes in time; the cancelled booking doesn't count
  assert.equal(runsIntoBooking({ now: NOW, barberId: 'kofi', serviceId: 'fade', tickets, services, averages: noAvg }), null);
});

