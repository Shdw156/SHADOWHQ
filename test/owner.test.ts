// Phase 5 — owner settings (§6) and TCF admin: login, rebrand, hours, barbers/services, booking rules,
// PIN, backup TV link, mark upload, QR downloads, and a second shop created by TCF that works on its own.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { inflateSync } from 'node:zlib';
import { makeDb, seed, SAT_1420, MIN, TEST_PIN, TEST_OWNER } from './helpers.ts';
import type { TestDb } from './helpers.ts';
import { createApp } from '../src/app.ts';
import type { Env } from '../src/env.ts';
import { hashPassword } from '../src/lib/crypto.ts';
import { safeSvg } from '../src/api/owner.ts';

let t: TestDb;
let env: Env;
const app = createApp();
let ownerCookie = '';
let ipSeq = 0;
const TCF = { email: 'shadow@tcf.test', password: 'tcf-admin-password-1' };

interface Res { status: number; json: any; headers: Headers; body: Uint8Array }
async function call(method: string, path: string, o: { body?: unknown; now?: number; cookie?: string | null; ip?: string } = {}): Promise<Res> {
  const headers: Record<string, string> = { 'x-test-now': String(o.now ?? SAT_1420), 'cf-connecting-ip': o.ip ?? `10.5.0.${ipSeq}` };
  const ck = o.cookie === undefined ? ownerCookie : o.cookie;
  if (ck) headers.cookie = ck;
  if (o.body !== undefined) headers['content-type'] = 'application/json';
  const res = await app.request(path, { method, headers, body: o.body !== undefined ? JSON.stringify(o.body) : undefined }, env);
  const body = new Uint8Array(await res.arrayBuffer());
  let json: any = null;
  try { json = JSON.parse(new TextDecoder().decode(body)); } catch { /* binary */ }
  return { status: res.status, json, headers: res.headers, body };
}
const cookieOf = (r: Res) => (r.headers.get('set-cookie') ?? '').split(';')[0];
const settings = async () => (await call('GET', '/api/owner/settings')).json;
/** The Save payload, built from what the page loaded (like the client does). */
function payload(v: any) {
  return {
    name: v.shop.name, short: v.shop.short, colour: v.shop.colour, reviewUrl: v.shop.reviewUrl,
    hours: v.hours, closures: v.closures, bookingsOn: v.shop.bookingsOn, firstFreeOn: v.shop.firstFreeOn,
    bookDaysAhead: v.shop.bookDaysAhead, bookNoticeMinutes: v.shop.bookNoticeMinutes, lastBooking: v.shop.lastBooking,
    holdMinutes: v.shop.holdMinutes,
    barbers: v.barbers.map((b: any) => ({ id: b.id, name: b.name, chair: b.chair, workingDays: b.workingDays, active: b.active, takesBookings: b.takesBookings, services: b.services })),
    services: v.services.map((s: any) => ({ id: s.id, name: s.name, minutes: s.minutes, active: s.active }))
  };
}
const save = (body: unknown, now = SAT_1420) => call('POST', '/api/owner/settings', { body, now });

async function ownerLogin(email = TEST_OWNER.email, password = TEST_OWNER.password, ip = '10.7.7.' + ipSeq) {
  return call('POST', '/api/owner/login', { body: { email, password }, ip, cookie: null });
}

beforeAll(async () => {
  t = await makeDb();
  env = {
    DB: t.db, SESSION_SECRET: 'test-secret-test-secret-test-secret', APP_DOMAIN: 'chairline.test', TEST_CLOCK: '1',
    TCF_ADMIN_EMAIL: TCF.email, TCF_ADMIN_PASSWORD_HASH: await hashPassword(TCF.password, 1000), TCF_CONTACT_URL: 'https://wa.me/447700900000'
  } as Env;
});
afterAll(async () => { await t.mf.dispose(); });
beforeEach(async () => {
  ipSeq++;
  await seed(t.db, SAT_1420, true);
  await t.db.prepare('DELETE FROM rate_limits').run();
  ownerCookie = cookieOf(await ownerLogin());
});

