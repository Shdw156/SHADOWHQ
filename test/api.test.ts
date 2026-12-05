// Phase 2 — guest API end to end (Hono app + real local D1), with a test clock.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { makeDb, seed, SAT_1420, MIN } from './helpers.ts';
import type { TestDb } from './helpers.ts';
import { createApp } from '../src/app.ts';
import type { Env } from '../src/env.ts';

let t: TestDb;
let env: Env;
const app = createApp();
const at = (h: number, m: number) => Date.UTC(2026, 11, 5, h, m); // Saturday 5 Dec 2026 (GMT = UK time)
let ipSeq = 0;

async function call(method: string, path: string, opts: { body?: unknown; now?: number; ip?: string; headers?: Record<string, string> } = {}) {
  const headers: Record<string, string> = {
    'x-test-now': String(opts.now ?? SAT_1420),
    'cf-connecting-ip': opts.ip ?? `10.0.0.${ipSeq}`,
    ...(opts.body !== undefined ? { 'content-type': 'application/json' } : {}),
    ...(opts.headers ?? {})
  };
  const res = await app.request(path, { method, headers, body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined }, env);
  const text = await res.text();
  let json: any = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, json, text, headers: res.headers };
}

async function join(name: string, phone: string, extra: Record<string, unknown> = {}, now = SAT_1420) {
  return call('POST', '/api/s/northgate/tickets', { body: { name, phone, serviceId: 'svc_cut', barberPref: null, ...extra }, now });
}

beforeAll(async () => {
  t = await makeDb();
  env = { DB: t.db, SESSION_SECRET: 'test-secret-test-secret-test-secret', APP_DOMAIN: 'chairline.test', TEST_CLOCK: '1' } as Env;
});
afterAll(async () => { await t.mf.dispose(); });
beforeEach(async () => {
  ipSeq++;
  await seed(t.db, SAT_1420, true);
  await t.db.prepare('DELETE FROM rate_limits').run();
});

