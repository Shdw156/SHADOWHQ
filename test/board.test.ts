// Phase 3 — barber board API: PIN login, every §4 action, warnings, undo, and two devices at once.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { makeDb, seed, SAT_1420, MIN, TEST_PIN } from './helpers.ts';
import type { TestDb } from './helpers.ts';
import { createApp } from '../src/app.ts';
import type { Env } from '../src/env.ts';
import { hashPassword } from '../src/lib/crypto.ts';

let t: TestDb;
let env: Env;
const app = createApp();
const at = (h: number, m: number) => Date.UTC(2026, 11, 5, h, m); // Saturday 5 Dec 2026 (GMT = UK time)
let cookie = '';
let ipSeq = 0;

async function call(method: string, path: string, opts: { body?: unknown; now?: number; ip?: string; cookie?: string | null } = {}) {
  const headers: Record<string, string> = {
    'x-test-now': String(opts.now ?? SAT_1420),
    'cf-connecting-ip': opts.ip ?? `10.1.0.${ipSeq}`
  };
  const ck = opts.cookie === undefined ? cookie : opts.cookie;
  if (ck) headers.cookie = ck;
  if (opts.body !== undefined) headers['content-type'] = 'application/json';
  const res = await app.request(path, { method, headers, body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined }, env);
  const text = await res.text();
  let json: any = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, json, headers: res.headers };
}
const B = '/api/s/northgate/board';
const post = (path: string, body: unknown = {}, now = SAT_1420) => call('POST', B + path, { body, now });
const view = async (now = SAT_1420) => (await call('GET', B, { now })).json;
const id = async (name: string) => (await t.db.prepare('SELECT id FROM tickets WHERE name = ? AND shop_id = ?').bind(name, 'shop_northgate').first<{ id: string }>())!.id;
const row = (name: string) => t.db.prepare('SELECT * FROM tickets WHERE name = ? AND shop_id = ?').bind(name, 'shop_northgate').first<any>();

async function login(ip = '10.9.9.9') {
  const r = await call('POST', B + '/login', { body: { pin: TEST_PIN }, ip, cookie: null });
  expect(r.status).toBe(200);
  return (r.headers.get('set-cookie') ?? '').split(';')[0];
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
  cookie = await login();
});

describe('PIN login (§11)', () => {
  test('no cookie → 401 with the shop header for the PIN screen; the right PIN opens the board', async () => {
    const r = await call('GET', B, { cookie: null });
    expect(r.status).toBe(401);
    expect(r.json.shop.slug).toBe('northgate');
    const ok = await call('GET', B);
    expect(ok.status).toBe(200);
  });

  test('the cookie is signed, HttpOnly and lasts 90 days', async () => {
    const r = await call('POST', B + '/login', { body: { pin: TEST_PIN }, ip: '10.9.9.8', cookie: null });
    const sc = r.headers.get('set-cookie') ?? '';
    expect(sc).toMatch(/clb_northgate=/);
    expect(sc).toMatch(/HttpOnly/i);
    expect(sc).toMatch(/Max-Age=7776000/);
    const forged = sc.split(';')[0].replace(/.$/, (ch) => (ch === 'A' ? 'B' : 'A'));
    expect((await call('GET', B, { cookie: forged })).status).toBe(401);
  });

  test('5 wrong PINs lock that device for 15 minutes; other devices are unaffected', async () => {
    const ip = '192.0.2.50';
    for (let i = 0; i < 4; i++) {
      const r = await call('POST', B + '/login', { body: { pin: '000000' }, ip, cookie: null });
      expect(r.status).toBe(401);
      expect(r.json.message).toBe("That PIN isn't right.");
    }
    expect((await call('POST', B + '/login', { body: { pin: '000000' }, ip, cookie: null })).status).toBe(423);
    const locked = await call('POST', B + '/login', { body: { pin: TEST_PIN }, ip, cookie: null });
    expect(locked.status).toBe(423);
    expect(locked.json.message).toBe('Too many tries. Try again in 15 minutes.');
    expect((await call('POST', B + '/login', { body: { pin: TEST_PIN }, ip: '192.0.2.51', cookie: null })).status).toBe(200);
    // 15 minutes later the device can try again.
    expect((await call('POST', B + '/login', { body: { pin: TEST_PIN }, ip, cookie: null, now: SAT_1420 + 16 * MIN })).status).toBe(200);
  });

  test('changing the PIN signs every board device out', async () => {
    await t.db.prepare("UPDATE shops SET board_pin_hash = ? WHERE id = 'shop_northgate'").bind(await hashPassword('654321', 1000)).run();
    expect((await call('GET', B)).status).toBe(401);
  });
});