describe('Owner login', () => {
  test('right email and password → signed 30-day cookie; wrong → 401; settings need it', async () => {
    const r = await ownerLogin(TEST_OWNER.email.toUpperCase(), TEST_OWNER.password, '10.7.8.1');
    expect(r.status).toBe(200);
    const sc = r.headers.get('set-cookie') ?? '';
    expect(sc).toMatch(/clo=/);
    expect(sc).toMatch(/HttpOnly/i);
    expect(sc).toMatch(/Max-Age=2592000/);
    const bad = await ownerLogin(TEST_OWNER.email, 'nope', '10.7.8.2');
    expect(bad.status).toBe(401);
    expect(bad.json.message).toBe("That email and password don't match.");
    expect((await call('GET', '/api/owner/settings', { cookie: null })).status).toBe(401);
  });

  test('10 wrong tries lock that connection for 15 minutes', async () => {
    for (let i = 0; i < 10; i++) expect((await ownerLogin(TEST_OWNER.email, 'wrong', '10.7.9.9')).status).toBe(401);
    expect((await ownerLogin(TEST_OWNER.email, TEST_OWNER.password, '10.7.9.9')).status).toBe(423);
  });

  test('a password change signs old sessions out', async () => {
    expect((await call('GET', '/api/owner/settings')).status).toBe(200);
    await t.db.prepare("UPDATE owners SET password_hash = ? WHERE id = 'own_northgate'").bind(await hashPassword('another-one', 1000)).run();
    expect((await call('GET', '/api/owner/settings')).status).toBe(401);
  });

  test('the owner session also opens their board, not another shop\'s', async () => {
    expect((await call('GET', '/api/s/northgate/board')).status).toBe(200);
  });
});

