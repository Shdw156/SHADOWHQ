// Salon wording (nail techs and desks, stylists and chairs) and deleting a salon at the end of its agreement.
// DECISIONS.md, "Salon wording" and "Deleting a salon".
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { makeDb, seed, SAT_1420, TEST_OWNER } from './helpers.ts';
import type { TestDb } from './helpers.ts';
import { createApp } from '../src/app.ts';
import type { Env } from '../src/env.ts';
import { hashPassword } from '../src/lib/crypto.ts';
import { SHOP_TABLES } from '../src/api/tcf.ts';
import { KINDS, aWord, inSeat, plural, seatTag, seatedLine, wordsOf } from '../src/lib/words.ts';

const TCF = { email: 'shadow@tcf.test', password: 'tcf-admin-password-1' };
const N = 'shop_northgate';
let t: TestDb;
let env: Env;
const app = createApp();
let ipSeq = 0;

interface Res { status: number; json: any; text: string; headers: Headers }
async function call(method: string, path: string, o: { body?: unknown; cookie?: string; ip?: string } = {}): Promise<Res> {
  const headers: Record<string, string> = {
    'x-test-now': String(SAT_1420), 'cf-connecting-ip': o.ip ?? `10.9.${ipSeq % 250}.${++ipSeq % 250}`,
    ...(o.body !== undefined ? { 'content-type': 'application/json' } : {}), ...(o.cookie ? { cookie: o.cookie } : {})
  };
  const res = await app.request(path, { method, headers, body: o.body !== undefined ? JSON.stringify(o.body) : undefined }, env);
  const text = await res.text();
  let json: any = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, json, text, headers: res.headers };
}
const cookieOf = (r: Res) => (r.headers.get('set-cookie') ?? '').split(';')[0];
const count = async (sql: string, ...args: unknown[]) => (await t.db.prepare(sql).bind(...args).first<{ n: number }>())!.n;

let tcf = '';
beforeAll(async () => {
  t = await makeDb();
  env = {
    DB: t.db, SESSION_SECRET: 'test-secret-test-secret-test-secret', APP_DOMAIN: 'chairline.test', TEST_CLOCK: '1', SMS_PROVIDER: 'fake',
    TCF_ADMIN_EMAIL: TCF.email, TCF_ADMIN_PASSWORD_HASH: await hashPassword(TCF.password, 1000)
  } as Env;
});
afterAll(async () => { await t.mf.dispose(); });
beforeEach(async () => {
  await seed(t.db, SAT_1420, true);
  for (const tbl of SHOP_TABLES) await t.db.prepare(`DELETE FROM ${tbl} WHERE shop_id IN (SELECT id FROM shops WHERE slug != 'northgate')`).run();
  await t.db.prepare("DELETE FROM shops WHERE slug != 'northgate'").run();
  await t.db.prepare('DELETE FROM rate_limits').run();
  tcf = cookieOf(await call('POST', '/api/tcf/login', { body: TCF }));
});

/** Polished, a nail bar, made the way Shadow makes one in TCF admin. */
async function makeNails(kind: string = 'nails') {
  const r = await call('POST', '/api/tcf/shops', {
    cookie: tcf, body: { kind, name: 'Polished Nail Bar', slug: 'polished', ownerEmail: 'amara@polished.test', plan: 'starter', concept: true }
  });
  expect(r.status).toBe(200);
  const id = (await t.db.prepare("SELECT id FROM shops WHERE slug = 'polished'").first<{ id: string }>())!.id;
  return { id, pin: r.json.created.pin as string, password: r.json.created.password as string, list: r.json };
}

describe('the words', () => {
  test('helpers read naturally for every word', () => {
    expect(inSeat('chair')).toBe('in the chair');
    expect(inSeat('desk')).toBe('at the desk');
    expect(inSeat('station')).toBe('at the station');
    expect(inSeat('room')).toBe('in the room');
    expect(inSeat('bed')).toBe('on the bed');
    expect(seatTag('chair')).toBe('IN CHAIR');
    expect(seatTag('desk')).toBe('AT DESK');
    expect(aWord('nail tech')).toBe('a nail tech');
    expect(aWord('artist')).toBe('an artist');
    expect(plural('nail tech')).toBe('nail techs');
    expect(seatedLine({ staff: 'barber', seat: 'chair' })).toBe('Enjoy the cut.');
    expect(seatedLine({ staff: 'nail tech', seat: 'desk' })).toBe('Sit back and relax.');
  });

  test('a shop made before the setting, or with an unknown word, reads as a barbershop', () => {
    expect(wordsOf({})).toEqual({ staff: 'barber', seat: 'chair' });
    expect(wordsOf({ staff_word: '<b>', seat_word: 'throne' })).toEqual({ staff: 'barber', seat: 'chair' });
    expect(wordsOf({ staff_word: 'nail tech', seat_word: 'desk' })).toEqual({ staff: 'nail tech', seat: 'desk' });
  });
});

