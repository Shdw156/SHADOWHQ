// Phase 4 — TV display, QR code and pairing (BUILD_SPEC §5, §5.1, §11).
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { makeDb, seed, SAT_1420, MIN, TEST_PIN } from './helpers.ts';
import type { TestDb } from './helpers.ts';
import { createApp } from '../src/app.ts';
import type { Env } from '../src/env.ts';
import { qrMatrix, qrSvg, rsDivisor, rsRemainder, formatBits } from '../src/lib/qr.ts';
import { PAIR_ALPHABET } from '../src/lib/crypto.ts';

let t: TestDb;
let env: Env;
const app = createApp();
let staffCookie = '';
let ipSeq = 0;
let clock = SAT_1420;

interface Res { status: number; json: any; headers: Headers }
async function call(method: string, path: string, o: { body?: unknown; now?: number; cookie?: string | null; auth?: string; ip?: string } = {}): Promise<Res> {
  const headers: Record<string, string> = { 'x-test-now': String(o.now ?? clock), 'cf-connecting-ip': o.ip ?? `10.4.0.${ipSeq}` };
  if (o.cookie) headers.cookie = o.cookie;
  if (o.auth) headers.authorization = 'Bearer ' + o.auth;
  if (o.body !== undefined) headers['content-type'] = 'application/json';
  const res = await app.request(path, { method, headers, body: o.body !== undefined ? JSON.stringify(o.body) : undefined }, env);
  const text = await res.text();
  let json: any = null;
  try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, json, headers: res.headers };
}
const cookieOf = (r: Res) => (r.headers.get('set-cookie') ?? '').split(';')[0];
const S = '/api/s/northgate/board/screens';

async function newCode(now = clock) {
  const r = await call('POST', '/api/tv/pair', { now });
  expect(r.status).toBe(200);
  return r.json as { code: string; nonce: string; expiresAt: number };
}
const poll = (p: { code: string; nonce: string }, now: number, extra: { ip?: string } = {}) =>
  call('GET', `/api/tv/pair/${p.code}?nonce=${encodeURIComponent(p.nonce)}`, { now, ...extra });
const claim = (code: string, name = 'Front window', now = clock, cookie: string | null = staffCookie) =>
  call('POST', S + '/claim', { body: { code, name }, now, cookie });

/** Full pairing: code → claim → the screen collects its token. */
async function pairScreen(name = 'Front window') {
  const p = await newCode();
  expect((await claim(p.code.slice(0, 3) + ' ' + p.code.slice(3).toLowerCase(), name)).status).toBe(200);
  const r = await poll(p, clock + 3000);
  expect(r.json.status).toBe('paired');
  return { token: r.json.token as string, cookie: cookieOf(r), setCookie: r.headers.get('set-cookie') ?? '' };
}

beforeAll(async () => {
  t = await makeDb();
  env = { DB: t.db, SESSION_SECRET: 'test-secret-test-secret-test-secret', APP_DOMAIN: 'chairline.test', TEST_CLOCK: '1' } as Env;
});
afterAll(async () => { await t.mf.dispose(); });
beforeEach(async () => {
  ipSeq++;
  await seed(t.db, SAT_1420, true);
  await t.db.batch([t.db.prepare('DELETE FROM rate_limits'), t.db.prepare('DELETE FROM pair_codes')]);
  clock = SAT_1420;
  const r = await call('POST', '/api/s/northgate/board/login', { body: { pin: TEST_PIN }, ip: '10.9.9.' + ipSeq });
  staffCookie = cookieOf(r);
});