describe('join the line (§3.1)', () => {
  test('public page data: live count, services, barbers working today, First free first', async () => {
    const r = await call('GET', '/api/s/northgate/public');
    expect(r.status).toBe(200);
    expect(r.json.shop).toMatchObject({ slug: 'northgate', short: 'Northgate', concept: true, bookingsOn: true, firstFreeOn: true });
    expect(r.json.live).toMatchObject({ waiting: 5, open: true, paused: false });
    expect(r.json.services.map((s: any) => s.name)).toEqual(['Skin fade', 'Haircut', 'Beard trim']);
    expect(r.json.barbers.map((b: any) => b.name)).toEqual(['Dan', 'Kofi', 'Reece']);
    expect(r.json.estimates.svc_fade[0].pref).toBeNull();
    // Kofi doesn't do skin fades, so he isn't offered for one.
    expect(r.json.estimates.svc_fade.map((e: any) => e.pref)).not.toContain('brb_kofi');
    expect(r.json.estimates.svc_cut.map((e: any) => e.pref)).toContain('brb_kofi');
    expect(r.json.mine).toBeNull();
    // No phone numbers or tokens leak into the public page.
    expect(r.text).not.toMatch(/\+447/);
    expect(r.text).not.toMatch(/token/);
  });

  test('unknown shop → 404 with a friendly message', async () => {
    const r = await call('GET', '/api/s/nope/public');
    expect(r.status).toBe(404);
    expect(r.json.message).toBe("This shop link isn't right.");
  });

  test('invalid name or mobile → the exact inline message, nothing saved', async () => {
    for (const [name, phone] of [['', '07700900111'], ['Sam', '0123'], ['<b></b>', '07700900111'], ['Sam', '07700 90011']]) {
      const r = await join(name, phone);
      expect(r.status).toBe(400);
      expect(r.json.message).toBe('Add your first name and a UK mobile to hold your place.');
    }
    const n = await t.db.prepare("SELECT COUNT(*) AS n FROM tickets WHERE name = 'Sam' AND status = 'waiting' AND phone = '+447700900111'").first<{ n: number }>();
    expect(n?.n).toBe(0);
  });

  test('joins, sets the "already in" cookie, and joining again returns the same ticket', async () => {
    const r = await join('Jordan', '07700 900 123');
    expect(r.status).toBe(200);
    expect(r.json.url).toMatch(/^\/s\/northgate\/t\/[A-Za-z0-9_-]{22,}$/);
    expect(r.json.existing).toBe(false);
    const cookie = r.headers.get('set-cookie') ?? '';
    expect(cookie).toMatch(/cl_t_northgate=/);
    expect(cookie).toMatch(/HttpOnly/i);
    const again = await join('Jordan', '+447700900123');
    expect(again.json.token).toBe(r.json.token);
    expect(again.json.existing).toBe(true);
    const mine = await call('GET', '/api/s/northgate/public', { headers: { cookie: cookie.split(';')[0] } });
    expect(mine.json.mine.url).toBe(r.json.url);
    const row = await t.db.prepare('SELECT phone, source, added_by FROM tickets WHERE token = ?').bind(r.json.token).first<any>();
    expect(row).toEqual({ phone: '+447700900123', source: 'remote', added_by: 'guest' });
  });

  test('getting your place back again and again never hits the number\'s daily join limit (3 a day)', async () => {
    const r = await join('Jordan', '07700 900 124');
    for (let i = 0; i < 4; i++) {
      await t.db.prepare('DELETE FROM rate_limits WHERE key LIKE ?').bind('join:ip:%').run(); // a different connection each time
      const again = await join('Jordan', '07700 900 124');
      expect(again.status, `try ${i + 2}`).toBe(200);
      expect(again.json.token).toBe(r.json.token);
    }
  });

  test('names are cleaned: HTML and links are stripped', async () => {
    const r = await join('<script>x</script>Ty www.spam.com', '07700900124');
    const row = await t.db.prepare('SELECT name FROM tickets WHERE token = ?').bind(r.json.token).first<{ name: string }>();
    expect(row?.name).toBe('x Ty');
  });

  test('paused, closed and full: refused with the §3.1 messages', async () => {
    await t.db.prepare("UPDATE shops SET paused = 1 WHERE id = 'shop_northgate'").run();
    let r = await join('Ana', '07700900125');
    expect(r.status).toBe(409);
    expect(r.json.message).toBe("Northgate isn't taking online places right now. Walk-ins welcome.");
    expect((await call('GET', '/api/s/northgate/public')).json.live.message).toBe(r.json.message);
    await t.db.prepare("UPDATE shops SET paused = 0 WHERE id = 'shop_northgate'").run();
    // Saturday 7pm: closed (Sat 8:30–6). Opens Sunday 10am.
    r = await join('Ana', '07700900125', {}, at(19, 0));
    expect(r.status).toBe(409);
    expect(r.json.message).toBe("We're closed. Opens tomorrow 10:00am.");
    // 5:50pm: open, but a new guest wouldn't start before closing.
    r = await join('Ana', '07700900125', {}, at(17, 50));
    expect(r.status).toBe(409);
    expect(r.json.message).toBe('The list is full for today.');
  });

  test('rate limit: 5 joins per 10 minutes from one connection', async () => {
    const ip = '203.0.113.9';
    for (let i = 0; i < 5; i++) {
      const r = await call('POST', '/api/s/northgate/tickets', { body: { name: 'G' + i, phone: '0770090020' + i, serviceId: 'svc_cut', barberPref: null }, ip });
      expect(r.status).toBe(200);
    }
    const r = await call('POST', '/api/s/northgate/tickets', { body: { name: 'G6', phone: '07700900209', serviceId: 'svc_cut', barberPref: null }, ip });
    expect(r.status).toBe(429);
  });

  test('cross-site POSTs are refused', async () => {
    const r = await call('POST', '/api/s/northgate/tickets', {
      body: { name: 'Eve', phone: '07700900126', serviceId: 'svc_cut' }, headers: { origin: 'https://evil.example' }
    });
    expect(r.status).toBe(403);
  });
});