describe('board view (§4)', () => {
  test('chairs, next-for-chair, the line and the booked strip', async () => {
    const v = await view();
    expect(v.paused).toBe(false);
    expect(v.waiting).toBe(5);
    expect(v.chairs.map((c: any) => [c.name, c.chair, c.state])).toEqual([['Dan', 1, 'free'], ['Kofi', 2, 'free'], ['Reece', 3, 'free']]);
    const dan = v.chairs[0];
    expect(dan.nextBooking).toEqual({ name: 'Theo', at: at(15, 0) });
    // Amir's skin fade (30 min) finishes by 2:50, before Theo at 3:00.
    expect(dan.next).toMatchObject({ kind: 'walkin', name: 'Amir', service: 'Skin fade', doneBy: at(14, 50), before: { name: 'Theo', at: at(15, 0) } });
    expect(v.chairs[1].next).toMatchObject({ kind: 'walkin', name: 'Leon' });
    expect(v.line.map((r: any) => [r.pos, r.name, r.remote, r.pref])).toEqual([
      [1, 'Leon', true, 'Kofi'], [2, 'Amir', false, 'First free'], [3, 'Sam', true, 'Dan'], [4, 'Jordan', true, 'First free'], [5, 'Tyler', false, 'Reece']
    ]);
    expect(v.bookings.map((b: any) => b.name)).toEqual(['Theo', 'Ellis', 'Kwame', 'Nia']);
    expect(v.bookingsLeft).toBe(4);
    expect(v.day).toHaveLength(4);
    expect(JSON.stringify(v)).not.toMatch(/\+447/); // the board never shows phone numbers
  });

  test('"Keeping free for": nobody fits before a booking that is close', async () => {
    // 2:40: a 30-min fade no longer fits before Theo at 3:00 and Sam's beard is 15 min → fits (2:55). Remove Sam.
    await t.db.prepare("UPDATE tickets SET status = 'left' WHERE name IN ('Sam') AND shop_id = 'shop_northgate'").run();
    const v = await view(at(14, 40));
    expect(v.chairs[0].next).toEqual({ kind: 'keep', ticketId: await id('Theo'), name: 'Theo', at: at(15, 0) });
  });

  test('a due booking comes first; overdue bookings show minutes late', async () => {
    let v = await view(at(14, 56));
    expect(v.chairs[0].next).toMatchObject({ kind: 'booking', name: 'Theo', at: at(15, 0), arrived: false });
    v = await view(at(15, 11));
    expect(v.bookings.find((b: any) => b.name === 'Theo').overdue).toBe(11);
  });
});

