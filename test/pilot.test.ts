// Before the first pilot: Twilio delivery reports (texts that didn't arrive) and the pilot numbers in TCF admin.
import { createHmac } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { makeDb, seed, SAT_1420, MIN } from './helpers.ts';
import type { TestDb } from './helpers.ts';
import { createApp } from '../src/app.ts';
import type { Env } from '../src/env.ts';
import { hashPassword } from '../src/lib/crypto.ts';
import { statusCallbackUrl, twilioSignatureOk } from '../src/sms/twilio.ts';

const SHOP = 'shop_northgate';
const DAY = 24 * 60 * MIN;
const TCF = { email: 'shadow@tcf.test', password: 'tcf-admin-password-1' };
const TOKEN = 'twilio-auth-token-for-tests';
const STATUS = 'https://chairline.test/api/sms/twilio/status';
let t: TestDb;
let env: Env;
const app = createApp();
let ipSeq = 0;

async function call(method: string, path: string, o: { body?: unknown; cookie?: string; headers?: Record<string, string>; raw?: string; e?: Env } = {}) {
  const headers: Record<string, string> = {
    'x-test-now': String(SAT_1420), 'cf-connecting-ip': `10.5.0.${ipSeq}`,
    ...(o.body !== undefined ? { 'content-type': 'application/json' } : {}),
    ...(o.cookie ? { cookie: o.cookie } : {}), ...(o.headers ?? {})
  };
  const body = o.raw ?? (o.body !== undefined ? JSON.stringify(o.body) : undefined);
  const res = await app.request(path, { method, headers, body }, o.e ?? env);
  const text = await res.text();
  let json: any = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, json, text, headers: res.headers };
}
const cookieOf = (r: { headers: Headers }) => (r.headers.get('set-cookie') ?? '').split(';')[0];
const tcfLogin = async () => cookieOf(await call('POST', '/api/tcf/login', { body: TCF }));
const events = (type: string) => t.db.prepare('SELECT * FROM events WHERE shop_id = ? AND type = ?').bind(SHOP, type).all<any>().then((r) => r.results);
const ticketId = async (name: string) => (await t.db.prepare('SELECT id FROM tickets WHERE name = ? AND shop_id = ?').bind(name, SHOP).first<{ id: string }>())!.id;

/** Twilio's signature, worked out independently with Node's crypto: full URL, then each POST field sorted by name. */
function sign(url: string, params: Record<string, string>, token = TOKEN) {
  const data = Object.keys(params).sort().map((k) => k + params[k]).join('');
  return createHmac('sha1', token).update(url + data).digest('base64');
}
/** A delivery report as Twilio sends it (form-encoded, signed). */
function report(params: Record<string, string>, o: { url?: string; signUrl?: string; signature?: string } = {}) {
  const url = o.url ?? `${STATUS}?shop=${SHOP}`;
  return call('POST', url, {
    raw: new URLSearchParams(params).toString(),
    headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-twilio-signature': o.signature ?? sign(o.signUrl ?? url, params) }
  });
}
const undelivered = (sid = 'SMleon', extra: Record<string, string> = {}) => ({
  MessageSid: sid, SmsSid: sid, AccountSid: 'ACtest', MessageStatus: 'undelivered', SmsStatus: 'undelivered', ErrorCode: '30003',
  To: '+447700900111', From: 'Northgate', ApiVersion: '2010-04-01', ...extra
});

beforeAll(async () => {
  t = await makeDb();
  env = {
    DB: t.db, SESSION_SECRET: 'test-secret-test-secret-test-secret', APP_DOMAIN: 'chairline.test', TEST_CLOCK: '1', SMS_PROVIDER: 'twilio',
    TWILIO_ACCOUNT_SID: 'ACtest', TWILIO_AUTH_TOKEN: TOKEN,
    TCF_ADMIN_EMAIL: TCF.email, TCF_ADMIN_PASSWORD_HASH: await hashPassword(TCF.password, 1000)
  } as Env;
});
afterAll(async () => { await t.mf.dispose(); });
beforeEach(async () => {
  ipSeq++;
  await seed(t.db, SAT_1420, true);
  await t.db.batch([t.db.prepare('DELETE FROM rate_limits'), t.db.prepare('DELETE FROM text_log'), t.db.prepare("DELETE FROM events WHERE type LIKE 'sms_%'")]);
  // Leon was texted "nearly up" a minute ago; Twilio's message id is SMleon.
  await t.db.prepare(`INSERT INTO text_log (id, shop_id, ticket_id, kind, provider_id, status, created_at) VALUES ('log_leon', ?, ?, 'near', 'SMleon', 'sent', ?)`)
    .bind(SHOP, await ticketId('Leon'), new Date(SAT_1420 - MIN).toISOString()).run();
});

