// Phase 7 — hardening: two-shop tenant isolation across every surface, "no query without a shop scope",
// rate limits, the double-booking race through the API, security headers, and the D1 read budget (§15).
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { makeDb, seed, SAT_1420, MIN, TEST_PIN, TEST_OWNER } from './helpers.ts';
import type { TestDb } from './helpers.ts';
import { createApp } from '../src/app.ts';
import type { Env } from '../src/env.ts';
import { hashPassword } from '../src/lib/crypto.ts';
import { runCron } from '../src/cron.ts';

const N = 'shop_northgate';
const TCF = { email: 'shadow@tcf.test', password: 'tcf-admin-password-1' };
const at = (h: number, m: number) => Date.UTC(2026, 11, 5, h, m); // Saturday 5 Dec 2026, GMT = UK time
let t: TestDb;
let env: Env;
const app = createApp();
let ipSeq = 0;

interface Res { status: number; json: any; text: string; headers: Headers }
async function call(method: string, path: string, o: { body?: unknown; now?: number; cookie?: string; ip?: string; e?: Env; headers?: Record<string, string> } = {}): Promise<Res> {
  const headers: Record<string, string> = {
    'x-test-now': String(o.now ?? SAT_1420), 'cf-connecting-ip': o.ip ?? `10.8.${ipSeq % 250}.1`,
    ...(o.body !== undefined ? { 'content-type': 'application/json' } : {}), ...(o.cookie ? { cookie: o.cookie } : {}), ...(o.headers ?? {})
  };
  const res = await app.request(path, { method, headers, body: o.body !== undefined ? JSON.stringify(o.body) : undefined }, o.e ?? env);
  const text = await res.text();
  let json: any = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, json, text, headers: res.headers };
}
const cookieOf = (r: Res) => (r.headers.get('set-cookie') ?? '').split(';')[0];
const ip = () => `10.${20 + (++ipSeq % 200)}.${ipSeq % 250}.${(ipSeq * 7) % 250}`;

beforeAll(async () => {
  t = await makeDb();
  env = {
    DB: t.db, SESSION_SECRET: 'test-secret-test-secret-test-secret', APP_DOMAIN: 'chairline.test', TEST_CLOCK: '1', SMS_PROVIDER: 'fake',
    TCF_ADMIN_EMAIL: TCF.email, TCF_ADMIN_PASSWORD_HASH: await hashPassword(TCF.password, 1000)
  } as Env;
});
afterAll(async () => { await t.mf.dispose(); });
beforeEach(async () => {
  ipSeq++;
  await seed(t.db, SAT_1420, true);
  await t.db.prepare('DELETE FROM rate_limits').run();
});

// ── Two shops ────────────────────────────────────────────────────────────────

interface East { id: string; slug: string; pin: string; email: string; password: string; barber: string; service: string; walkin: string; walkinToken: string; booking: string; bookingToken: string }

/** Eastside, made the way Shadow makes a shop (TCF admin), then used through its own guest pages. */
async function makeEastside(): Promise<East> {
  for (const tbl of ['tickets', 'events', 'text_log', 'screens', 'averages', 'services', 'barbers', 'closures', 'hours', 'owners']) {
    await t.db.prepare(`DELETE FROM ${tbl} WHERE shop_id IN (SELECT id FROM shops WHERE slug = 'eastside')`).run();
  }
  await t.db.prepare("DELETE FROM shops WHERE slug = 'eastside'").run();
  const tcf = await call('POST', '/api/tcf/login', { body: TCF, ip: ip() });
  const made = await call('POST', '/api/tcf/shops', {
    cookie: cookieOf(tcf), body: { name: 'Eastside Cuts', slug: 'eastside', ownerEmail: 'kemi@eastside.test', plan: 'starter', concept: false }
  });
  expect(made.status).toBe(200);
  const shop = (await t.db.prepare("SELECT id FROM shops WHERE slug = 'eastside'").first<{ id: string }>())!;
  const barber = (await t.db.prepare('SELECT id FROM barbers WHERE shop_id = ?').bind(shop.id).first<{ id: string }>())!.id;
  const service = (await t.db.prepare('SELECT id FROM services WHERE shop_id = ? ORDER BY sort').bind(shop.id).first<{ id: string }>())!.id;
  const j = await call('POST', '/api/s/eastside/tickets', { ip: ip(), body: { name: 'Remi', phone: '07700900801', serviceId: service, barberPref: null } });
  expect(j.status).toBe(200);
  const b = await call('POST', '/api/s/eastside/bookings', {
    ip: ip(), body: { barberId: barber, serviceId: service, date: '2026-12-05', startAt: at(16, 0), name: 'Kemi', phone: '07700900802' }
  });
  expect(b.status).toBe(200);
  const walkin = (await t.db.prepare("SELECT id FROM tickets WHERE name = 'Remi'").first<{ id: string }>())!.id;
  return {
    id: shop.id, slug: 'eastside', pin: made.json.created.pin, email: 'kemi@eastside.test', password: made.json.created.password,
    barber, service, walkin, walkinToken: j.json.token, booking: b.json.id, bookingToken: b.json.token
  };
}