describe('actions', () => {
  test('call → seat → finished updates the learned average', async () => {
    const amir = await id('Amir');
    const c1 = await post(`/tickets/${amir}/call`, { barberId: 'brb_dan' });
    expect(c1.status).toBe(200);
    expect(c1.json.toast).toBe('Called Amir to chair 1.');
    expect(c1.json.view.chairs[0].state).toBe('called');
    expect(c1.json.view.chairs[0].called.holdUntil).toBe(SAT_1420 + 10 * MIN);
    // The chair is taken by a called guest.
    const c2 = await post(`/tickets/${await id('Sam')}/call`, { barberId: 'brb_dan' });
    expect(c2.status).toBe(409);
    expect(c2.json.message).toBe("Dan's chair isn't free yet.");
    const s = await post(`/tickets/${amir}/seat`, {}, SAT_1420 + 2 * MIN);
    expect(s.json.toast).toBe('Amir seated with Dan.');
    expect(s.json.view.chairs[0].state).toBe('busy');
    const f = await post('/chairs/brb_dan/finish', {}, SAT_1420 + 30 * MIN);
    expect(f.json.toast).toBe('Amir finished · 28 min. Average updated.');
    const avg = await t.db.prepare("SELECT minutes FROM averages WHERE barber_id = 'brb_dan' AND service_id = 'svc_fade'").first<{ minutes: number }>();
    expect(avg?.minutes).toBe(29); // round(0.7 × 30 + 0.3 × 28)
    expect((await row('Amir')).status).toBe('done');
  });

  test('a cut under 3 minutes (mis-tap) does not change the average', async () => {
    const amir = await id('Amir');
    await post(`/tickets/${amir}/seat`, { barberId: 'brb_reece' });
    const f = await post('/chairs/brb_reece/finish', {}, SAT_1420 + 2 * MIN);
    expect(f.json.toast).toMatch(/Too short to count/);
    expect(await t.db.prepare("SELECT minutes FROM averages WHERE barber_id = 'brb_reece'").first()).toBeNull();
  });

  test('seating a walk-in into a booked time asks first: "Seat anyway"', async () => {
    const jordan = await id('Jordan');
    const warn = await post(`/tickets/${jordan}/seat`, {}, at(14, 45));
    expect(warn.status).toBe(409);
    expect(warn.json).toMatchObject({ error: 'confirm', message: 'Dan has Theo booked at 3:00.', action: 'Seat anyway' });
    expect((await row('Jordan')).status).toBe('waiting');
    const ok = await post(`/tickets/${jordan}/seat`, { force: true }, at(14, 45));
    expect(ok.status).toBe(200);
    expect((await row('Jordan')).chair_barber_id).toBe('brb_dan');
    // The chair card now warns it's running into Theo.
    expect(ok.json.view.chairs[0].seated.runsInto).toEqual({ name: 'Theo', at: at(15, 0) });
  });

  test('no free chair: "{barber}\'s chair isn\'t free yet." / "No free chair yet."', async () => {
    await post(`/tickets/${await id('Tyler')}/seat`);
    const r = await post(`/tickets/${await id('Kwame')}/seat`); // Kwame is booked with Reece
    expect(r.json.message).toBe("Reece's chair isn't free yet.");
    await post(`/tickets/${await id('Leon')}/seat`); // Kofi
    await post(`/tickets/${await id('Sam')}/seat`); // Dan
    const none = await post(`/tickets/${await id('Amir')}/seat`);
    expect(none.json.message).toBe('No free chair yet.');
  });

  test('no-show with Undo restores status and place in line', async () => {
    const leon = await id('Leon');
    const n = await post(`/tickets/${leon}/no-show`);
    expect(n.json.toast).toBe('Leon marked as a no-show.');
    expect(n.json.undo).toBe(leon);
    expect(n.json.view.line.map((r: any) => r.name)).not.toContain('Leon');
    const u = await post(`/tickets/${leon}/undo`, {}, SAT_1420 + 3000);
    expect(u.status).toBe(200);
    expect(u.json.view.line[0].name).toBe('Leon');
    // Back to waiting, and as he's 1st in line again his one text is now due (§7.5), so he moves on to "near".
    expect((await row('Leon')).status).toBe('near');
  });

  test('booking no-show frees the time; Undo is refused if someone has booked it since', async () => {
    const theo = await id('Theo');
    const n = await post(`/tickets/${theo}/no-show`);
    expect(n.json.toast).toBe('Theo marked as a no-show. 3:00 is free again.');
    const b = await call('POST', '/api/s/northgate/bookings', {
      body: { barberId: 'brb_dan', serviceId: 'svc_fade', date: '2026-12-05', startAt: at(15, 0), name: 'Zac', phone: '07700900777' }
    });
    expect(b.status).toBe(200);
    const u = await post(`/tickets/${theo}/undo`);
    expect(u.status).toBe(409);
    expect(u.json.message).toBe('That time has been booked again.');
    expect((await row('Theo')).status).toBe('no_show');
  });

  test('Undo of a called guest: back to their chair if it is still free', async () => {
    const amir = await id('Amir');
    await post(`/tickets/${amir}/call`, { barberId: 'brb_dan' });
    await post(`/tickets/${amir}/no-show`, {}, SAT_1420 + MIN);
    const u = await post(`/tickets/${amir}/undo`, {}, SAT_1420 + 2 * MIN);
    expect(u.status).toBe(200);
    expect(await row('Amir')).toMatchObject({ status: 'called', chair_barber_id: 'brb_dan', closed_at: null });
  });

  test('Undo of a called guest whose chair has gone to someone else: back to the line, never two on one chair', async () => {
    const amir = await id('Amir');
    await post(`/tickets/${amir}/call`, { barberId: 'brb_dan' });
    await post(`/tickets/${amir}/no-show`, {}, SAT_1420 + MIN);
    const c2 = await post(`/tickets/${await id('Jordan')}/call`, { barberId: 'brb_dan' }, SAT_1420 + 2 * MIN);
    expect(c2.status).toBe(200);
    const u = await post(`/tickets/${amir}/undo`, {}, SAT_1420 + 3 * MIN);
    expect(u.status).toBe(200);
    expect(u.json.toast).toBe('Amir is back.');
    expect(await row('Amir')).toMatchObject({ status: 'waiting', chair_barber_id: null, called_at: null, closed_at: null });
    expect(await row('Jordan')).toMatchObject({ status: 'called', chair_barber_id: 'brb_dan' });
    const n = await t.db.prepare("SELECT COUNT(*) AS n FROM tickets WHERE chair_barber_id = 'brb_dan' AND status IN ('seated','called')").first<{ n: number }>();
    expect(n?.n).toBe(1);
    const names = u.json.view.line.map((r: any) => r.name);
    expect(names.indexOf('Amir')).toBeGreaterThan(-1);
    expect(names.indexOf('Amir')).toBeLessThan(names.indexOf('Sam')); // keeps his old place, ahead of later joiners
  });

  test('Undo is refused if the same number has joined again since', async () => {
    const sam = await id('Sam');
    await post(`/tickets/${sam}/no-show`);
    const j = await call('POST', '/api/s/northgate/tickets', { body: { name: 'Sam', phone: '07700900113', serviceId: 'svc_beard', barberPref: 'brb_dan' }, cookie: null });
    expect(j.status).toBe(200);
    expect(j.json.existing).toBe(false);
    const u = await post(`/tickets/${sam}/undo`);
    expect(u.status).toBe(409);
    expect(u.json.message).toBe('Sam has joined again since.');
    expect((await row('Sam')).status).toBe('no_show');
  });

  test('Undo of a booking is refused if the same number has booked again since', async () => {
    const theo = await id('Theo');
    await post(`/tickets/${theo}/no-show`);
    const b = await call('POST', '/api/s/northgate/bookings', {
      body: { barberId: 'brb_kofi', serviceId: 'svc_cut', date: '2026-12-05', startAt: at(16, 0), name: 'Theo', phone: '07700900101' }, cookie: null
    });
    expect(b.status).toBe(200);
    const u = await post(`/tickets/${theo}/undo`);
    expect(u.status).toBe(409);
    expect(u.json.message).toBe('Theo has booked again since.');
  });

  test('arrived, then seat a booking', async () => {
    const ellis = await id('Ellis');
    const a = await post(`/tickets/${ellis}/arrived`);
    expect(a.json.toast).toBe('Ellis is here for 3:15 with Kofi.');
    expect(a.json.view.bookings.find((b: any) => b.name === 'Ellis').arrived).toBe(true);
    const s = await post(`/tickets/${ellis}/seat`);
    expect(s.json.toast).toBe('Ellis seated with Kofi. Booked 3:15.');
    expect((await row('Ellis')).status).toBe('seated');
    // The guest's booking page follows.
    const page = await call('GET', `/api/b/${(await row('Ellis')).token}`, { cookie: null });
    expect(page.json.booking.status).toBe('seated');
  });

  test('a break over a booking asks first; Back in the chair ends it', async () => {
    const w = await post('/chairs/brb_dan/break', { minutes: 60 });
    expect(w.json).toMatchObject({ error: 'confirm', message: 'Theo is booked at 3:00. Start the break anyway?' });
    const ok = await post('/chairs/brb_dan/break', { minutes: 60, force: true });
    expect(ok.json.toast).toBe('Dan on break until 3:20.');
    expect(ok.json.view.chairs[0].state).toBe('break');
    // Join estimates now include the break.
    const short = await post('/chairs/brb_kofi/break', { minutes: 15 });
    expect(short.status).toBe(200);
    const back = await post('/chairs/brb_dan/back');
    expect(back.json.toast).toBe('Dan is back in the chair.');
    expect(back.json.view.chairs[0].state).toBe('free');
  });

  test('add walk-in (no phone, default name) goes to the back', async () => {
    const r = await post('/walkins', { name: '', serviceId: 'svc_cut', barberPref: null });
    expect(r.json.toast).toBe('Walk-in 10 added at No. 06.');
    const last = r.json.view.line.at(-1);
    expect(last).toMatchObject({ name: 'Walk-in 10', remote: false, pref: 'First free', pos: 6 });
    const named = await post('/walkins', { name: 'Kai', serviceId: 'svc_beard', barberPref: 'brb_kofi' });
    expect(named.json.toast).toBe('Kai added at No. 07.');
    expect((await row('Kai')).phone).toBeNull();
  });

  test('the Add booking day picker shows a holiday closure as closed', async () => {
    await t.db.prepare("INSERT INTO closures (shop_id, date) VALUES ('shop_northgate', '2026-12-08')").run();
    const v = await view();
    expect(v.bookDays.find((d: any) => d.date === '2026-12-08').open).toBe(false);
    expect(v.bookDays.find((d: any) => d.date === '2026-12-09').open).toBe(true);
  });

  test('add booking from the board: mobile optional, same free times', async () => {
    const slots = await call('GET', '/api/s/northgate/slots?barber=brb_reece&service=svc_cut&date=2026-12-05');
    const r = await post('/bookings', { barberId: 'brb_reece', serviceId: 'svc_cut', date: '2026-12-05', startAt: slots.json.slots[0], name: 'Pat', phone: '' });
    expect(r.status).toBe(200);
    expect(r.json.toast).toMatch(/^Booked: Pat, \d{1,2}:\d{2} with Reece\.$/);
    const p = await row('Pat');
    expect(p).toMatchObject({ phone: null, added_by: 'staff', status: 'booked' });
    const bad = await post('/bookings', { barberId: 'brb_reece', serviceId: 'svc_cut', date: '2026-12-05', startAt: slots.json.slots[1], name: 'Pat2', phone: '123' });
    expect(bad.status).toBe(400);
    const taken = await post('/bookings', { barberId: 'brb_reece', serviceId: 'svc_cut', date: '2026-12-05', startAt: slots.json.slots[0], name: 'Pat3' });
    expect(taken.json.error).toBe('slot_gone');
  });

  test('pause stops online joins (bookings still work); resume reopens', async () => {
    const p = await post('/pause');
    expect(p.json.toast).toBe("Paused. Guests can't join online. Bookings still work.");
    expect(p.json.view.paused).toBe(true);
    const j = await call('POST', '/api/s/northgate/tickets', { body: { name: 'Ana', phone: '07700900125', serviceId: 'svc_cut' }, cookie: null });
    expect(j.status).toBe(409);
    const r = await post('/resume');
    expect(r.json.toast).toBe('List open again.');
    expect(r.json.view.paused).toBe(false);
  });

  test('move up / move down in the line', async () => {
    const tyler = await id('Tyler');
    const up = await post(`/tickets/${tyler}/move`, { dir: 'up' });
    expect(up.json.view.line.map((r: any) => r.name)).toEqual(['Leon', 'Amir', 'Sam', 'Tyler', 'Jordan']);
    const up2 = await post(`/tickets/${tyler}/move`, { dir: 'up' });
    expect(up2.json.view.line.map((r: any) => r.name)).toEqual(['Leon', 'Amir', 'Tyler', 'Sam', 'Jordan']);
    const leon = await id('Leon');
    const down = await post(`/tickets/${leon}/move`, { dir: 'down' });
    expect(down.json.view.line.map((r: any) => r.name)).toEqual(['Amir', 'Leon', 'Tyler', 'Sam', 'Jordan']);
    const top = await post(`/tickets/${(await id('Amir'))}/move`, { dir: 'up' });
    expect(top.json.view.line[0].name).toBe('Amir');
  });

  test('staff cancel a booking', async () => {
    const r = await post(`/tickets/${await id('Nia')}/cancel`);
    expect(r.json.toast).toBe("Nia's 4:30 booking is cancelled.");
    expect(r.json.view.bookings.map((b: any) => b.name)).not.toContain('Nia');
    expect(r.json.view.day.find((d: any) => d.name === 'Nia').status).toBe('cancelled');
  });
});