describe('Text delivery reports (Twilio status callbacks)', () => {
  test('each text asks Twilio for a delivery report, with the shop in the signed URL', () => {
    expect(statusCallbackUrl(env, SHOP)).toBe(`${STATUS}?shop=${SHOP}`);
    // Twilio can't reach a laptop, so local runs don't ask.
    expect(statusCallbackUrl({ ...env, APP_DOMAIN: 'localhost:8787' }, SHOP)).toBeNull();
  });

  test('the signature check matches an independent HMAC-SHA1, with or without the :443 port', async () => {
    const params: [string, string][] = [['MessageStatus', 'delivered'], ['AccountSid', 'ACtest'], ['MessageSid', 'SM1']];
    const url = `${STATUS}?shop=${SHOP}`;
    const good = sign(url, Object.fromEntries(params));
    expect(await twilioSignatureOk(TOKEN, url, params, good)).toBe(true);
    expect(await twilioSignatureOk(TOKEN, url.replace('chairline.test', 'chairline.test:443'), params, good)).toBe(true);
    expect(await twilioSignatureOk('another-token', url, params, good)).toBe(false);
    expect(await twilioSignatureOk(TOKEN, url, [...params, ['ErrorCode', '1']], good)).toBe(false);
    expect(await twilioSignatureOk(TOKEN, url.replace(SHOP, 'shop_other'), params, good)).toBe(false);
    expect(await twilioSignatureOk(TOKEN, url, params, '')).toBe(false);
  });

  test('a text that didn\'t arrive is recorded once for the ticket, with no number or message in it', async () => {
    const r = await report(undelivered());
    expect(r.status).toBe(204);
    const ev = await events('sms_undelivered');
    expect(ev).toHaveLength(1);
    expect(ev[0].ticket_id).toBe(await ticketId('Leon'));
    expect(JSON.parse(ev[0].data)).toEqual({ status: 'undelivered', code: 30003, kind: 'near' });
    expect(ev[0].data).not.toMatch(/447700|Northgate/);
    // Twilio may report it again: still one.
    expect((await report(undelivered())).status).toBe(204);
    expect(await events('sms_undelivered')).toHaveLength(1);
    // The text still counts against the allowance (Twilio still charges for it), and nothing else changed.
    expect((await t.db.prepare("SELECT status FROM text_log WHERE id = 'log_leon'").first<any>()).status).toBe('sent');
  });

  test('delivered, sent or queued reports write nothing', async () => {
    for (const status of ['queued', 'sent', 'delivered']) {
      const r = await report(undelivered('SMleon', { MessageStatus: status, SmsStatus: status, ErrorCode: '' }));
      expect(r.status, status).toBe(204);
    }
    expect(await events('sms_undelivered')).toHaveLength(0);
  });

  test('a wrong or missing signature, a changed shop, or another account is refused', async () => {
    expect((await report(undelivered(), { signature: 'bm9wZQ==' })).status).toBe(403);
    expect((await call('POST', `${STATUS}?shop=${SHOP}`, { raw: new URLSearchParams(undelivered()).toString(), headers: { 'content-type': 'application/x-www-form-urlencoded' } })).status).toBe(403);
    // Signed for one shop, sent with another in the URL.
    expect((await report(undelivered(), { url: `${STATUS}?shop=shop_other`, signUrl: `${STATUS}?shop=${SHOP}` })).status).toBe(403);
    expect((await report(undelivered('SMleon', { AccountSid: 'ACsomeoneelse' }))).status).toBe(403);
    // Without Twilio set up, there's nothing here.
    expect((await call('POST', `${STATUS}?shop=${SHOP}`, { raw: '', e: { ...env, TWILIO_AUTH_TOKEN: undefined } })).status).toBe(404);
    expect(await events('sms_undelivered')).toHaveLength(0);
  });

  test('a report only touches the shop it was sent for (shop-scoped lookup)', async () => {
    // Correctly signed, but for another shop: Northgate's text isn't found there, so nothing is written.
    const r = await report(undelivered(), { url: `${STATUS}?shop=shop_other` });
    expect(r.status).toBe(204);
    expect(await t.db.prepare("SELECT COUNT(*) AS n FROM events WHERE type = 'sms_undelivered'").first<any>()).toEqual({ n: 0 });
  });

  test('errors 30041/30042 (the network blocked the name) also show NAME REFUSED; TCF admin shows the count', async () => {
    expect((await report(undelivered('SMleon', { ErrorCode: '30042' }))).status).toBe(204);
    const refused = await events('sms_sender_refused');
    expect(refused).toHaveLength(1);
    expect(JSON.parse(refused[0].data)).toEqual({ error: 'twilio_30042', later: true });
    const list = await call('GET', '/api/tcf/shops', { cookie: await tcfLogin() });
    expect(list.json.shops.find((s: any) => s.slug === 'northgate')).toMatchObject({ senderRefused: true, undelivered: 1 });
  });
});