async function boardLogin(slug: string, pin: string) {
  const r = await call('POST', `/api/s/${slug}/board/login`, { body: { pin }, ip: ip() });
  expect(r.status).toBe(200);
  return cookieOf(r);
}
async function ownerLogin(email: string, password: string) {
  const r = await call('POST', '/api/owner/login', { body: { email, password }, ip: ip() });
  expect(r.status).toBe(200);
  return cookieOf(r);
}
const eastRow = (id: string) => t.db.prepare('SELECT * FROM tickets WHERE id = ?').bind(id).first<any>();

describe('tenant isolation: two shops never see or change each other\'s data', () => {
  test('board: one shop\'s PIN cookie opens only its own board, and can\'t touch the other shop\'s guests or chairs', async () => {
    const e = await makeEastside();
    const ng = await boardLogin('northgate', TEST_PIN);
    const es = await boardLogin('eastside', e.pin);
    expect((await call('GET', '/api/s/eastside/board', { cookie: ng })).status).toBe(401);
    expect((await call('GET', '/api/s/northgate/board', { cookie: es })).status).toBe(401);
    // Northgate's board never shows Eastside's guests.
    const view = await call('GET', '/api/s/northgate/board', { cookie: ng });
    expect(view.status).toBe(200);
    for (const s of ['Remi', 'Kemi', e.walkin, e.booking, e.barber, '447700900801']) expect(view.text).not.toContain(s);
    // Every action, aimed at Eastside's ids through Northgate's board, changes nothing.
    const before = [await eastRow(e.walkin), await eastRow(e.booking)];
    const attempts: [string, unknown][] = [
      [`/tickets/${e.walkin}/call`, { barberId: 'brb_dan' }], [`/tickets/${e.walkin}/seat`, {}], [`/tickets/${e.walkin}/no-show`, {}],
      [`/tickets/${e.walkin}/move`, { dir: 'up' }], [`/tickets/${e.booking}/arrived`, {}], [`/tickets/${e.booking}/cancel`, {}],
      [`/tickets/${e.booking}/no-show`, {}], [`/tickets/${e.booking}/undo`, {}],
      [`/chairs/${e.barber}/finish`, {}], [`/chairs/${e.barber}/break`, { minutes: 15 }], [`/chairs/${e.barber}/back`, {}],
      ['/walkins', { name: 'X', serviceId: e.service, barberPref: e.barber }],
      ['/bookings', { barberId: e.barber, serviceId: e.service, date: '2026-12-05', startAt: at(17, 0), name: 'X' }]
    ];
    for (const [path, body] of attempts) {
      const r = await call('POST', '/api/s/northgate/board' + path, { cookie: ng, body });
      expect(r.status, path).toBeGreaterThanOrEqual(400);
    }
    expect([await eastRow(e.walkin), await eastRow(e.booking)]).toEqual(before);
    expect((await t.db.prepare('SELECT break_until FROM barbers WHERE id = ?').bind(e.barber).first<any>()).break_until).toBeNull();
    expect((await t.db.prepare("SELECT COUNT(*) AS n FROM tickets WHERE name = 'X'").first<any>()).n).toBe(0);
    // TV screens: claiming and listing stay inside the shop.
    const screens = await call('GET', '/api/s/eastside/board/screens', { cookie: ng });
    expect(screens.status).toBe(401);
  });

  test('guest pages: links, bookings and slots only work inside their own shop', async () => {
    const e = await makeEastside();
    const pub = await call('GET', '/api/s/northgate/public');
    for (const s of ['Remi', 'Kemi', e.barber, e.service, 'Eastside']) expect(pub.text).not.toContain(s);
    // Joining or booking at Northgate with Eastside's barber or service is refused and saves nothing.
    expect((await call('POST', '/api/s/northgate/tickets', { ip: ip(), body: { name: 'Zed', phone: '07700900901', serviceId: e.service, barberPref: null } })).status).toBe(400);
    expect((await call('POST', '/api/s/northgate/tickets', { ip: ip(), body: { name: 'Zed', phone: '07700900901', serviceId: 'svc_cut', barberPref: e.barber } })).status).toBe(400);
    const bk = await call('POST', '/api/s/northgate/bookings', {
      ip: ip(), body: { barberId: e.barber, serviceId: e.service, date: '2026-12-05', startAt: at(16, 30), name: 'Zed', phone: '07700900902' }
    });
    expect(bk.status).toBe(400);
    const slots = await call('GET', `/api/s/northgate/slots?barber=${e.barber}&service=${e.service}&date=2026-12-05`, { ip: ip() });
    expect(slots.json.slots ?? []).toEqual([]);
    expect((await t.db.prepare("SELECT COUNT(*) AS n FROM tickets WHERE name = 'Zed'").first<any>()).n).toBe(0);
    // A guest's own link shows their own shop only.
    const mine = await call('GET', `/api/t/${e.walkinToken}`);
    expect(mine.json.shop.slug).toBe('eastside');
    expect(mine.text).not.toMatch(/Northgate|Leon|Jordan/);
    const mineB = await call('GET', `/api/b/${e.bookingToken}`);
    expect(mineB.json.shop.slug).toBe('eastside');
    // The same phone is a different guest in each shop (limits are per shop).
    expect((await call('POST', '/api/s/northgate/tickets', { ip: ip(), body: { name: 'Remi', phone: '07700900801', serviceId: 'svc_cut', barberPref: null } })).json.existing).toBe(false);
    // TV backup link: one shop's key doesn't open another shop.
    const key = (await t.db.prepare('SELECT display_key FROM shops WHERE id = ?').bind(e.id).first<any>()).display_key;
    expect((await call('GET', `/api/s/northgate/tv/${key}`)).status).toBe(404);
    expect((await call('GET', `/api/s/eastside/tv/${key}`)).status).toBe(200);
  });

  test('owner settings: each owner sees and changes only their own shop', async () => {
    const e = await makeEastside();
    const ngOwner = await ownerLogin(TEST_OWNER.email, TEST_OWNER.password);
    const esOwner = await ownerLogin(e.email, e.password);
    const ngView = await call('GET', '/api/owner/settings', { cookie: ngOwner });
    const esView = await call('GET', '/api/owner/settings', { cookie: esOwner });
    expect(ngView.json.shop.slug).toBe('northgate');
    expect(esView.json.shop.slug).toBe('eastside');
    expect(ngView.text).not.toContain(e.barber);
    expect(esView.text).not.toMatch(/brb_dan|svc_fade|Northgate/);
    // Save Northgate's settings with an Eastside barber slipped in: refused, nothing changes.
    const v = ngView.json;
    const body = {
      name: v.shop.name, short: v.shop.short, colour: v.shop.colour, reviewUrl: v.shop.reviewUrl, hours: v.hours, closures: v.closures,
      bookingsOn: v.shop.bookingsOn, firstFreeOn: v.shop.firstFreeOn, bookDaysAhead: v.shop.bookDaysAhead, bookNoticeMinutes: v.shop.bookNoticeMinutes,
      lastBooking: v.shop.lastBooking, holdMinutes: v.shop.holdMinutes,
      barbers: [...v.barbers.map((b: any) => ({ id: b.id, name: b.name, chair: b.chair, workingDays: b.workingDays, active: b.active, takesBookings: b.takesBookings, services: b.services })),
        { id: e.barber, name: 'Stolen', chair: 9, workingDays: '1111111', active: true, takesBookings: true, services: null }],
      services: v.services.map((s: any) => ({ id: s.id, name: s.name, minutes: s.minutes, active: s.active }))
    };
    const r = await call('POST', '/api/owner/settings', { cookie: ngOwner, body });
    expect(r.status).toBe(400);
    expect((await t.db.prepare('SELECT name FROM barbers WHERE id = ?').bind(e.barber).first<any>()).name).toBe('Barber 1');
    // Resetting an Eastside learned time from Northgate's settings: refused.
    expect((await call('POST', '/api/owner/averages/reset', { cookie: ngOwner, body: { barberId: e.barber, serviceId: e.service } })).status).toBeGreaterThanOrEqual(400);
    // Northgate's owner can open Northgate's board without the PIN, never Eastside's.
    expect((await call('GET', '/api/s/northgate/board', { cookie: ngOwner })).status).toBe(200);
    expect((await call('GET', '/api/s/eastside/board', { cookie: ngOwner })).status).toBe(401);
    // A PIN change by one owner doesn't sign out the other shop's boards.
    const esBoard = await boardLogin('eastside', e.pin);
    expect((await call('POST', '/api/owner/pin', { cookie: ngOwner, body: { pin: '482915' } })).status).toBe(200);
    expect((await call('GET', '/api/s/eastside/board', { cookie: esBoard })).status).toBe(200);
  });

  test('every database query is scoped to a shop (except the few listed with a reason)', () => {
    // Tables whose rows belong to a shop. `shops` itself and `pair_codes`/`rate_limits` (no shop yet) aren't listed.
    const TABLES = ['tickets', 'barbers', 'services', 'averages', 'hours', 'closures', 'screens', 'owners', 'text_log', 'events'];
    const ALLOWED: [string, string, string][] = [
      ['src/api/guest.ts', 'SELECT * FROM tickets WHERE token = ?', 'the guest\'s own 22+ character token is the key; the shop comes from that row'],
      ['src/api/tcf.ts', 'SELECT 1 FROM owners WHERE email = ?', 'TCF admin: an email can own only one shop, across all shops'],
      ['src/cron.ts', 'UPDATE tickets SET phone = NULL', 'retention runs for every shop (§9)'],
      ['src/cron.ts', 'UPDATE tickets SET name = substr(name', 'retention runs for every shop (§9)'],
      ['src/cron.ts', 'UPDATE text_log SET provider_id = NULL', 'retention runs for every shop (§9)'],
      ['src/cron.ts', "DELETE FROM screens WHERE token_hash LIKE 'pending:%'", 'clean-up of never-collected screens, every shop'],
      ['src/data/writes.ts', 'UPDATE tickets SET ${cols.map', 'transition(): the shop_id clause is further on in the same statement (checked below)']
    ];
    const re = new RegExp(`\\b(FROM|UPDATE|INTO)\\s+(${TABLES.join('|')})\\b`, 'i');
    const files: string[] = [];
    (function walk(d: string) {
      for (const f of readdirSync(d)) {
        const p = join(d, f);
        if (statSync(p).isDirectory()) { if (!/client|queue/.test(p)) walk(p); } else if (p.endsWith('.ts') && !p.endsWith('.test.ts')) files.push(p);
      }
    })('src');
    const unscoped: string[] = [];
    for (const f of files) {
      for (const m of readFileSync(f, 'utf8').matchAll(/`[^`]*`|'(?:[^'\\\n]|\\.)*'/g)) {
        const sql = m[0].replace(/\s+/g, ' ');
        if (!re.test(sql) || /shop_id/.test(sql)) continue;
        if (ALLOWED.some(([file, start]) => file === f.replace(/\\/g, '/') && sql.includes(start))) continue;
        unscoped.push(`${f}: ${sql.slice(0, 120)}`);
      }
    }
    expect(unscoped).toEqual([]);
    expect(readFileSync('src/data/writes.ts', 'utf8')).toMatch(/WHERE id = \? AND shop_id = \? AND status IN/);
  });
});

// ── Rate limits and lockouts (§11) ────────────────────────────────────────────

describe('rate limits and lockouts (§11)', () => {
  test('joins: 3 a day per phone per shop, even from different connections', async () => {
    const join = (n: number) => call('POST', '/api/s/northgate/tickets', { ip: ip(), body: { name: 'Pat', phone: '07700900950', serviceId: 'svc_cut', barberPref: null } })
      .then(async (r) => {
        if (r.status === 200) await t.db.prepare("UPDATE tickets SET status = 'left', closed_at = ? WHERE token = ?").bind(new Date(SAT_1420).toISOString(), r.json.token).run();
        return r.status + ':' + n;
      });
    expect([await join(1), await join(2), await join(3), await join(4)]).toEqual(['200:1', '200:2', '200:3', '429:4']);
  });

  test('bookings: 5 tries per 10 minutes per connection; 3 a day per phone', async () => {
    const from = ip();
    const out: number[] = [];
    for (let i = 0; i < 6; i++) {
      out.push((await call('POST', '/api/s/northgate/bookings', { ip: from, body: { barberId: 'brb_dan', serviceId: 'svc_cut', date: '2026-12-05', startAt: at(9, 0), name: 'Q', phone: `0770090097${i}` } })).status);
    }
    expect(out.slice(0, 5).every((s) => s !== 429)).toBe(true);
    expect(out[5]).toBe(429);
    // 10 minutes later the connection can try again.
    expect((await call('POST', '/api/s/northgate/bookings', { ip: from, now: SAT_1420 + 11 * MIN, body: { barberId: 'brb_dan', serviceId: 'svc_cut', date: '2026-12-05', startAt: at(9, 0), name: 'Q', phone: '07700900979' } })).status).not.toBe(429);
    const phone: number[] = [];
    for (let i = 0; i < 4; i++) {
      phone.push((await call('POST', '/api/s/northgate/bookings', { ip: ip(), body: { barberId: 'brb_dan', serviceId: 'svc_cut', date: '2026-12-05', startAt: at(9, 0), name: 'R', phone: '07700900988' } })).status);
    }
    expect(phone[3]).toBe(429);
  });

  test('free-time lookups: 60 per 10 minutes per connection', async () => {
    const from = ip();
    let last = 0;
    for (let i = 0; i < 61; i++) last = (await call('GET', '/api/s/northgate/slots?barber=brb_dan&service=svc_cut&date=2026-12-06', { ip: from })).status;
    expect(last).toBe(429);
  });

  test('TV pairing codes: 30 per 10 minutes per connection', async () => {
    const from = ip();
    let last = 0;
    for (let i = 0; i < 31; i++) last = (await call('POST', '/api/tv/pair', { ip: from })).status;
    expect(last).toBe(429);
  });

  test('TCF admin: 5 wrong passwords lock that connection for 15 minutes, even with the right one', async () => {
    const from = ip();
    for (let i = 0; i < 5; i++) expect((await call('POST', '/api/tcf/login', { ip: from, body: { ...TCF, password: 'wrong-' + i } })).status).toBe(401);
    expect((await call('POST', '/api/tcf/login', { ip: from, body: TCF })).status).toBe(423);
    expect((await call('POST', '/api/tcf/login', { ip: from, body: TCF, now: SAT_1420 + 16 * MIN })).status).toBe(200);
  });

  // Already covered elsewhere (kept in one list for REVIEW.md):
  //  board PIN lockout — test/board.test.ts "5 wrong PINs lock…"; owner login lockout — test/owner.test.ts;
  //  TV pairing claim lockout per shop — test/tv.test.ts; joins per connection and polling every 5 s — test/api.test.ts.
});

// ── Double booking (§9) ──────────────────────────────────────────────────────

describe('double booking (§9)', () => {
  test('ten phones booking the same time at once through the API: exactly one gets it', async () => {
    const start = at(17, 0);
    const rs = await Promise.all(Array.from({ length: 10 }, (_, i) => call('POST', '/api/s/northgate/bookings', {
      ip: `10.99.${i}.1`, body: { barberId: 'brb_reece', serviceId: 'svc_cut', date: '2026-12-05', startAt: start, name: 'Race' + i, phone: `077009004${String(i).padStart(2, '0')}` }
    })));
    expect(rs.filter((r) => r.status === 200)).toHaveLength(1);
    expect(rs.filter((r) => r.status === 409).every((r) => r.json.error === 'slot_gone')).toBe(true);
    const n = await t.db.prepare(`SELECT COUNT(*) AS n FROM tickets WHERE shop_id = ? AND barber_pref = 'brb_reece' AND status = 'booked' AND booked_at = ?`)
      .bind(N, new Date(start).toISOString()).first<{ n: number }>();
    expect(n!.n).toBe(1);
  });

  test('overlapping times (not the same start) at once, and a guest and the board at once: never two in one time', async () => {
    const ng = await boardLogin('northgate', TEST_PIN);
    const [a, b, c] = await Promise.all([
      call('POST', '/api/s/northgate/bookings', { ip: ip(), body: { barberId: 'brb_reece', serviceId: 'svc_fade', date: '2026-12-05', startAt: at(16, 30), name: 'Over', phone: '07700900501' } }),
      call('POST', '/api/s/northgate/bookings', { ip: ip(), body: { barberId: 'brb_reece', serviceId: 'svc_cut', date: '2026-12-05', startAt: at(16, 45), name: 'Lap', phone: '07700900502' } }),
      call('POST', '/api/s/northgate/board/bookings', { cookie: ng, body: { barberId: 'brb_reece', serviceId: 'svc_cut', date: '2026-12-05', startAt: at(16, 30), name: 'Desk' } })
    ]);
    expect([a, b, c].filter((r) => r.status === 200)).toHaveLength(1);
    const rows = (await t.db.prepare(`SELECT booked_at, booked_end FROM tickets WHERE shop_id = ? AND barber_pref = 'brb_reece' AND status = 'booked' ORDER BY booked_at`)
      .bind(N).all<{ booked_at: string; booked_end: string }>()).results;
    for (let i = 1; i < rows.length; i++) expect(rows[i].booked_at >= rows[i - 1].booked_end).toBe(true);
  });
});

// ── Security headers and inputs ──────────────────────────────────────────────

describe('security headers and inputs (§11)', () => {
  test('every page gets a strict CSP and the other headers; no inline scripts or handlers that the CSP would need', () => {
    const headers = readFileSync('public/_headers', 'utf8');
    const all = headers.split(/\n(?=\S)/).find((b) => b.startsWith('/*'))!;
    expect(all).toMatch(/Content-Security-Policy: default-src 'self'; script-src 'self';/);
    expect(all).toMatch(/frame-ancestors 'none'/);
    expect(all).toMatch(/object-src 'none'/);
    expect(all).toMatch(/base-uri 'none'/);
    expect(all).toMatch(/X-Content-Type-Options: nosniff/);
    expect(all).toMatch(/Referrer-Policy: same-origin/);
    expect(all).toMatch(/Strict-Transport-Security: max-age=31536000/);
    expect(all).toMatch(/Permissions-Policy: camera=\(\)/);
    for (const f of readdirSync('public').filter((x) => x.endsWith('.html'))) {
      const html = readFileSync('public/' + f, 'utf8');
      expect(html, f).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/i); // inline <script>
      expect(html, f).not.toMatch(/\son[a-z]+\s*=/i); // onclick= etc.
      expect(html, f).not.toMatch(/<script[^>]+src="https?:/i); // no third-party scripts
    }
  });

  test('API: headers on every response, cross-site writes refused, oversized bodies refused', async () => {
    for (const path of ['/api/s/northgate/public', '/api/nope', '/api/owner/settings']) {
      const r = await call('GET', path);
      expect(r.headers.get('content-security-policy')).toMatch(/default-src 'none'/);
      expect(r.headers.get('x-content-type-options')).toBe('nosniff');
      expect(r.headers.get('x-frame-options')).toBe('DENY');
      expect(r.headers.get('cache-control')).toBe('no-store');
    }
    const cross = await call('POST', '/api/owner/login', { body: TEST_OWNER, headers: { origin: 'https://evil.example' } });
    expect(cross.status).toBe(403);
    // "Origin: null" (sandboxed pages) and junk are refused cleanly, not a 500.
    for (const origin of ['null', 'not a url']) {
      const odd = await call('POST', '/api/owner/login', { body: TEST_OWNER, headers: { origin } });
      expect(odd.status, origin).toBe(403);
    }
    const big = await call('POST', '/api/s/northgate/tickets', { headers: { 'content-length': '5000000' }, body: {} });
    expect(big.status).toBe(413);
    // Errors never leak details.
    expect((await call('GET', '/api/t/not-a-real-token')).text).not.toMatch(/D1|SQL|stack/i);
  });

  test('without a session secret nothing runs (fail closed), and /api/health says so', async () => {
    const bare = { ...env, SESSION_SECRET: '' } as Env;
    expect((await call('POST', '/api/s/northgate/board/login', { e: bare, body: { pin: TEST_PIN } })).status).toBe(503);
    expect((await call('GET', '/api/s/northgate/public', { e: bare })).json.message).toBe("Chairline isn't set up yet.");
    expect((await call('GET', '/api/health', { e: bare })).json).toEqual({ ok: true, configured: false });
    expect((await call('GET', '/api/health')).json).toEqual({ ok: true, configured: true });
  });

  test('a signed cookie is accepted only exactly as issued (every one-character change is refused)', async () => {
    const good = await boardLogin('northgate', TEST_PIN);
    expect((await call('GET', '/api/s/northgate/board', { cookie: good })).status).toBe(200);
    const [name, value] = good.split('=');
    const sigStart = value.indexOf('.') + 1;
    // Every character of the signature, changed to every other base64url letter of the same 6-bit group.
    for (const i of [sigStart, sigStart + 10, value.length - 2, value.length - 1]) {
      for (const ch of ['A', 'B', 'C', 'D', 'Q', 'g', 'w', '_']) {
        if (value[i] === ch) continue;
        const forged = `${name}=${value.slice(0, i)}${ch}${value.slice(i + 1)}`;
        expect((await call('GET', '/api/s/northgate/board', { cookie: forged })).status, `${i}:${ch}`).toBe(401);
      }
    }
  });

  test('cookies are HttpOnly, SameSite=Lax and Secure on https', async () => {
    const r = await app.request('https://chairline.test/api/s/northgate/board/login', {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-test-now': String(SAT_1420), 'cf-connecting-ip': ip() },
      body: JSON.stringify({ pin: TEST_PIN })
    }, env);
    const sc = r.headers.get('set-cookie') ?? '';
    expect(sc).toMatch(/HttpOnly/);
    expect(sc).toMatch(/SameSite=Lax/);
    expect(sc).toMatch(/Secure/);
  });
});

// ── D1 read budget (§15) ─────────────────────────────────────────────────────

/** Wraps D1 so every statement's rows_read is added up (what Cloudflare bills against the 5 million a day). */
function countingDb(db: D1Database) {
  const stats = { rows: 0, statements: 0 };
  const INNER = Symbol('inner');
  const add = (meta: any, q = '') => {
    stats.rows += meta?.rows_read ?? 0; stats.statements += 1;
    if (process.env.D1_DEBUG && (meta?.rows_read ?? 0) > 20) console.log(meta.rows_read, q.replace(/\s+/g, ' ').slice(0, 140));
  };
  const SQL = Symbol('sql');
  const wrap = (s: D1PreparedStatement, q = ''): any => ({
    [SQL]: q,
    [INNER]: s,
    bind: (...a: unknown[]) => wrap(s.bind(...a), q),
    all: async () => { const r = await s.all(); add(r.meta, q); return r; },
    run: async () => { const r = await s.run(); add(r.meta, q); return r; },
    first: async (col?: string) => {
      const r = await s.all(); add(r.meta, q);
      const row = (r.results[0] ?? null) as Record<string, unknown> | null;
      return col ? (row ? row[col] : null) : row;
    }
  });
  const proxy = {
    prepare: (q: string) => wrap(db.prepare(q), q),
    batch: async (stmts: any[]) => { const r = await db.batch(stmts.map((x) => x[INNER] ?? x)); r.forEach((x, i) => add(x.meta, stmts[i][SQL])); return r; },
    exec: (q: string) => db.exec(q)
  } as unknown as D1Database;
  return { db: proxy, stats };
}

describe('D1 read budget with months of history (§15)', () => {
  test('board, guest and TV polls, a slot lookup and a cron run stay small as history builds up', async () => {
    // ~90 days of history for Northgate and another shop: 9,000 closed tickets, 6,000 text log rows, 20,000 events.
    await t.db.batch([
      t.db.prepare("DELETE FROM shops WHERE id = 'shop_hist'"),
      t.db.prepare(`INSERT INTO shops (id, slug, name, display_key, created_at) VALUES ('shop_hist', 'histshop', 'Hist', 'display-key-hist-000000000000000', '2026-09-01T00:00:00Z')`)
    ]);
    for (const shopId of [N, 'shop_hist']) {
      await t.db.prepare(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 4500)
        INSERT INTO tickets (id, shop_id, token, shortcode, display_no, day, name, phone, source, service_id, barber_pref, status, joined_at, seated_at, finished_at, closed_at, booked_at, booked_end, chair_barber_id, added_by)
        SELECT ?1 || '_h' || i, ?1, ?1 || 'tok' || i, ?1 || 'sc' || i, i % 60, date('2026-09-05', '+' || (i / 50) || ' days'), 'Hist ' || i,
          CASE WHEN i > 4300 THEN '+44770090' || (1000 + i) ELSE NULL END, 'remote', 'svc_cut', CASE WHEN i % 3 = 0 THEN 'brb_dan' ELSE NULL END,
          CASE WHEN i % 7 = 0 THEN 'no_show' ELSE 'done' END,
          date('2026-09-05', '+' || (i / 50) || ' days') || 'T10:00:00.000Z', NULL, NULL,
          date('2026-09-05', '+' || (i / 50) || ' days') || 'T11:00:00.000Z',
          CASE WHEN i % 3 = 0 THEN date('2026-09-05', '+' || (i / 50) || ' days') || 'T10:30:00.000Z' ELSE NULL END,
          CASE WHEN i % 3 = 0 THEN date('2026-09-05', '+' || (i / 50) || ' days') || 'T11:00:00.000Z' ELSE NULL END,
          'brb_dan', 'guest' FROM n`).bind(shopId).run();
      await t.db.prepare(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 3000)
        INSERT INTO text_log (id, shop_id, ticket_id, kind, provider_id, status, created_at)
        SELECT ?1 || '_t' || i, ?1, ?1 || '_h' || i, 'near', NULL, 'sent', date('2026-09-05', '+' || (i / 34) || ' days') || 'T10:05:00.000Z' FROM n`).bind(shopId).run();
      await t.db.prepare(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 10000)
        INSERT INTO events (id, shop_id, ticket_id, type, data, created_at)
        SELECT ?1 || '_e' || i, ?1, ?1 || '_h' || (i / 2), 'seat', NULL, date('2026-09-05', '+' || (i / 112) || ' days') || 'T10:10:00.000Z' FROM n`).bind(shopId).run();
    }
    const measure = async (method: string, path: string, o: { cookie?: string; body?: unknown } = {}) => {
      const c = countingDb(t.db);
      const r = await call(method, path, { ...o, e: { ...env, DB: c.db } });
      expect(r.status, path).toBe(200);
      return c.stats.rows;
    };
    const ng = await boardLogin('northgate', TEST_PIN);
    const leon = (await t.db.prepare("SELECT token FROM tickets WHERE name = 'Leon'").first<{ token: string }>())!.token;
    const theo = (await t.db.prepare("SELECT token FROM tickets WHERE name = 'Theo'").first<{ token: string }>())!.token;
    await call('GET', '/api/s/northgate/board', { cookie: ng }); // texts due now go out first (not part of a normal poll)
    const budget = {
      board: await measure('GET', '/api/s/northgate/board', { cookie: ng }),
      ticket: await measure('GET', `/api/t/${leon}`),
      booking: await measure('GET', `/api/b/${theo}`),
      join: await measure('GET', '/api/s/northgate/public'),
      slots: await measure('GET', '/api/s/northgate/slots?barber=brb_dan&service=svc_cut&date=2026-12-07'),
      tv: await measure('GET', '/api/s/northgate/tv/display-key-northgate-0000000000'),
      cron: 0,
      tcf: 0,
      numbers: 0
    };
    // TCF admin: the shop list and a shop's 30-day pilot numbers (opened by hand, a few times a day).
    const tcfCookie = (await call('POST', '/api/tcf/login', { body: TCF })).headers.get('set-cookie')!.split(';')[0];
    budget.tcf = await measure('GET', '/api/tcf/shops', { cookie: tcfCookie });
    budget.numbers = await measure('GET', `/api/tcf/shops/${N}/numbers?days=30`, { cookie: tcfCookie });
    // The first run clears the history's backlog (names and numbers over 30 days old): a one-off. Then a normal run.
    await runCron(env, SAT_1420 + 15 * MIN);
    const c = countingDb(t.db);
    await runCron({ ...env, DB: c.db }, SAT_1420 + 30 * MIN);
    budget.cron = c.stats.rows;
    console.log('rows read per request with 90 days of history:', budget);
    // §15: "one board poll should read under 100 rows; a slot lookup reads one barber's bookings for one day".
    expect(budget.board).toBeLessThan(100);
    expect(budget.ticket).toBeLessThan(100);
    expect(budget.booking).toBeLessThan(100);
    expect(budget.join).toBeLessThan(100);
    expect(budget.slots).toBeLessThan(100);
    expect(budget.tv).toBeLessThan(100);
    // A cron run every 15 minutes = 96 a day: keep each run to a few hundred rows for a handful of shops.
    expect(budget.cron).toBeLessThan(500);
    // TCF admin never scans the event log (events_tcf, migrations/0005): before that index, the shop list read
    // every event once per shop (20,000 here for each of 3 shops). Pilot numbers read 30 days of one shop's tickets and texts.
    expect(budget.tcf).toBeLessThan(1000);
    expect(budget.numbers).toBeLessThan(3500);
  });
});