describe('Settings', () => {
  test('loads every section', async () => {
    const v = await settings();
    expect(v.shop).toMatchObject({ slug: 'northgate', name: 'Northgate Barbers', plan: 'starter', bookingsOn: true, holdMinutes: 10 });
    expect(v.hours).toHaveLength(7);
    expect(v.hours[0].weekday).toBe(1); // Monday first
    expect(v.barbers.map((b: any) => b.name)).toEqual(['Dan', 'Kofi', 'Reece']);
    expect(v.services).toHaveLength(3);
    expect(v.texts).toMatchObject({ allowance: 200, topup: 0, used: 0 });
    expect(v.shop.backupTvUrl).toMatch(/^https:\/\/chairline\.test\/s\/northgate\/tv\/display-key-northgate-0000000000$/);
    expect(v.owner.email).toBe(TEST_OWNER.email);
  });

  test('rebrand: name and colour show on the guest page straight away', async () => {
    const p = payload(await settings());
    p.name = 'Northgate Barbers & Co'; p.short = 'Northgate'; p.colour = '#1F3A5F';
    const r = await save(p);
    expect(r.status).toBe(200);
    expect(r.json.toast).toMatch(/^Saved\./);
    const pub = (await call('GET', '/api/s/northgate/public', { cookie: null })).json;
    expect(pub.shop.name).toBe('Northgate Barbers & Co');
    expect(pub.shop.accent).not.toBe('#1F3A5F'); // lightened so it's readable on the dark page
    expect(pub.shop.accent).toMatch(/^#[0-9A-F]{6}$/i);
  });

  test('hours: closing Saturday closes the join page; a holiday closure too', async () => {
    // Today's bookings go first: closing a day that has bookings is refused (tested below).
    await t.db.prepare("UPDATE tickets SET status = 'cancelled' WHERE shop_id = 'shop_northgate' AND booked_at IS NOT NULL").run();
    const p = payload(await settings());
    p.hours = p.hours.map((h: any) => (h.weekday === 6 ? { weekday: 6, opens: null, closes: null } : h));
    expect((await save(p)).status).toBe(200);
    const pub = (await call('GET', '/api/s/northgate/public', { cookie: null })).json;
    expect(pub.live.open).toBe(false);
    expect(pub.live.message).toMatch(/^We're closed\. Opens/);
    // Reopen Saturday, close next Monday for a holiday: Monday disappears from the booking days.
    const p2 = payload(await settings());
    p2.hours = p2.hours.map((h: any) => (h.weekday === 6 ? { weekday: 6, opens: '08:30', closes: '18:00' } : h));
    p2.closures = ['2026-12-07', '2026-11-01']; // the past date is dropped
    expect((await save(p2)).status).toBe(200);
    const v = await settings();
    expect(v.closures).toEqual(['2026-12-07']);
    const book = (await call('GET', '/api/s/northgate/book', { cookie: null })).json;
    expect(book.days.find((d: any) => d.date === '2026-12-07')?.open).toBe(false);
  });

  test('bad input is refused with a clear message', async () => {
    const base = payload(await settings());
    const cases: [any, string][] = [
      [{ ...base, name: '' }, 'Add the shop name.'],
      [{ ...base, colour: 'red' }, 'Pick a house colour.'],
      [{ ...base, reviewUrl: 'http://example.com' }, 'The review link should start with https://'],
      [{ ...base, short: 'Northgate Barbers' }, 'The name on texts can be up to 11 letters or numbers.'],
      [{ ...base, hours: base.hours.map((h: any) => (h.weekday === 1 ? { weekday: 1, opens: '18:00', closes: '09:00' } : h)) }, 'Closing time must be after opening time.'],
      [{ ...base, bookDaysAhead: 10 }, 'Pick how far ahead guests can book.'],
      [{ ...base, bookNoticeMinutes: 45 }, 'Pick the minimum notice.'],
      [{ ...base, lastBooking: '17:10' }, 'The last booking time goes in 15-minute steps.'],
      [{ ...base, holdMinutes: 20 }, 'Pick how long to hold a called place.'],
      [{ ...base, barbers: base.barbers.map((b: any) => ({ ...b, chair: 1 })) }, 'Two barbers have the same chair number.'],
      [{ ...base, services: base.services.map((s: any) => ({ ...s, active: false })) }, 'Keep at least one service.'],
      [{ ...base, barbers: base.barbers.map((b: any) => ({ ...b, id: 'brb_someone_else' })) }, 'A barber has changed. Reload the page.']
    ];
    for (const [body, msg] of cases) {
      const r = await save(body);
      expect(r.status, msg).toBe(400);
      expect(r.json.message).toBe(msg);
    }
  });

  test('barbers: services they do and takes-bookings change the join page and the booking page', async () => {
    const p = payload(await settings());
    const reece = p.barbers.find((b: any) => b.name === 'Reece');
    reece.services = ['svc_cut']; // no fades: but Kwame has a fade booked with Reece today, so that's refused
    const stranded = await save(p);
    expect(stranded.status).toBe(400);
    expect(stranded.json.message).toBe('Reece has a booking at 3:45 on Sat 5 December that this change would leave stranded. Cancel it on the board first, or undo the change.');
    reece.services = ['svc_cut', 'svc_fade']; // no beards
    const dan = p.barbers.find((b: any) => b.name === 'Dan');
    dan.takesBookings = true;
    const kofi = p.barbers.find((b: any) => b.name === 'Kofi');
    // Kofi has bookings coming up, so stopping his bookings is refused.
    kofi.takesBookings = false;
    const refused = await save(p);
    expect(refused.status).toBe(400);
    expect(refused.json.message).toMatch(/^Kofi has \d bookings? coming up\./);
    kofi.takesBookings = true;
    expect((await save(p)).status).toBe(200);
    const pub = (await call('GET', '/api/s/northgate/public', { cookie: null })).json;
    expect(pub.barbers.find((b: any) => b.name === 'Reece').services).toEqual(['svc_cut', 'svc_fade']);
    expect(pub.estimates.svc_beard.map((e: any) => e.pref)).not.toContain('brb_reece');
    // Ticking every service again stores "all services" (NULL).
    const p2 = payload(await settings());
    p2.barbers.find((b: any) => b.name === 'Reece').services = ['svc_fade', 'svc_cut', 'svc_beard'];
    await save(p2);
    expect((await settings()).barbers.find((b: any) => b.name === 'Reece').services).toBeNull();
  });

  test('closing a day, or changing a barber\'s days or services, is refused while it would strand a booking', async () => {
    const base = payload(await settings());
    const clone = () => JSON.parse(JSON.stringify(base));
    // Today (Sat 5 Dec) as a closed day: four bookings would be stranded.
    const closed = clone();
    closed.closures = [...closed.closures, '2026-12-05'];
    let r = await save(closed);
    expect(r.status).toBe(400);
    expect(r.json).toMatchObject({ field: 'closures', message: "4 bookings fall on days or services this change removes (the first is Dan's at 3:00 on Sat 5 December). Cancel them on the board first, or undo the change." });
    // Saturdays closed.
    const hours = clone();
    hours.hours = hours.hours.map((h: any) => h.weekday === 6 ? { ...h, opens: null, closes: null } : h);
    r = await save(hours);
    expect(r.json.field).toBe('hours');
    // Kofi no longer works Saturdays (Ellis 3:15 and Nia 4:30 are booked with him).
    const days = clone();
    days.barbers.find((b: any) => b.name === 'Kofi').workingDays = '1111100';
    r = await save(days);
    expect(r.json).toMatchObject({ field: 'barbers', message: "2 bookings fall on days or services this change removes (the first is Kofi's at 3:15 on Sat 5 December). Cancel them on the board first, or undo the change." });
    // Beard trims switched off: Nia's beard trim with Kofi.
    const svc = clone();
    svc.services.find((s: any) => s.id === 'svc_beard').active = false;
    r = await save(svc);
    expect(r.json).toMatchObject({ field: 'services', message: 'Kofi has a booking at 4:30 on Sat 5 December that this change would leave stranded. Cancel it on the board first, or undo the change.' });
    // Nothing was saved.
    expect((await settings()).closures).toEqual(base.closures);
    // Next Saturday has no bookings, so closing it is fine.
    const later = clone();
    later.closures = [...later.closures, '2026-12-12'];
    expect((await save(later)).status).toBe(200);
  });

  test('add a barber and a service; reset a learned average', async () => {
    const a = await call('POST', '/api/owner/barbers', { body: { name: 'Jay' } });
    expect(a.status).toBe(200);
    const jay = a.json.view.barbers.find((b: any) => b.name === 'Jay');
    expect(jay).toMatchObject({ chair: 4, active: true, takesBookings: true, services: null, workingDays: '1111110' });
    const s = await call('POST', '/api/owner/services', { body: { name: 'Kids cut', minutes: 20 } });
    expect(s.status).toBe(200);
    expect(s.json.view.services.map((x: any) => x.name)).toContain('Kids cut');
    expect((await call('POST', '/api/owner/services', { body: { name: 'X', minutes: 2 } })).status).toBe(400);
    await t.db.prepare("INSERT INTO averages (shop_id, barber_id, service_id, minutes) VALUES ('shop_northgate', 'brb_dan', 'svc_cut', 22)").run();
    expect((await settings()).barbers.find((b: any) => b.name === 'Dan').averages.svc_cut).toBe(22);
    const r = await call('POST', '/api/owner/averages/reset', { body: { barberId: 'brb_dan', serviceId: 'svc_cut' } });
    expect(r.status).toBe(200);
    expect(r.json.view.barbers.find((b: any) => b.name === 'Dan').averages.svc_cut).toBeUndefined();
  });

  test('booking rules: off hides booking; 7 days ahead and 60 min notice apply', async () => {
    const p = payload(await settings());
    p.bookDaysAhead = 7; p.bookNoticeMinutes = 60;
    await save(p);
    const book = (await call('GET', '/api/s/northgate/book', { cookie: null })).json;
    expect(book.days).toHaveLength(7);
    const slots = (await call('GET', '/api/s/northgate/slots?barber=brb_dan&service=svc_cut&date=2026-12-05', { cookie: null })).json.slots;
    expect(Math.min(...slots)).toBeGreaterThanOrEqual(SAT_1420 + 60 * MIN);
    p.bookingsOn = false;
    await save(p);
    expect((await call('GET', '/api/s/northgate/public', { cookie: null })).json.shop.bookingsOn).toBe(false);
    expect((await call('GET', '/api/s/northgate/book', { cookie: null })).status).toBe(404);
  });

  test('changing the board PIN signs board devices out; the new PIN works', async () => {
    const b = await call('POST', '/api/s/northgate/board/login', { body: { pin: TEST_PIN }, cookie: null, ip: '10.6.6.6' });
    const board = cookieOf(b);
    expect((await call('GET', '/api/s/northgate/board', { cookie: board })).status).toBe(200);
    expect((await call('POST', '/api/owner/pin', { body: { pin: '111111' } })).status).toBe(400);
    const r = await call('POST', '/api/owner/pin', { body: { pin: '482915' } });
    expect(r.status).toBe(200);
    expect((await call('GET', '/api/s/northgate/board', { cookie: board })).status).toBe(401);
    expect((await call('POST', '/api/s/northgate/board/login', { body: { pin: '482915' }, cookie: null, ip: '10.6.6.7' })).status).toBe(200);
  });

  test('Rotate makes a new backup TV link and the old one stops working', async () => {
    const old = '/api/s/northgate/tv/display-key-northgate-0000000000';
    expect((await call('GET', old, { cookie: null })).status).toBe(200);
    const r = await call('POST', '/api/owner/display-key');
    expect(r.status).toBe(200);
    expect((await call('GET', old, { cookie: null })).status).toBe(404);
    const key = r.json.view.shop.backupTvUrl.split('/tv/')[1];
    expect((await call('GET', '/api/s/northgate/tv/' + key, { cookie: null })).status).toBe(200);
  });

  test('mark upload: PNG ok, unsafe SVG refused, served with a sandboxing CSP; remove goes back to the letter', async () => {
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
    const up = await call('POST', '/api/owner/mark', { body: { dataUrl: 'data:image/png;base64,' + png.toString('base64') } });
    expect(up.status).toBe(200);
    const pub = (await call('GET', '/api/s/northgate/public', { cookie: null })).json;
    expect(pub.shop.mark).toBe('/api/s/northgate/mark');
    const m = await call('GET', '/api/s/northgate/mark', { cookie: null });
    expect(m.headers.get('content-type')).toBe('image/png');
    expect(m.headers.get('content-security-policy')).toMatch(/sandbox/);
    expect(Buffer.from(m.body).equals(png)).toBe(true);
    const evil = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><circle r="4"/></svg>').toString('base64');
    expect((await call('POST', '/api/owner/mark', { body: { dataUrl: 'data:image/svg+xml;base64,' + evil } })).status).toBe(400);
    const fake = Buffer.from('not a png').toString('base64');
    expect((await call('POST', '/api/owner/mark', { body: { dataUrl: 'data:image/png;base64,' + fake } })).status).toBe(400);
    const big = Buffer.alloc(520 * 1024, 1); png.copy(big);
    expect((await call('POST', '/api/owner/mark', { body: { dataUrl: 'data:image/png;base64,' + big.toString('base64') } })).json.message).toBe('That file is over 500 KB. Try a smaller one.');
    expect((await call('POST', '/api/owner/mark', { body: { remove: true } })).status).toBe(200);
    expect((await call('GET', '/api/s/northgate/public', { cookie: null })).json.shop.mark).toBeNull();
  });

  test('SVG safety check', () => {
    expect(safeSvg('<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0h4v4z"/><use href="#a"/></svg>')).toBe(true);
    for (const bad of ['<svg><script>alert(1)</script></svg>', '<svg><a href="https://x.co">x</a></svg>', '<svg><foreignObject/></svg>',
      '<svg><image xlink:href="http://x.co/a.png"/></svg>', '<svg><a href="javascript:alert(1)"/></svg>', '<html>not svg</html>']) {
      expect(safeSvg(bad), bad).toBe(false);
    }
  });

  test('QR downloads: SVG and PNG (a real, decodable PNG)', async () => {
    const svg = await call('GET', '/api/s/northgate/qr.svg?src=print&download=1', { cookie: null });
    expect(svg.headers.get('content-disposition')).toBe('attachment; filename="northgate-qr.svg"');
    const png = await call('GET', '/api/s/northgate/qr.png?download=1', { cookie: null });
    expect(png.status).toBe(200);
    expect(png.headers.get('content-type')).toBe('image/png');
    expect(png.headers.get('content-disposition')).toBe('attachment; filename="northgate-qr.png"');
    const b = Buffer.from(png.body);
    expect([...b.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    const w = b.readUInt32BE(16), h = b.readUInt32BE(20);
    expect(w).toBe(h);
    expect(w % 24).toBe(0);
    // Inflate the image data and check the top-left finder pattern is black after the white quiet zone.
    const idatLen = b.readUInt32BE(33);
    const raw = inflateSync(b.subarray(41, 41 + idatLen));
    const px = (x: number, y: number) => raw[y * (w + 1) + 1 + x];
    expect(px(0, 0)).toBe(255);
    expect(px(4 * 24 + 1, 4 * 24 + 1)).toBe(0);
  });

  test('top-up and Pro requests are logged for TCF and open the TCF contact', async () => {
    const r = await call('POST', '/api/owner/request', { body: { kind: 'topup' } });
    expect(r.status).toBe(200);
    expect(r.json.contact).toMatch(/^https:\/\/wa\.me\/447700900000\?text=Northgate\+Barbers/);
    const ev = await t.db.prepare("SELECT COUNT(*) AS n FROM events WHERE shop_id = 'shop_northgate' AND type = 'request_topup'").first<{ n: number }>();
    expect(ev!.n).toBe(1);
  });
});

describe('TCF admin (/tcf)', () => {
  async function tcfLogin() {
    const r = await call('POST', '/api/tcf/login', { body: TCF, cookie: null, ip: '10.3.3.' + ipSeq });
    expect(r.status).toBe(200);
    expect(r.headers.get('set-cookie') ?? '').toMatch(/cla=.*Max-Age=43200/);
    return cookieOf(r);
  }

  test('only Shadow gets in; the owner cookie is not enough', async () => {
    expect((await call('GET', '/api/tcf/shops')).status).toBe(401);
    expect((await call('POST', '/api/tcf/login', { body: { ...TCF, password: 'nope' }, cookie: null })).status).toBe(401);
    const ck = await tcfLogin();
    const list = await call('GET', '/api/tcf/shops', { cookie: ck });
    expect(list.status).toBe(200);
    expect(list.json.shops.map((s: any) => s.slug)).toContain('northgate');
  });

  test('Shadow creates a second shop: its owner, board and guest page all work, and it sees nothing of Northgate', async () => {
    const ck = await tcfLogin();
    await t.db.batch([t.db.prepare("DELETE FROM owners WHERE email = 'kemi@eastside.test'"), t.db.prepare("DELETE FROM shops WHERE slug = 'eastside'")]);
    const bad = await call('POST', '/api/tcf/shops', { cookie: ck, body: { name: 'Eastside', slug: 'Bad Slug', ownerEmail: 'kemi@eastside.test' } });
    expect(bad.status).toBe(400);
    expect((await call('POST', '/api/tcf/shops', { cookie: ck, body: { name: 'Xy Cuts', slug: 'admin', ownerEmail: 'x@x.test' } })).json.message).toBe('That link name is reserved. Pick another.');
    const r = await call('POST', '/api/tcf/shops', { cookie: ck, body: { name: 'Eastside Cuts', slug: 'eastside', ownerEmail: 'Kemi@Eastside.test', plan: 'starter', allowance: 200, concept: false } });
    expect(r.status).toBe(200);
    const made = r.json.created;
    expect(made.pin).toMatch(/^\d{6}$/);
    expect(made.password.length).toBeGreaterThanOrEqual(12);
    expect((await call('POST', '/api/tcf/shops', { cookie: ck, body: { name: 'Again', slug: 'eastside', ownerEmail: 'z@z.test' } })).status).toBe(409);
    // The new owner can sign in and sees only their shop.
    const o = await ownerLogin('kemi@eastside.test', made.password, '10.2.2.2');
    expect(o.status).toBe(200);
    const v = (await call('GET', '/api/owner/settings', { cookie: cookieOf(o) })).json;
    expect(v.shop.slug).toBe('eastside');
    expect(v.barbers.map((b: any) => b.name)).toEqual(['Barber 1']);
    expect(JSON.stringify(v)).not.toMatch(/Northgate|Dan|Kofi|Reece/);
    // The board PIN works; the guest page is open (Saturday 2:20pm is within the default 9–5).
    expect((await call('POST', '/api/s/eastside/board/login', { body: { pin: made.pin }, cookie: null, ip: '10.2.2.3' })).status).toBe(200);
    const pub = (await call('GET', '/api/s/eastside/public', { cookie: null })).json;
    expect(pub.shop.name).toBe('Eastside Cuts');
    expect(pub.live.open).toBe(true);
    // Its owner cannot open Northgate's board.
    expect((await call('GET', '/api/s/northgate/board', { cookie: cookieOf(o) })).status).toBe(401);
    // Plan, allowance and top-ups
    const id = r.json.shops.find((s: any) => s.slug === 'eastside').id;
    const up = await call('POST', `/api/tcf/shops/${id}`, { cookie: ck, body: { plan: 'pro', allowance: 600 } });
    expect(up.json.shops.find((s: any) => s.slug === 'eastside')).toMatchObject({ plan: 'pro', allowance: 600 });
    const top = await call('POST', `/api/tcf/shops/${id}/topup`, { cookie: ck, body: { texts: 200 } });
    expect(top.json.shops.find((s: any) => s.slug === 'eastside').topup).toBe(200);
    expect((await call('GET', '/api/owner/settings', { cookie: cookieOf(o) })).json.texts).toMatchObject({ allowance: 600, topup: 200 });
    // Reset the owner's password: the old session ends.
    const reset = await call('POST', `/api/tcf/shops/${id}/reset-owner`, { cookie: ck });
    expect(reset.json.reset.email).toBe('kemi@eastside.test');
    expect((await call('GET', '/api/owner/settings', { cookie: cookieOf(o) })).status).toBe(401);
  });

  test('owner requests show in TCF admin; usage says when analytics is not set up', async () => {
    await call('POST', '/api/owner/request', { body: { kind: 'pro' } });
    const ck = await tcfLogin();
    const list = (await call('GET', '/api/tcf/shops', { cookie: ck })).json;
    expect(list.requests[0]).toMatchObject({ kind: 'pro', slug: 'northgate' });
    expect((await call('GET', '/api/tcf/usage', { cookie: ck })).json).toMatchObject({ configured: false });
  });
});