describe('ticket (§3.2)', () => {
  test('shows position, start position, estimate and the stub', async () => {
    const j = await join('Jordan', '07700900123', { barberPref: 'brb_dan' });
    const r = await call('GET', `/api/t/${j.json.token}`, { now: SAT_1420 + 1000 });
    expect(r.status).toBe(200);
    expect(r.json.ticket).toMatchObject({ kind: 'walkin', status: 'waiting', name: 'Jordan', service: 'Haircut', barber: 'Dan', late: false });
    expect(r.json.ticket.position).toBeGreaterThan(0);
    expect(r.json.ticket.startPos).toBe(6); // five already waiting
    expect(r.json.ticket.eta).toBeGreaterThan(SAT_1420);
    expect(r.json.ticket.no).toBeGreaterThan(0);
    expect(r.text).not.toMatch(/\+447/); // the ticket never shows the number
  });

  test('polling faster than every 5 seconds is slowed down', async () => {
    const j = await join('Jordan', '07700900123');
    expect((await call('GET', `/api/t/${j.json.token}`, { now: SAT_1420 + 10_000 })).status).toBe(200);
    expect((await call('GET', `/api/t/${j.json.token}`, { now: SAT_1420 + 12_000 })).status).toBe(429);
    expect((await call('GET', `/api/t/${j.json.token}`, { now: SAT_1420 + 16_000 })).status).toBe(200);
  });

  test('running late: once only, pushes the estimate back by 10 minutes', async () => {
    const j = await join('Jordan', '07700900123', { barberPref: 'brb_kofi' });
    const before = await call('GET', `/api/t/${j.json.token}`, { now: SAT_1420 + 20_000 });
    const late = await call('POST', `/api/t/${j.json.token}/late`, { now: SAT_1420 + 21_000 });
    expect(late.json.ticket.late).toBe(true);
    const lateUntil = await t.db.prepare('SELECT late_until FROM tickets WHERE token = ?').bind(j.json.token).first<{ late_until: string }>();
    expect(Date.parse(lateUntil!.late_until)).toBe(SAT_1420 + 21_000 + 10 * MIN);
    await call('POST', `/api/t/${j.json.token}/late`, { now: SAT_1420 + 60_000 });
    const again = await t.db.prepare('SELECT late_until FROM tickets WHERE token = ?').bind(j.json.token).first<{ late_until: string }>();
    expect(again!.late_until).toBe(lateUntil!.late_until);
    expect(late.json.ticket.eta).toBeGreaterThanOrEqual(before.json.ticket.eta);
    const events = await t.db.prepare("SELECT COUNT(*) AS n FROM events e JOIN tickets t ON t.id = e.ticket_id WHERE t.token = ? AND e.type = 'late'").bind(j.json.token).first<{ n: number }>();
    expect(events?.n).toBe(1);
  });

  test('leave: status left, closed, and the cookie no longer says "already in"', async () => {
    const j = await join('Jordan', '07700900123');
    const r = await call('POST', `/api/t/${j.json.token}/leave`, { now: SAT_1420 + 30_000 });
    expect(r.json.ticket.status).toBe('left');
    const row = await t.db.prepare('SELECT status, closed_at FROM tickets WHERE token = ?').bind(j.json.token).first<any>();
    expect(row.status).toBe('left');
    expect(row.closed_at).toBeTruthy();
    // Rejoining goes to the back as a new ticket.
    const back = await join('Jordan', '07700900123', {}, SAT_1420 + 60_000);
    expect(back.json.token).not.toBe(j.json.token);
  });

  test('called: chair, barber and hold end; I\'m on my way is recorded', async () => {
    const j = await join('Jordan', '07700900123');
    const calledAt = SAT_1420 + 5 * MIN;
    await t.db.prepare("UPDATE tickets SET status = 'called', called_at = ?, chair_barber_id = 'brb_kofi' WHERE token = ?")
      .bind(new Date(calledAt).toISOString(), j.json.token).run();
    const r = await call('GET', `/api/t/${j.json.token}`, { now: calledAt + 1000 });
    expect(r.json.ticket.called).toEqual({ chair: 2, barber: 'Kofi', holdUntil: calledAt + 10 * MIN });
    const w = await call('POST', `/api/t/${j.json.token}/on-the-way`, { now: calledAt + 2000 });
    expect(w.json.ticket.onTheWay).toBe(true);
  });

  test('unknown ticket → 404', async () => {
    expect((await call('GET', '/api/t/abcdefghijklmnopqrstuvwxyz')).status).toBe(404);
  });
});