describe('QR code (server-side SVG)', () => {
  test('Reed–Solomon matches the ISO 18004 worked example (1-M "HELLO WORLD")', () => {
    const data = [32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17];
    expect(rsRemainder(data, rsDivisor(10))).toEqual([196, 35, 39, 119, 235, 215, 231, 226, 93, 23]);
  });

  test('format bits for level M are the standard values', () => {
    expect(formatBits(0).toString(2).padStart(15, '0')).toBe('101010000010010');
    expect(formatBits(5).toString(2).padStart(15, '0')).toBe('100000011001110');
  });

  test('finder patterns, sizes and a valid SVG for a real join link', () => {
    const m = qrMatrix('https://chairline.tcfcore.com/s/northgate?src=tv');
    expect(m.size).toBe(m.version * 4 + 17);
    const finder = ['1111111', '1000001', '1011101', '1011101', '1011101', '1000001', '1111111'];
    for (const [ox, oy] of [[0, 0], [m.size - 7, 0], [0, m.size - 7]]) {
      for (let y = 0; y < 7; y++) expect(m.modules[oy + y].slice(ox, ox + 7).map((v) => (v ? '1' : '0')).join('')).toBe(finder[y]);
    }
    const svg = qrSvg('https://chairline.test/s/northgate');
    expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
    expect(svg).not.toMatch(/<script/i);
  });

  test('GET /api/s/{shop}/qr.svg points at the join page with ?src=tv, cacheable', async () => {
    const r = await call('GET', '/api/s/northgate/qr.svg?src=tv');
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toMatch(/image\/svg\+xml/);
    expect(r.headers.get('cache-control')).toMatch(/max-age=3600/);
    expect(String(r.json)).toMatch(/^<svg/);
    expect(String(r.json)).toContain('<title>Join Northgate Barbers</title>');
    const dl = await call('GET', '/api/s/northgate/qr.svg?download=1');
    expect(dl.headers.get('content-disposition')).toMatch(/attachment; filename="northgate-qr.svg"/);
    expect((await call('GET', '/api/s/nope/qr.svg')).status).toBe(404);
  });

  test('the printed QR (poster and cards) is black on white', async () => {
    const r = await call('GET', '/api/s/northgate/qr.svg?src=print');
    expect(r.status).toBe(200);
    expect(String(r.json)).toContain('#FFFFFF');
    expect(String(r.json)).toContain('#121210');
  });
});

describe('Pages served at shop addresses (public/_redirects)', () => {
  const rules = readFileSync('public/_redirects', 'utf8').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'))
    .map((l) => l.split(/\s+/));

  test('every rewrite lands on a page that exists', () => {
    for (const [, to, code] of rules) {
      expect(code).toBe('200');
      expect(existsSync(`public${to}.html`)).toBe(true);
    }
  });

  test('the print kit and the screen link come before the join page, so /s/{shop} does not swallow them', () => {
    const at = (from: string) => rules.findIndex((r) => r[0] === from);
    expect(at('/s/:shop/print')).toBeGreaterThanOrEqual(0);
    expect(at('/s/:shop/print')).toBeLessThan(at('/s/:shop'));
    expect(at('/s/:shop/tv/:key')).toBeLessThan(at('/s/:shop'));
  });
});