describe('two devices at once', () => {
  test('both tap No-show on the same guest: one wins, the other is told "Updated by another device."', async () => {
    const other = await login('10.9.9.10');
    const sam = await id('Sam');
    const [a, b] = await Promise.all([
      call('POST', `${B}/tickets/${sam}/no-show`, { body: {} }),
      call('POST', `${B}/tickets/${sam}/no-show`, { body: {}, cookie: other })
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const lost = a.status === 409 ? a : b;
    expect(lost.json.message).toBe('Updated by another device.');
    expect(lost.json.view.line.map((r: any) => r.name)).not.toContain('Sam');
    const ev = await t.db.prepare("SELECT COUNT(*) AS n FROM events WHERE ticket_id = ? AND type = 'no_show'").bind(sam).first<{ n: number }>();
    expect(ev?.n).toBe(1);
  });

  test('two guests seated into the same chair at once: only one gets it', async () => {
    const other = await login('10.9.9.11');
    const [a, b] = await Promise.all([
      call('POST', `${B}/tickets/${await id('Tyler')}/seat`, { body: { barberId: 'brb_reece', force: true } }),
      call('POST', `${B}/tickets/${await id('Jordan')}/seat`, { body: { barberId: 'brb_reece', force: true }, cookie: other })
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const n = await t.db.prepare("SELECT COUNT(*) AS n FROM tickets WHERE chair_barber_id = 'brb_reece' AND status = 'seated'").first<{ n: number }>();
    expect(n?.n).toBe(1);
  });

  test('a Call and a Seat into the same chair at once: only one gets it', async () => {
    const other = await login('10.9.9.13');
    const [a, b] = await Promise.all([
      call('POST', `${B}/tickets/${await id('Amir')}/call`, { body: { barberId: 'brb_dan', force: true } }),
      call('POST', `${B}/tickets/${await id('Sam')}/seat`, { body: { barberId: 'brb_dan', force: true }, cookie: other })
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const n = await t.db.prepare("SELECT COUNT(*) AS n FROM tickets WHERE chair_barber_id = 'brb_dan' AND status IN ('seated','called')").first<{ n: number }>();
    expect(n?.n).toBe(1);
  });

  test('what one device does, the other sees on its next poll (and so does the guest)', async () => {
    const other = await login('10.9.9.12');
    const leon = await id('Leon');
    await post(`/tickets/${leon}/call`, { barberId: 'brb_kofi' });
    const seen = await call('GET', B, { cookie: other, now: SAT_1420 + 5000 });
    expect(seen.json.chairs[1].called.name).toBe('Leon');
    const ticket = await call('GET', `/api/t/${(await row('Leon')).token}`, { cookie: null, now: SAT_1420 + 6000 });
    expect(ticket.json.ticket).toMatchObject({ status: 'called', called: { chair: 2, barber: 'Kofi' } });
  });
});