describe('book a time (§3.3) and the booking page (§3.4)', () => {
  test('barbers with next free time, services per barber, 14 days with closed days', async () => {
    const r = await call('GET', '/api/s/northgate/book');
    expect(r.status).toBe(200);
    const kofi = r.json.barbers.find((b: any) => b.name === 'Kofi');
    const reece = r.json.barbers.find((b: any) => b.name === 'Reece');
    expect(kofi.services).toEqual(['svc_cut', 'svc_beard']);
    expect(kofi.nextFree).toBeGreaterThan(SAT_1420);
    expect(r.json.days).toHaveLength(14);
    expect(r.json.days[0]).toMatchObject({ date: '2026-12-05', label: 'TODAY', open: true });
    expect(r.json.days[1].label).toBe('SUN');
    expect(reece.days[1]).toBe(false); // Reece doesn't work Sundays
    expect(kofi.minutes.svc_cut % 5).toBe(0);
  });

  test('bookings off → the book page says so', async () => {
    await t.db.prepare("UPDATE shops SET bookings_on = 0 WHERE id = 'shop_northgate'").run();
    const r = await call('GET', '/api/s/northgate/book');
    expect(r.status).toBe(404);
    expect(r.json.error).toBe('bookings_off');
    expect((await call('GET', '/api/s/northgate/public')).json.shop.bookingsOn).toBe(false);
  });

  test('book, view, calendar file, late/here window, cancel frees the time', async () => {
    const slots = await call('GET', '/api/s/northgate/slots?barber=brb_dan&service=svc_fade&date=2026-12-06');
    expect(slots.status).toBe(200);
    const startAt = slots.json.slots[0];
    expect(startAt).toBe(Date.UTC(2026, 11, 6, 10, 0)); // Sunday opens at 10
    const b = await call('POST', '/api/s/northgate/bookings', {
      body: { barberId: 'brb_dan', serviceId: 'svc_fade', date: '2026-12-06', startAt, name: 'Ellis', phone: '07700900456' }
    });
    expect(b.status).toBe(200);
    expect(b.json.url).toMatch(/^\/s\/northgate\/b\//);
    const tok = b.json.token;
    const taken = await call('GET', '/api/s/northgate/slots?barber=brb_dan&service=svc_fade&date=2026-12-06');
    expect(taken.json.slots).not.toContain(startAt);

    const v = await call('GET', `/api/b/${tok}`);
    expect(v.json.booking).toMatchObject({
      status: 'booked', name: 'Ellis', barber: 'Dan', service: 'Skin fade', time: '10:00', ampm: 'AM',
      dayLong: 'Sunday 6 December', today: false, reminder: null, behind: 0, late: false, arrived: false
    });
    expect(v.json.booking.windowFrom).toBe(startAt - 15 * MIN);

    const ics = await call('GET', `/api/b/${tok}/ics`);
    expect(ics.headers.get('content-type')).toMatch(/text\/calendar/);
    expect(ics.text).toContain('DTSTART:20261206T100000Z');
    expect(ics.text).toContain('SUMMARY:Skin fade with Dan at Northgate Barbers');
    expect(ics.text).not.toMatch(/\+447/);

    // Too early for "running late" / "I'm here".
    expect((await call('POST', `/api/b/${tok}/late`)).status).toBe(409);
    expect((await call('POST', `/api/b/${tok}/here`)).status).toBe(409);
    const inWindow = startAt - 10 * MIN;
    const here = await call('POST', `/api/b/${tok}/here`, { now: inWindow });
    expect(here.json.booking.arrived).toBe(true);
    const late = await call('POST', `/api/b/${tok}/late`, { now: inWindow + 1000 });
    expect(late.json.booking.late).toBe(true);
    const row = await t.db.prepare('SELECT late_until FROM tickets WHERE token = ?').bind(tok).first<{ late_until: string }>();
    expect(Date.parse(row!.late_until)).toBe(startAt + 10 * MIN);

    const c = await call('POST', `/api/b/${tok}/cancel`, { now: inWindow + 2000 });
    expect(c.json.booking.status).toBe('cancelled');
    // Seen from Saturday (before the notice period), the cancelled time is free again.
    const mid = await call('GET', '/api/s/northgate/slots?barber=brb_dan&service=svc_fade&date=2026-12-06');
    expect(mid.json.slots).toContain(startAt);
  });

  test('two people, one time: the second gets "That time\'s just gone" and nearby free times', async () => {
    const startAt = Date.UTC(2026, 11, 7, 11, 0); // Monday 11am
    const body = (name: string, phone: string) => ({ barberId: 'brb_reece', serviceId: 'svc_cut', date: '2026-12-07', startAt, name, phone });
    const [a, b] = await Promise.all([
      call('POST', '/api/s/northgate/bookings', { body: body('Amy', '07700900501'), ip: '198.51.100.1' }),
      call('POST', '/api/s/northgate/bookings', { body: body('Bea', '07700900502'), ip: '198.51.100.2' })
    ]);
    const statuses = [a.status, b.status].sort();
    expect(statuses).toEqual([200, 409]);
    const loser = a.status === 409 ? a : b;
    expect(loser.json.error).toBe('slot_gone');
    expect(loser.json.message).toBe("That time's just gone. Here are the nearest free times.");
    expect(loser.json.slots.length).toBeGreaterThan(0);
    expect(loser.json.slots).not.toContain(startAt);
    const n = await t.db.prepare("SELECT COUNT(*) AS n FROM tickets WHERE barber_pref = 'brb_reece' AND booked_at = ? AND status = 'booked'")
      .bind(new Date(startAt).toISOString()).first<{ n: number }>();
    expect(n?.n).toBe(1);
  });

  test('one upcoming booking per phone: "You\'ve already got {day} {time} with {barber}."', async () => {
    const startAt = Date.UTC(2026, 11, 7, 11, 0);
    await call('POST', '/api/s/northgate/bookings', { body: { barberId: 'brb_kofi', serviceId: 'svc_cut', date: '2026-12-07', startAt, name: 'Amy', phone: '07700900501' } });
    const r = await call('POST', '/api/s/northgate/bookings', {
      body: { barberId: 'brb_dan', serviceId: 'svc_cut', date: '2026-12-08', startAt: Date.UTC(2026, 11, 8, 12, 0), name: 'Amy', phone: '07700 900501' }
    });
    expect(r.status).toBe(409);
    expect(r.json.error).toBe('has_booking');
    expect(r.json.message).toBe("You've already got Monday 11:00 with Kofi.");
    expect(r.json.url).toMatch(/^\/s\/northgate\/b\//);
  });

  test('invalid booking details → the booking message; a time inside the notice is refused', async () => {
    const bad = await call('POST', '/api/s/northgate/bookings', { body: { barberId: 'brb_dan', serviceId: 'svc_cut', date: '2026-12-07', startAt: Date.UTC(2026, 11, 7, 11, 0), name: 'Amy', phone: '12345' } });
    expect(bad.json.message).toBe('Add your first name and a UK mobile to hold your booking.');
    const soon = await call('POST', '/api/s/northgate/bookings', { body: { barberId: 'brb_reece', serviceId: 'svc_cut', date: '2026-12-05', startAt: at(14, 30), name: 'Amy', phone: '07700900501' } });
    expect(soon.status).toBe(409);
    expect(soon.json.error).toBe('slot_gone');
  });

  test('a fully booked day reports the next day with space', async () => {
    // Reece is off on Sundays: no slots on the 6th, next with space is Monday.
    const r = await call('GET', '/api/s/northgate/slots?barber=brb_reece&service=svc_cut&date=2026-12-06');
    expect(r.json.slots).toEqual([]);
    expect(r.json.nextWithSpace).toEqual({ date: '2026-12-07', mid: 'Mon 7' });
  });

  test('the text shortlink /t/{code} goes to the right page', async () => {
    const j = await join('Jordan', '07700900123');
    const row = await t.db.prepare('SELECT shortcode FROM tickets WHERE token = ?').bind(j.json.token).first<{ shortcode: string }>();
    const r = await call('GET', `/t/${row!.shortcode}`);
    expect(r.status).toBe(302);
    expect(r.headers.get('location')).toBe(j.json.url);
    expect((await call('GET', '/t/zzzzzzzz')).headers.get('location')).toBe('/');
  });

  test('API responses carry the security headers and are never cached', async () => {
    const r = await call('GET', '/api/s/northgate/public');
    expect(r.headers.get('cache-control')).toBe('no-store');
    expect(r.headers.get('x-content-type-options')).toBe('nosniff');
    expect(r.headers.get('x-frame-options')).toBe('DENY');
    expect(r.headers.get('referrer-policy')).toBe('same-origin');
  });
});