describe('Pairing (§5.1, §11)', () => {
  test('a new code is 6 characters from the safe alphabet, valid 10 minutes', async () => {
    const p = await newCode();
    expect(p.code).toMatch(/^[A-Z0-9]{6}$/);
    for (const ch of p.code) expect(PAIR_ALPHABET).toContain(ch);
    expect(p.code).not.toMatch(/[01OIL]/);
    expect(p.expiresAt - clock).toBe(10 * MIN);
    expect(p.nonce.length).toBeGreaterThanOrEqual(40);
    expect((await poll(p, clock + 2000)).json.status).toBe('waiting');
  });

  test('claim → the TV gets its token within one poll, once; the code alone gives nothing', async () => {
    const p = await newCode();
    const c = await claim(p.code, 'Front window');
    expect(c.status).toBe(200);
    expect(c.json.toast).toBe('Paired. Look at the screen.');
    expect(c.json.screens).toHaveLength(1);
    expect(c.json.screens[0].pending).toBe(true);
    // Someone who saw the code but doesn't hold the nonce gets nothing.
    expect((await call('GET', `/api/tv/pair/${p.code}?nonce=${'x'.repeat(43)}`, { now: clock + 1000 })).json.status).toBe('expired');
    const r = await poll(p, clock + 3000);
    expect(r.json.status).toBe('paired');
    expect(r.json.token).toMatch(/^[A-Za-z0-9_-]{43}$/); // 32 random bytes
    const sc = r.headers.get('set-cookie') ?? '';
    expect(sc).toMatch(/clt=/);
    expect(sc).toMatch(/HttpOnly/i);
    expect(sc).toMatch(/Max-Age=34560000/); // 400 days
    // Single use: the next poll (or a replay) can't collect again.
    expect((await poll(p, clock + 6000)).json.status).toBe('expired');
    // Stored hashed, never in plain text.
    const row = await t.db.prepare('SELECT token_hash FROM screens WHERE shop_id = ?').bind('shop_northgate').first<{ token_hash: string }>();
    expect(row!.token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(row!.token_hash).not.toContain(r.json.token);
    const list = await call('GET', S, { cookie: staffCookie });
    expect(list.json.screens[0]).toMatchObject({ name: 'Front window', pending: false });
  });

  test('claiming needs the board PIN cookie (or an owner session)', async () => {
    const p = await newCode();
    expect((await claim(p.code, 'X', clock, null)).status).toBe(401);
    expect((await call('GET', S)).status).toBe(401);
  });

  test('a code is single use and expires after 10 minutes', async () => {
    const p = await newCode();
    expect((await claim(p.code)).status).toBe(200);
    expect((await claim(p.code)).status).toBe(404);
    const old = await newCode();
    const late = await claim(old.code, 'Late', clock + 10 * MIN + 1000);
    expect(late.status).toBe(404);
    expect(late.json.message).toBe("That code doesn't match a screen. Check the TV and try again.");
    expect((await poll(old, clock + 10 * MIN + 2000)).json.status).toBe('expired');
  });

  test('a badly typed code is refused without counting as a wrong try', async () => {
    const r = await claim('K7P2');
    expect(r.status).toBe(400);
    expect(r.json.message).toBe('Enter the 6-character code on the screen.');
    expect((await claim('K7P2Q0')).status).toBe(400); // 0 is never in a code
  });

  test('10 wrong codes in 10 minutes lock claiming for 15 minutes', async () => {
    const good = await newCode();
    for (let i = 0; i < 9; i++) {
      const r = await claim('AAAAA' + PAIR_ALPHABET[i + 2], 'X', clock + i * 1000);
      expect(r.status).toBe(404);
    }
    const tenth = await claim('BBBBBB', 'X', clock + 9000);
    expect(tenth.status).toBe(423);
    expect(tenth.json.message).toBe('Too many wrong codes. Try again in 15 minutes.');
    // Even the right code is refused while locked.
    expect((await claim(good.code, 'X', clock + 60_000)).status).toBe(423);
    // 15 minutes later it works again (with a fresh code).
    const later = clock + 9000 + 15 * MIN + 1000;
    const fresh = await newCode(later);
    expect((await claim(fresh.code, 'Front window', later)).status).toBe(200);
  });

  test('the lockout is per shop: another shop can still pair', async () => {
    await addSecondShop();
    for (let i = 0; i < 10; i++) await claim('CCCCC' + PAIR_ALPHABET[i], 'X', clock + i * 1000);
    expect((await claim('DDDDDD', 'X', clock + 20_000)).status).toBe(423);
    const other = await call('POST', '/api/s/eastside/board/login', { body: { pin: TEST_PIN }, ip: '10.8.8.8' });
    const p = await newCode();
    const r = await call('POST', '/api/s/eastside/board/screens/claim', { body: { code: p.code, name: 'Window' }, cookie: cookieOf(other), now: clock + 21_000 });
    expect(r.status).toBe(200);
  });
});

describe('The paired screen', () => {
  test('reads the TV view by cookie or by the localStorage token; first names only, no numbers', async () => {
    // A staff walk-in typed with a surname shows as the first name only.
    await call('POST', '/api/s/northgate/board/walkins', { body: { name: 'Marcus Smith', serviceId: 'svc_cut' }, cookie: staffCookie });
    const s = await pairScreen();
    const byCookie = await call('GET', '/api/tv', { cookie: s.cookie, now: clock + 10_000 });
    expect(byCookie.status).toBe(200);
    const byHeader = await call('GET', '/api/tv', { auth: s.token, now: clock + 20_000 });
    expect(byHeader.status).toBe(200);
    const v = byHeader.json;
    expect(v.shop.name).toBe('Northgate Barbers');
    const text = JSON.stringify(v);
    expect(text).not.toMatch(/Smith/);
    expect(text).not.toMatch(/\+44|07700/); // never phone numbers
    expect(text).not.toMatch(/token|phone/i);
    const names = v.upNext.map((r: any) => r.name);
    expect(names).toContain('Marcus');
    expect(v.upNext.length).toBeLessThanOrEqual(6);
    expect(v.qr).toBe('/api/s/northgate/qr.svg?src=tv');
  });

  test('"Up next" mixes walk-ins and bookings by estimated start; bookings show their time', async () => {
    const s = await pairScreen();
    const v = (await call('GET', '/api/tv', { auth: s.token, now: clock + 5000 })).json;
    const booked = v.upNext.filter((r: any) => r.booked);
    const walkins = v.upNext.filter((r: any) => !r.booked);
    expect(walkins.length).toBeGreaterThan(0);
    expect(booked.length).toBeGreaterThan(0);
    for (const b of booked) { expect(b.time).toMatch(/^\d{1,2}:\d{2}$/); expect(b.who).toBeTruthy(); }
    for (const w of walkins) { expect(typeof w.wait).toBe('number'); expect(w.who).toBeTruthy(); }
    expect(v.chairs.map((c: any) => c.barber)).toEqual(['Dan', 'Kofi', 'Reece']);
    expect(v.open).toBe(true);
    expect(v.lineWait).toBeGreaterThanOrEqual(0);
  });

  test('called and break states show on the chairs', async () => {
    const s = await pairScreen();
    const board = (await call('GET', '/api/s/northgate/board', { cookie: staffCookie })).json;
    const free = board.chairs.find((c: any) => c.state === 'free' && c.next?.kind === 'walkin');
    if (free) {
      const r = await call('POST', `/api/s/northgate/board/tickets/${free.next.ticketId}/call`, { body: { barberId: free.barberId, force: true }, cookie: staffCookie });
      expect(r.status).toBe(200);
    }
    await call('POST', '/api/s/northgate/board/chairs/brb_reece/break', { body: { minutes: 30, force: true }, cookie: staffCookie });
    const v = (await call('GET', '/api/tv', { auth: s.token, now: clock + 5000 })).json;
    if (free) expect(v.chairs.find((c: any) => c.state === 'called').guest).toBe(free.next.name.split(' ')[0]);
    const reece = v.chairs.find((c: any) => c.barber === 'Reece');
    if (reece.state === 'break') expect(reece.back).toMatch(/^\d{1,2}:\d{2}$/);
  });

  test('stays paired after a restart: the cookie alone (no localStorage) still works; boot refreshes the cookie', async () => {
    const s = await pairScreen();
    const r = await call('GET', '/api/tv?boot=1', { cookie: s.cookie, now: clock + 86_400_000 });
    expect(r.status).toBe(200);
    expect(r.headers.get('set-cookie') ?? '').toMatch(/clt=.*Max-Age=34560000/);
    // And localStorage alone (cookie lost) also works, and puts the cookie back.
    const h = await call('GET', '/api/tv', { auth: s.token, now: clock + 2 * 86_400_000 });
    expect(h.status).toBe(200);
    expect(h.headers.get('set-cookie') ?? '').toMatch(/clt=/);
  });

  test('last seen is updated (at most every 2 minutes)', async () => {
    const s = await pairScreen();
    await call('GET', '/api/tv', { auth: s.token, now: clock + 5 * MIN });
    const a = await t.db.prepare('SELECT last_seen_at FROM screens WHERE shop_id = ?').bind('shop_northgate').first<{ last_seen_at: string }>();
    await call('GET', '/api/tv', { auth: s.token, now: clock + 5 * MIN + 30_000 });
    const b = await t.db.prepare('SELECT last_seen_at FROM screens WHERE shop_id = ?').bind('shop_northgate').first<{ last_seen_at: string }>();
    expect(a!.last_seen_at).toBe(new Date(clock + 5 * MIN).toISOString());
    expect(b!.last_seen_at).toBe(a!.last_seen_at);
  });

  test('Remove revokes the screen at once and sends it back to a pairing code', async () => {
    const s = await pairScreen('Back wall');
    const list = (await call('GET', S, { cookie: staffCookie })).json.screens;
    const del = await call('DELETE', `${S}/${list[0].id}`, { cookie: staffCookie });
    expect(del.status).toBe(200);
    expect(del.json.toast).toBe('Back wall removed. It shows a new code now.');
    const r = await call('GET', '/api/tv', { auth: s.token, cookie: s.cookie });
    expect(r.status).toBe(401);
    expect(r.json.error).toBe('unpaired');
    expect(r.headers.get('set-cookie') ?? '').toMatch(/clt=;.*Max-Age=0/);
  });

  test('a screen token only reads its own shop; another shop cannot remove it', async () => {
    await addSecondShop();
    const s = await pairScreen();
    const v = (await call('GET', '/api/tv', { auth: s.token })).json;
    expect(v.shop.slug).toBe('northgate');
    const list = (await call('GET', S, { cookie: staffCookie })).json.screens;
    const other = await call('POST', '/api/s/eastside/board/login', { body: { pin: TEST_PIN }, ip: '10.8.8.9' });
    await t.db.prepare("INSERT INTO pair_codes (code, nonce_hash, created_at, expires_at, screen_id) VALUES ('ZZZZZZ', 'x', '2026-12-05T14:00:00.000Z', '2099-01-01T00:00:00.000Z', ?)")
      .bind(list[0].id).run();
    const del = await call('DELETE', `/api/s/eastside/board/screens/${list[0].id}`, { cookie: cookieOf(other) });
    expect(del.status).toBe(404);
    // Its pairing code is untouched too (pair_codes has no shop column, so the delete checks the screen's shop).
    expect(await t.db.prepare("SELECT screen_id FROM pair_codes WHERE code = 'ZZZZZZ'").first()).toEqual({ screen_id: list[0].id });
    expect((await call('GET', '/api/s/eastside/board/screens', { cookie: cookieOf(other) })).json.screens).toEqual([]);
    expect((await call('GET', '/api/tv', { auth: s.token })).status).toBe(200);
  });
});

describe('Backup TV link (/s/{shop}/tv/{displayKey})', () => {
  test('the right key reads the view; a wrong key or another shop\'s key does not', async () => {
    await addSecondShop();
    const ok = await call('GET', '/api/s/northgate/tv/display-key-northgate-0000000000');
    expect(ok.status).toBe(200);
    expect(ok.json.shop.slug).toBe('northgate');
    expect((await call('GET', '/api/s/northgate/tv/display-key-northgate-0000000001')).status).toBe(404);
    expect((await call('GET', '/api/s/eastside/tv/display-key-northgate-0000000000')).status).toBe(404);
  });
});

/** A second, empty shop for isolation checks. */
async function addSecondShop() {
  const { hashPassword } = await import('../src/lib/crypto.ts');
  const pin = await hashPassword(TEST_PIN, 1000);
  await t.db.batch([
    t.db.prepare("DELETE FROM screens WHERE shop_id = 'shop_eastside'"),
    t.db.prepare("DELETE FROM shops WHERE id = 'shop_eastside'"),
    t.db.prepare(`INSERT INTO shops (id, slug, name, display_key, board_pin_hash, created_at) VALUES ('shop_eastside', 'eastside', 'Eastside Cuts', 'display-key-eastside-00000000000', ?, ?)`)
      .bind(pin, new Date(SAT_1420).toISOString())
  ]);
}