describe('Pilot numbers in TCF admin (day-14 review)', () => {
  async function setUpFortnight() {
    const now = SAT_1420;
    const iso = (ms: number) => new Date(ms).toISOString();
    const set = (name: string, cols: string, ...args: unknown[]) =>
      t.db.prepare(`UPDATE tickets SET ${cols} WHERE name = ? AND shop_id = ?`).bind(...args, name, SHOP).run();
    await t.db.prepare("UPDATE shops SET created_at = '2026-09-01T09:00:00.000Z' WHERE id = ?").bind(SHOP).run();
    // Walk-ins today: Leon (from home) waited 22 min and is done; Amir (counter) waited 20 min and is in the chair.
    await set('Leon', "status = 'done', seated_at = ?, finished_at = ?", iso(now), iso(now + 25 * MIN));
    await set('Amir', "status = 'seated', seated_at = ?", iso(now + MIN));
    await set('Sam', "status = 'left', closed_at = ?", iso(now));
    await set('Jordan', "status = 'no_show', closed_at = ?", iso(now));
    // Bookings today: Theo done, Ellis cancelled, Kwame a no-show, Nia (added by staff) still to come.
    await set('Theo', "status = 'done'");
    await set('Ellis', "status = 'cancelled'");
    await set('Kwame', "status = 'no_show'");
    // 20 days ago: one walk-in from home (inside 30 days, outside 14). Next week: a booking (not yet).
    await t.db.prepare(`INSERT INTO tickets (id, shop_id, token, shortcode, display_no, day, name, phone, source, service_id, status, joined_at, seated_at, added_by, booked_at)
        VALUES ('tkt_old', ?, 'tok-old-xxxxxxxxxxxxxxxxxxxx', 'scold1', 1, '2026-11-15', 'Old', NULL, 'remote', 'svc_cut', 'done', '2026-11-15T10:00:00.000Z', '2026-11-15T10:40:00.000Z', 'guest', NULL),
               ('tkt_next', ?, 'tok-next-xxxxxxxxxxxxxxxxxxx', 'scnext', 1, '2026-12-10', 'Next', NULL, 'remote', 'svc_cut', 'booked', '2026-12-05T10:00:00.000Z', NULL, 'guest', '2026-12-10T11:00:00.000Z')`)
      .bind(SHOP, SHOP).run();
    // Texts: two sent today, one that failed to send (not counted), one 20 days ago.
    await t.db.prepare(`INSERT INTO text_log (id, shop_id, ticket_id, kind, provider_id, status, created_at) VALUES
        ('log_2', ?1, 'x', 'reminder', NULL, 'sent', ?2), ('log_3', ?1, 'x', 'near', NULL, 'failed', ?2), ('log_4', ?1, 'tkt_old', 'near', NULL, 'sent', '2026-11-15T10:05:00.000Z')`)
      .bind(SHOP, iso(now)).run();
    await report(undelivered()); // Leon's text didn't arrive
  }

  test('the last 14 days: walk-ins, bookings, average wait and texts, counts only', async () => {
    await setUpFortnight();
    const r = await call('GET', `/api/tcf/shops/${SHOP}/numbers?days=14`, { cookie: await tcfLogin() });
    expect(r.status).toBe(200);
    expect(r.json).toEqual({
      shop: { id: SHOP, name: 'Northgate Barbers', slug: 'northgate' },
      days: 14, from: '2026-11-22', to: '2026-12-05', periods: [7, 14, 30], sinceSetUp: null,
      walkins: { total: 5, fromHome: 3, atCounter: 2, served: 1, left: 1, noShows: 1, avgWaitMinutes: 21 },
      bookings: { total: 4, online: 3, byStaff: 1, served: 1, cancelled: 1, noShows: 1 },
      texts: { sent: 2, undelivered: 1 }
    });
    // No names or numbers leave the database.
    expect(r.text).not.toMatch(/Leon|Amir|Theo|447700/);
  });

  test('30 days takes in the older visit; an unknown period means 14; a new shop says when it was set up', async () => {
    await setUpFortnight();
    const cookie = await tcfLogin();
    const m = await call('GET', `/api/tcf/shops/${SHOP}/numbers?days=30`, { cookie });
    expect(m.json).toMatchObject({ from: '2026-11-06', walkins: { total: 6, fromHome: 4, served: 2, avgWaitMinutes: 27 }, texts: { sent: 3 } });
    expect((await call('GET', `/api/tcf/shops/${SHOP}/numbers?days=99`, { cookie })).json.days).toBe(14);
    await t.db.prepare("UPDATE shops SET created_at = '2026-12-01T09:00:00.000Z' WHERE id = ?").bind(SHOP).run();
    expect((await call('GET', `/api/tcf/shops/${SHOP}/numbers?days=14`, { cookie })).json.sinceSetUp).toBe('2026-12-01');
  });

  test('TCF only: no cookie → 401; an owner or board cookie can\'t read it; unknown shop → 404', async () => {
    expect((await call('GET', `/api/tcf/shops/${SHOP}/numbers`)).status).toBe(401);
    const owner = await call('POST', '/api/owner/login', { body: { email: 'owner@northgate.test', password: 'northgate-demo' } });
    expect((await call('GET', `/api/tcf/shops/${SHOP}/numbers`, { cookie: cookieOf(owner) })).status).toBe(401);
    expect((await call('GET', '/api/tcf/shops/shop_nope/numbers', { cookie: await tcfLogin() })).status).toBe(404);
  });
});