describe('a nail salon', () => {
  test('TCF admin makes it with nail words, nail services and a nail tech', async () => {
    const s = await makeNails();
    const row = await t.db.prepare('SELECT staff_word, seat_word FROM shops WHERE id = ?').bind(s.id).first<any>();
    expect(row).toEqual({ staff_word: 'nail tech', seat_word: 'desk' });
    const svc = (await t.db.prepare('SELECT name, default_minutes FROM services WHERE shop_id = ? ORDER BY sort').bind(s.id).all<any>()).results;
    expect(svc.map((x) => [x.name, x.default_minutes])).toEqual(KINDS.nails.services.map(([n, m]) => [n, m]));
    expect((await t.db.prepare('SELECT name FROM barbers WHERE shop_id = ?').bind(s.id).first<any>()).name).toBe('Nail tech 1');
    expect(s.list.shops.find((x: any) => x.slug === 'polished')).toMatchObject({ staff: 'nail tech', seat: 'desk' });
  });

  test('every kind of business gets its own words; an unknown kind is refused; no kind is a barbershop, as before', async () => {
    for (const [kind, k] of Object.entries(KINDS)) {
      await t.db.prepare("DELETE FROM owners WHERE email = 'amara@polished.test'").run();
      await t.db.prepare("DELETE FROM shops WHERE slug = 'polished'").run();
      await makeNails(kind);
      const row = await t.db.prepare("SELECT staff_word, seat_word FROM shops WHERE slug = 'polished'").first<any>();
      expect(row).toEqual({ staff_word: k.staff, seat_word: k.seat });
    }
    const bad = await call('POST', '/api/tcf/shops', { cookie: tcf, body: { kind: 'spa', name: 'X Y', slug: 'xyspa', ownerEmail: 'x@y.test' } });
    expect(bad.status).toBe(400);
    expect(bad.json.field).toBe('kind');
    const old = await call('POST', '/api/tcf/shops', { cookie: tcf, body: { name: 'Old Way', slug: 'oldway', ownerEmail: 'old@way.test' } });
    expect(old.status).toBe(200);
    expect(await t.db.prepare("SELECT staff_word, seat_word FROM shops WHERE slug = 'oldway'").first<any>()).toEqual({ staff_word: 'barber', seat_word: 'chair' });
  });

  test('its pages, board and TV get its words; Northgate keeps barber and chair', async () => {
    await makeNails();
    const pub = await call('GET', '/api/s/polished/public');
    expect(pub.json.shop).toMatchObject({ staff: 'nail tech', seat: 'desk' });
    expect((await call('GET', '/api/s/northgate/public')).json.shop).toMatchObject({ staff: 'barber', seat: 'chair' });
    // Server messages use the salon's words.
    const pick = await call('POST', '/api/s/polished/tickets', { body: { name: 'Chloe', phone: '07700900811', serviceId: 'nope', barberPref: 'nobody' } });
    expect(pick.status).toBe(400);
    const svc = (await t.db.prepare("SELECT id FROM services WHERE shop_id = (SELECT id FROM shops WHERE slug = 'polished') ORDER BY sort").first<any>()).id;
    const wrong = await call('POST', '/api/s/polished/tickets', { body: { name: 'Chloe', phone: '07700900811', serviceId: svc, barberPref: 'nobody' } });
    expect(wrong.json.message).toBe('Choose a nail tech.');
  });

  test('the board calls clients to a desk', async () => {
    const s = await makeNails();
    const board = cookieOf(await call('POST', '/api/s/polished/board/login', { body: { pin: s.pin } }));
    const v = await call('GET', '/api/s/polished/board', { cookie: board });
    expect(v.status).toBe(200);
    expect(v.json.shop).toMatchObject({ staff: 'nail tech', seat: 'desk' });
    const svc = v.json.services[0].id;
    const tech = (await t.db.prepare('SELECT id FROM barbers WHERE shop_id = ?').bind(s.id).first<any>()).id;
    const w = await call('POST', '/api/s/polished/board/walkins', { cookie: board, body: { name: 'Chloe', serviceId: svc, barberPref: null } });
    expect(w.status).toBe(200);
    const chloe = (await t.db.prepare("SELECT id FROM tickets WHERE shop_id = ? AND name = 'Chloe'").bind(s.id).first<any>()).id;
    const called = await call('POST', `/api/s/polished/board/tickets/${chloe}/call`, { cookie: board, body: { barberId: tech } });
    expect(called.status).toBe(200);
    expect(called.json.toast).toBe('Called Chloe to desk 1.');
    const gone = await call('POST', '/api/s/polished/board/chairs/nobody/break', { cookie: board, body: { minutes: 15 } });
    expect(gone.json.message).toBe('That nail tech has gone.');
  });

  test('the owner can change the words; a word not on the list is refused; leaving them out keeps them', async () => {
    const s = await makeNails();
    const owner = cookieOf(await call('POST', '/api/owner/login', { body: { email: 'amara@polished.test', password: s.password } }));
    const v = (await call('GET', '/api/owner/settings', { cookie: owner })).json;
    expect(v.shop).toMatchObject({ staff: 'nail tech', seat: 'desk' });
    const body = {
      name: v.shop.name, short: v.shop.short, colour: v.shop.colour, reviewUrl: v.shop.reviewUrl,
      hours: v.hours, closures: v.closures, bookingsOn: v.shop.bookingsOn, firstFreeOn: v.shop.firstFreeOn,
      bookDaysAhead: v.shop.bookDaysAhead, bookNoticeMinutes: v.shop.bookNoticeMinutes, lastBooking: v.shop.lastBooking,
      holdMinutes: v.shop.holdMinutes,
      barbers: v.barbers.map((b: any) => ({ id: b.id, name: b.name, chair: b.chair, workingDays: b.workingDays, active: b.active, takesBookings: b.takesBookings, services: b.services })),
      services: v.services.map((x: any) => ({ id: x.id, name: x.name, minutes: x.minutes, active: x.active }))
    };
    const bad = await call('POST', '/api/owner/settings', { cookie: owner, body: { ...body, staff: 'wizard' } });
    expect(bad.status).toBe(400);
    expect(bad.json.field).toBe('staff');
    expect((await call('POST', '/api/owner/settings', { cookie: owner, body: { ...body, seat: '<script>' } })).json.field).toBe('seat');
    expect((await call('POST', '/api/owner/settings', { cookie: owner, body })).status).toBe(200);
    expect((await call('GET', '/api/s/polished/public')).json.shop).toMatchObject({ staff: 'nail tech', seat: 'desk' });
    expect((await call('POST', '/api/owner/settings', { cookie: owner, body: { ...body, staff: 'lash tech', seat: 'bed' } })).status).toBe(200);
    expect((await call('GET', '/api/s/polished/public')).json.shop).toMatchObject({ staff: 'lash tech', seat: 'bed' });
    // Another shop's words never change.
    expect((await call('GET', '/api/s/northgate/public')).json.shop).toMatchObject({ staff: 'barber', seat: 'chair' });
  });
});

describe('deleting a salon', () => {
  test('needs the link name typed exactly, and TCF admin only', async () => {
    const s = await makeNails();
    expect((await call('POST', `/api/tcf/shops/${s.id}/delete`, { body: { confirm: 'polished' } })).status).toBe(401);
    const owner = cookieOf(await call('POST', '/api/owner/login', { body: { email: 'amara@polished.test', password: s.password } }));
    expect((await call('POST', `/api/tcf/shops/${s.id}/delete`, { cookie: owner, body: { confirm: 'polished' } })).status).toBe(401);
    const wrong = await call('POST', `/api/tcf/shops/${s.id}/delete`, { cookie: tcf, body: { confirm: 'northgate' } });
    expect(wrong.status).toBe(400);
    expect(await count('SELECT COUNT(*) AS n FROM shops WHERE id = ?', s.id)).toBe(1);
    expect((await call('POST', '/api/tcf/shops/shop_nobody/delete', { cookie: tcf, body: { confirm: 'nobody' } })).status).toBe(404);
  });

  test('removes every row of that salon, and nothing of any other', async () => {
    const s = await makeNails();
    // Give the salon a real day: a remote join (with a phone), a booking, a text, a screen, a rate-limit key.
    const svc = (await t.db.prepare('SELECT id FROM services WHERE shop_id = ? ORDER BY sort').bind(s.id).first<any>()).id;
    const tech = (await t.db.prepare('SELECT id FROM barbers WHERE shop_id = ?').bind(s.id).first<any>()).id;
    expect((await call('POST', '/api/s/polished/tickets', { body: { name: 'Chloe', phone: '07700900811', serviceId: svc, barberPref: null } })).status).toBe(200);
    expect((await call('POST', '/api/s/polished/bookings', {
      body: { barberId: tech, serviceId: svc, date: '2026-12-05', startAt: Date.UTC(2026, 11, 5, 16, 0), name: 'Hannah', phone: '07700900812' }
    })).status).toBe(200);
    await t.db.prepare("INSERT INTO screens (id, shop_id, name, token_hash, paired_at) VALUES ('scr_pol', ?, 'Front', 'h-pol', '2026-12-05T10:00:00Z')").bind(s.id).run();
    await t.db.prepare("INSERT INTO pair_codes (code, nonce_hash, created_at, expires_at, screen_id) VALUES ('POL123', 'n', '2026-12-05T10:00:00Z', '2026-12-05T10:10:00Z', 'scr_pol')").run();
    await t.db.prepare("INSERT INTO closures (shop_id, date) VALUES (?, '2026-12-25')").bind(s.id).run();
    await t.db.prepare("INSERT INTO averages (shop_id, barber_id, service_id, minutes) VALUES (?, ?, ?, 50)").bind(s.id, tech, svc).run();
    await t.db.prepare("INSERT INTO text_log (id, shop_id, ticket_id, kind, status, created_at) VALUES ('txt_pol', ?, 'tk', 'near', 'sent', '2026-12-05T10:00:00Z')").bind(s.id).run();
    await t.db.prepare("INSERT INTO rate_limits (key, count, window_start) VALUES ('ownerreq:' || ?, 1, '2026-12-05T10:00:00Z')").bind(s.id).run();
    expect(await count("SELECT COUNT(*) AS n FROM rate_limits WHERE instr(key, ?) > 0", s.id)).toBeGreaterThan(1);

    const before: Record<string, number> = {};
    for (const tbl of SHOP_TABLES) {
      before[tbl] = await count(`SELECT COUNT(*) AS n FROM ${tbl} WHERE shop_id = ?`, N);
      expect(await count(`SELECT COUNT(*) AS n FROM ${tbl} WHERE shop_id = ?`, s.id), tbl).toBeGreaterThan(tbl === 'events' ? -1 : 0);
    }
    const ngKeys = await count("SELECT COUNT(*) AS n FROM rate_limits WHERE instr(key, ?) = 0", s.id);

    const del = await call('POST', `/api/tcf/shops/${s.id}/delete`, { cookie: tcf, body: { confirm: ' Polished ' } });
    expect(del.status).toBe(200);
    expect(del.json.toast).toBe('Polished Nail Bar and all its data are deleted.');
    expect(del.json.shops.map((x: any) => x.slug)).toEqual(['northgate']);

    expect(await count('SELECT COUNT(*) AS n FROM shops WHERE id = ?', s.id)).toBe(0);
    for (const tbl of SHOP_TABLES) {
      expect(await count(`SELECT COUNT(*) AS n FROM ${tbl} WHERE shop_id = ?`, s.id), tbl).toBe(0);
      expect(await count(`SELECT COUNT(*) AS n FROM ${tbl} WHERE shop_id = ?`, N), `northgate ${tbl}`).toBe(before[tbl]);
    }
    expect(await count("SELECT COUNT(*) AS n FROM pair_codes WHERE code = 'POL123'")).toBe(0);
    expect(await count("SELECT COUNT(*) AS n FROM rate_limits WHERE instr(key, ?) > 0", s.id)).toBe(0);
    expect(await count("SELECT COUNT(*) AS n FROM rate_limits WHERE instr(key, ?) = 0", s.id)).toBe(ngKeys);
    expect(await count("SELECT COUNT(*) AS n FROM tickets WHERE phone LIKE '%7700900811%' OR phone LIKE '%7700900812%'")).toBe(0);

    // Its links stop working and its owner can't sign in; Northgate carries on.
    expect((await call('GET', '/api/s/polished/public')).status).toBe(404);
    expect((await call('POST', '/api/owner/login', { body: { email: 'amara@polished.test', password: s.password } })).status).toBe(401);
    expect((await call('GET', '/api/s/northgate/public')).status).toBe(200);
    expect((await call('POST', '/api/owner/login', { body: TEST_OWNER })).status).toBe(200);
  });
});
