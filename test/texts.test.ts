// Phase 6 — texts (near text + booking reminder), allowance and top-ups, and the cron (end of day, retention),
// all on a fake clock with the fake SMS provider (and a stubbed Twilio API for the adapter test).
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { makeDb, seed, SAT_1420, MIN, TEST_PIN } from './helpers.ts';
import type { TestDb } from './helpers.ts';
import { createApp } from '../src/app.ts';
import type { Env } from '../src/env.ts';
import { runTextChecks, textsUsedThisMonth, nearTextFor, reminderTextFor, isGsm, gsmSafe, senderFor } from '../src/sms/texts.ts';
import { fakeOutbox } from '../src/sms/provider.ts';
import { runCron } from '../src/cron.ts';
import { hashPassword } from '../src/lib/crypto.ts';
import type { ShopRow } from '../src/data/rows.ts';

const SHOP = 'shop_northgate';
const DAY = 24 * 60 * MIN;
const TCF = { email: 'shadow@tcf.test', password: 'tcf-admin-password-1' };
let t: TestDb;
let env: Env;
const app = createApp();
let ipSeq = 0;
const at = (h: number, m: number) => Date.UTC(2026, 11, 5, h, m); // Saturday 5 Dec 2026, GMT = UK time

async function call(method: string, path: string, opts: { body?: unknown; now?: number; cookie?: string; e?: Env } = {}) {
  const headers: Record<string, string> = {
    'x-test-now': String(opts.now ?? SAT_1420), 'cf-connecting-ip': `10.6.0.${ipSeq}`,
    ...(opts.body !== undefined ? { 'content-type': 'application/json' } : {}),
    ...(opts.cookie ? { cookie: opts.cookie } : {})
  };
  const res = await app.request(path, { method, headers, body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined }, opts.e ?? env);
  const text = await res.text();
  let json: any = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, json, headers: res.headers };
}
const cookieOf = (r: { headers: Headers }) => (r.headers.get('set-cookie') ?? '').split(';')[0];
const row = (name: string) => t.db.prepare('SELECT * FROM tickets WHERE name = ?').bind(name).first<any>();
const logs = (ticketId?: string) => (ticketId
  ? t.db.prepare('SELECT * FROM text_log WHERE ticket_id = ? ORDER BY created_at').bind(ticketId)
  : t.db.prepare('SELECT * FROM text_log ORDER BY created_at')).all<any>().then((r) => r.results);
const shop = () => t.db.prepare('SELECT * FROM shops WHERE id = ?').bind(SHOP).first<ShopRow>() as Promise<ShopRow>;
const sentTo = (phone: string) => fakeOutbox.filter((m) => m.to === phone);
const run = (now = SAT_1420, e: Env = env) => runTextChecks(e, SHOP, now);

let wSeq = 0;
async function walkin(o: { name: string; phone?: string | null; ago?: number; pref?: string | null; svc?: string; status?: string; chair?: string | null; seatedAgo?: number }) {
  wSeq++;
  const id = `tkt_w${wSeq}`;
  await t.db.prepare(`INSERT INTO tickets (id, shop_id, token, shortcode, display_no, day, name, phone, source, service_id, barber_pref, status,
      joined_at, seated_at, chair_barber_id, added_by) VALUES (?, ?, ?, ?, ?, '2026-12-05', ?, ?, ?, ?, ?, ?, ?, ?, ?, 'guest')`)
    .bind(id, SHOP, 'tok' + wSeq + 'xxxxxxxxxxxxxxxxxxxxxx', 'sc' + wSeq + 'abcdefg', 100 + wSeq, o.name, o.phone ?? null, o.phone ? 'remote' : 'walkin',
      o.svc ?? 'svc_cut', o.pref ?? null, o.status ?? 'waiting', new Date(SAT_1420 - (o.ago ?? 5) * MIN).toISOString(),
      o.seatedAgo != null ? new Date(SAT_1420 - o.seatedAgo * MIN).toISOString() : null, o.chair ?? null).run();
  return id;
}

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
  await t.db.prepare("DELETE FROM shops WHERE id = 'shop_eastside'").run();
  await t.db.prepare("DELETE FROM tickets WHERE shop_id = 'shop_eastside'").run();
  await seed(t.db, SAT_1420, false); // bookings: Theo 15:00 Dan, Ellis 15:15 Kofi, Kwame 15:45 Reece, Nia 16:30 (no mobile)
  await t.db.batch([
    t.db.prepare('UPDATE shops SET is_concept = 0 WHERE id = ?').bind(SHOP), // a live shop unless a test says otherwise
    t.db.prepare('DELETE FROM rate_limits'),
    t.db.prepare('DELETE FROM text_log'),
    t.db.prepare('DELETE FROM pair_codes')
  ]);
  fakeOutbox.length = 0;
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('booking reminder (§7.8, §8)', () => {
  test('sent once, in the last hour before the booking, from the shop name, with the exact words', async () => {
    const out = await run();
    expect(out.map((o) => [o.kind, o.status]).sort()).toEqual([['reminder', 'sent'], ['reminder', 'sent']]); // Theo 15:00, Ellis 15:15
    const theo = await row('Theo');
    const [m] = sentTo('+447700900101');
    expect(m.from).toBe('Northgate');
    expect(m.body).toBe(`Theo, see you at Northgate at 3:00pm with Dan. Running late or can't make it? chairline.test/t/${theo.shortcode}`);
    expect(m.body.length).toBeLessThanOrEqual(160);
    expect(isGsm(m.body)).toBe(true);
    expect(theo.near_sent_at).not.toBeNull();
    expect(theo.status).toBe('booked'); // a reminder doesn't change the booking
    expect((await logs(theo.id))).toMatchObject([{ kind: 'reminder', status: 'sent', shop_id: SHOP }]);
    // The booking page shows the same words.
    const page = await call('GET', `/api/b/${theo.token}`);
    expect(page.json.booking.reminder.text).toBe(m.body.replace(/\s+\S+$/, ''));

    // One text per ticket: later checks send nothing more.
    expect(await run(SAT_1420 + 5 * MIN)).toEqual([]);
    expect(await run(SAT_1420 + 20 * MIN)).toEqual([]); // (Kwame at 3:45 is still over an hour away)
    expect(sentTo('+447700900101')).toHaveLength(1);
  });

  test('not before the last hour; a booking without a mobile never gets one', async () => {
    await run();
    expect(sentTo('+447700900103')).toHaveLength(0); // Kwame 15:45 is 85 min away
    expect(await run(at(14, 44))).toEqual([]); // 61 min before
    const out = await run(at(14, 46)); // 59 min before
    expect(out).toEqual([expect.objectContaining({ kind: 'reminder', status: 'sent' })]);
    expect(sentTo('+447700900103')).toHaveLength(1);
    await run(at(16, 0));
    expect((await row('Nia')).near_sent_at).toBeNull();
    expect(fakeOutbox).toHaveLength(3);
  });

  test('a booking made less than an hour ahead gets its reminder straight away', async () => {
    const r = await call('POST', '/api/s/northgate/bookings', {
      body: { barberId: 'brb_reece', serviceId: 'svc_cut', date: '2026-12-05', startAt: at(15, 0), name: 'Marcus', phone: '07700 900 555' }
    });
    expect(r.status).toBe(200);
    expect(sentTo('+447700900555')).toHaveLength(1);
    expect(sentTo('+447700900555')[0].body).toMatch(/^Marcus, see you at Northgate at 3:00pm with Reece\./);
  });

  test('sent before opening time, and on UK time across the clock change (BST)', async () => {
    // Monday 29 March 2027 (BST, UTC+1). Booking at 9:00am UK = 08:00 UTC; Northgate opens at 9.
    await t.db.prepare(`INSERT INTO tickets (id, shop_id, token, shortcode, display_no, day, name, phone, source, service_id, barber_pref, status,
        joined_at, booked_at, booked_end, added_by) VALUES ('tkt_bst', ?, 'tok-bst-xxxxxxxxxxxxxxxxxxxx', 'scbstabcdef', 1, '2027-03-29', 'Ola',
        '+447700900600', 'remote', 'svc_cut', 'brb_dan', 'booked', '2027-03-01T10:00:00.000Z', '2027-03-29T08:00:00.000Z', '2027-03-29T08:25:00.000Z', 'guest')`)
      .bind(SHOP).run();
    await runCron(env, Date.UTC(2027, 2, 29, 6, 55)); // 7:55am UK, 65 min before
    expect(sentTo('+447700900600')).toHaveLength(0);
    const rep = await runCron(env, Date.UTC(2027, 2, 29, 7, 5)); // 8:05am UK, before opening
    expect(rep.texts).toEqual([{ ticketId: 'tkt_bst', kind: 'reminder', status: 'sent' }]);
    expect(sentTo('+447700900600')[0].body).toMatch(/^Ola, see you at Northgate at 9:00am with Dan\./);
  });
});

describe('walk-in near text (§7.5)', () => {
  async function busyShop() {
    // No bookings; all three chairs busy, finishing around 2:40–2:45.
    await t.db.prepare("DELETE FROM tickets WHERE shop_id = ? AND booked_at IS NOT NULL").bind(SHOP).run();
    await walkin({ name: 'S1', status: 'seated', chair: 'brb_dan', svc: 'svc_fade', seatedAgo: 5, ago: 30 });
    await walkin({ name: 'S2', status: 'seated', chair: 'brb_kofi', svc: 'svc_cut', seatedAgo: 5, ago: 29 });
    await walkin({ name: 'S3', status: 'seated', chair: 'brb_reece', svc: 'svc_fade', seatedAgo: 5, ago: 28 });
  }

  test('2nd in line or closer gets it once; 3rd waits until their wait is 15 min; in-shop guests never', async () => {
    await busyShop();
    await walkin({ name: 'Ava', phone: '+447700900201', ago: 20 });
    await walkin({ name: 'Ben', phone: '+447700900202', ago: 15 });
    await walkin({ name: 'Cal', phone: '+447700900203', ago: 10 });
    await walkin({ name: 'Dex', phone: null, ago: 8 }); // in the shop: no mobile
    const out = await run();
    expect(out.map((o) => o.status)).toEqual(['sent', 'sent']);
    const ava = await row('Ava');
    expect(ava.status).toBe('near');
    expect(sentTo('+447700900201')[0].body)
      .toBe(`Ava, you're nearly up at Northgate. Head back now - we'll hold your place for 10 min. chairline.test/t/${ava.shortcode}`);
    expect((await row('Ben')).status).toBe('near');
    expect((await row('Cal')).status).toBe('waiting');
    // The ticket page shows the text that was sent.
    const page = await call('GET', `/api/t/${ava.token}`);
    expect(page.json.ticket.near.text).toBe(sentTo('+447700900201')[0].body.replace(/\s+\S+$/, ''));

    // No tap on the board: Cal's wait drops under 15 minutes as the cuts go on, and the cron sends his text.
    expect((await runCron(env, at(14, 23))).texts).toEqual([]);
    const later = await runCron(env, at(14, 35));
    expect(later.texts).toEqual([expect.objectContaining({ kind: 'near', status: 'sent' })]);
    expect((await row('Cal')).status).toBe('near');
    expect((await row('Dex')).near_sent_at).toBeNull();
    await runCron(env, at(14, 50));
    expect(fakeOutbox.map((m) => m.to).sort()).toEqual(['+447700900201', '+447700900202', '+447700900203']);
  });

  test('not while the shop is closed', async () => {
    await walkin({ name: 'Late', phone: '+447700900210' });
    expect(await run(at(18, 30))).toEqual([]); // Saturday closes at 6pm
    expect(sentTo('+447700900210')).toHaveLength(0);
  });

  test('joining an empty line texts at once (1st in line), and the board shows TEXTED', async () => {
    await t.db.prepare("DELETE FROM tickets WHERE shop_id = ? AND booked_at IS NOT NULL").bind(SHOP).run();
    const r = await call('POST', '/api/s/northgate/tickets', { body: { name: 'Isla', phone: '07700900220', serviceId: 'svc_cut', barberPref: null } });
    expect(r.status).toBe(200);
    expect(sentTo('+447700900220')).toHaveLength(1);
    const login = await call('POST', '/api/s/northgate/board/login', { body: { pin: TEST_PIN } });
    const board = await call('GET', '/api/s/northgate/board', { cookie: cookieOf(login) });
    expect(board.json.line.find((x: any) => x.name === 'Isla')).toMatchObject({ texted: true, noText: false });
  });

  test('two checks at the same moment send one text', async () => {
    await Promise.all([run(), run(), run()]);
    expect(sentTo('+447700900101')).toHaveLength(1);
    expect(await logs((await row('Theo')).id)).toHaveLength(1);
    expect(await textsUsedThisMonth(t.db, SHOP, SAT_1420, 'Europe/London')).toBe(2);
  });
});

describe('allowance and top-ups (§8)', () => {
  test('the cap stops sends; the board shows NO TEXT – ALLOWANCE USED; a top-up from TCF sends it', async () => {
    await t.db.prepare('UPDATE shops SET text_allowance = 1 WHERE id = ?').bind(SHOP).run();
    const out = await run();
    expect(out.map((o) => o.status).sort()).toEqual(['blocked', 'sent']);
    const blockedId = out.find((o) => o.status === 'blocked')!.ticketId;
    expect(fakeOutbox).toHaveLength(1);
    await run(SAT_1420 + MIN); // checking again doesn't log it twice
    expect((await logs(blockedId)).map((l) => l.status)).toEqual(['blocked']);

    const login = await call('POST', '/api/s/northgate/board/login', { body: { pin: TEST_PIN } });
    const board = await call('GET', '/api/s/northgate/board', { cookie: cookieOf(login) });
    const card = board.json.bookings.find((b: any) => b.id === blockedId);
    expect(card).toMatchObject({ reminded: false, noText: true });
    // The guest's booking page still works.
    const blocked = await t.db.prepare('SELECT token FROM tickets WHERE id = ?').bind(blockedId).first<{ token: string }>();
    expect((await call('GET', `/api/b/${blocked!.token}`)).status).toBe(200);
    // Owner settings show the allowance used (the page shows the top-up prompt).
    expect(await textsUsedThisMonth(t.db, SHOP, SAT_1420, 'Europe/London')).toBe(1);

    const tcf = await call('POST', '/api/tcf/login', { body: TCF });
    const top = await call('POST', `/api/tcf/shops/${SHOP}/topup`, { body: { texts: 200 }, cookie: cookieOf(tcf), now: SAT_1420 + 2 * MIN });
    expect(top.status).toBe(200);
    expect(fakeOutbox).toHaveLength(2);
    expect((await logs(blockedId)).map((l) => l.status)).toEqual(['blocked', 'sent']);
    expect((await shop()).text_topup).toBe(199);
    const after = await call('GET', '/api/s/northgate/board', { cookie: cookieOf(login), now: SAT_1420 + 3 * MIN });
    expect(after.json.bookings.find((b: any) => b.id === blockedId)).toMatchObject({ reminded: true, noText: false });
  });

  test('top-up texts are used only once the month\'s allowance has run out', async () => {
    await t.db.prepare('UPDATE shops SET text_allowance = 1, text_topup = 1 WHERE id = ?').bind(SHOP).run();
    await walkin({ name: 'Ava', phone: '+447700900201' }); // 1st in line: due as well
    const out = await run();
    expect(out.map((o) => o.status).sort()).toEqual(['blocked', 'sent', 'sent']);
    expect((await shop()).text_topup).toBe(0);
    expect(fakeOutbox).toHaveLength(2);
  });

  test('a failed send is logged, not counted, not retried, and gives its top-up text back', async () => {
    await t.db.prepare('UPDATE shops SET text_allowance = 0, text_topup = 2 WHERE id = ?').bind(SHOP).run();
    const broken = { ...env, SMS_PROVIDER: 'twilio' } as Env; // no Twilio keys: every send fails
    const out = await run(SAT_1420, broken);
    expect(out.map((o) => o.status)).toEqual(['failed', 'failed']);
    expect((await shop()).text_topup).toBe(2);
    expect(await textsUsedThisMonth(t.db, SHOP, SAT_1420, 'Europe/London')).toBe(0);
    expect((await logs()).map((l) => l.status)).toEqual(['failed', 'failed']);
    expect(await run(SAT_1420 + MIN, broken)).toEqual([]); // one text per ticket: never tried again
  });

  test('the month starts on the 1st, UK time', async () => {
    await t.db.batch([
      t.db.prepare(`INSERT INTO text_log (id, shop_id, ticket_id, kind, status, created_at) VALUES ('t1', ?, 'x', 'near', 'sent', '2027-05-31T22:30:00.000Z')`).bind(SHOP),
      t.db.prepare(`INSERT INTO text_log (id, shop_id, ticket_id, kind, status, created_at) VALUES ('t2', ?, 'x', 'near', 'sent', '2027-05-31T23:30:00.000Z')`).bind(SHOP),
      t.db.prepare(`INSERT INTO text_log (id, shop_id, ticket_id, kind, status, created_at) VALUES ('t3', ?, 'x', 'near', 'skipped', '2027-06-02T10:00:00.000Z')`).bind(SHOP)
    ]);
    // 23:30 UTC on 31 May is 00:30 on 1 June in the UK (BST): that text counts for June. Skipped ones never count.
    expect(await textsUsedThisMonth(t.db, SHOP, Date.UTC(2027, 5, 15), 'Europe/London')).toBe(1);
    expect(await textsUsedThisMonth(t.db, SHOP, Date.UTC(2027, 4, 31, 12), 'Europe/London')).toBe(2);
  });
});

describe('concept shops (§11)', () => {
  test('only numbers on the test list get a real text; the rest see it on their page and use no allowance', async () => {
    await t.db.prepare('UPDATE shops SET is_concept = 1 WHERE id = ?').bind(SHOP).run();
    const demo = { ...env, TEST_PHONE_ALLOWLIST: '07700 900101, not-a-number' } as Env;
    const out = await run(SAT_1420, demo);
    const theo = await row('Theo');
    const ellis = await row('Ellis');
    expect(out).toEqual(expect.arrayContaining([
      { ticketId: theo.id, kind: 'reminder', status: 'sent' }, { ticketId: ellis.id, kind: 'reminder', status: 'skipped' }
    ]));
    expect(fakeOutbox.map((m) => m.to)).toEqual(['+447700900101']);
    expect(ellis.near_sent_at).not.toBeNull(); // the booking page shows the reminder as if sent
    expect(await textsUsedThisMonth(t.db, SHOP, SAT_1420, 'Europe/London')).toBe(1);
    expect(await run(SAT_1420 + MIN, demo)).toEqual([]);
  });
});

describe('Twilio adapter (§8, §15)', () => {
  test('sends from the shop name; if Twilio refuses the name, sends once from TCF\'s Messaging Service', async () => {
    const calls: { url: string; auth: string | null; body: URLSearchParams }[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      const body = new URLSearchParams(String(init.body));
      calls.push({ url, auth: new Headers(init.headers).get('authorization'), body });
      if (body.get('From') === 'Northgate') {
        return new Response(JSON.stringify({ code: 21212, message: 'Invalid From', status: 400 }), { status: 400 });
      }
      return new Response(JSON.stringify({ sid: 'SM' + calls.length, status: 'queued', price: null }), { status: 201 });
    });
    const tw = { ...env, SMS_PROVIDER: 'twilio', TWILIO_ACCOUNT_SID: 'ACtest', TWILIO_AUTH_TOKEN: 'tok', TWILIO_MESSAGING_SERVICE_SID: 'MGtest' } as Env;
    await t.db.prepare("UPDATE tickets SET phone = NULL WHERE name = 'Ellis'").run(); // just Theo
    const out = await run(SAT_1420, tw);
    expect(out).toEqual([expect.objectContaining({ status: 'sent' })]);
    expect(calls).toHaveLength(2);
    expect(calls[0].url).toBe('https://api.twilio.com/2010-04-01/Accounts/ACtest/Messages.json');
    expect(calls[0].auth).toBe('Basic ' + btoa('ACtest:tok'));
    expect(Object.fromEntries(calls[0].body)).toMatchObject({ To: '+447700900101', From: 'Northgate' });
    expect(calls[0].body.get('MessagingServiceSid')).toBeNull();
    // Every text asks for a delivery report, signed URL with the shop in it (texts that didn't arrive show in TCF admin).
    expect(calls[0].body.get('StatusCallback')).toBe('https://chairline.test/api/sms/twilio/status?shop=shop_northgate');
    expect(calls[1].body.get('StatusCallback')).toBe('https://chairline.test/api/sms/twilio/status?shop=shop_northgate');
    expect(calls[1].body.get('MessagingServiceSid')).toBe('MGtest');
    expect(calls[1].body.get('From')).toBeNull();
    expect(calls[1].body.get('Body')).toBe(calls[0].body.get('Body'));
    const theo = await row('Theo');
    expect(await logs(theo.id)).toMatchObject([{ status: 'sent', provider_id: 'SM2' }]);
    const ev = await t.db.prepare("SELECT data FROM events WHERE shop_id = ? AND type = 'sms_sender_refused'").bind(SHOP).first<{ data: string }>();
    expect(JSON.parse(ev!.data)).toMatchObject({ from: 'Northgate', error: 'twilio_21212' });
    expect(JSON.stringify(ev)).not.toMatch(/447700/); // no phone numbers in the event log
    // TCF admin shows the outcome for the shop (§8: record each shop's sender outcome).
    const tcf = await call('POST', '/api/tcf/login', { body: TCF });
    const list = await call('GET', '/api/tcf/shops', { cookie: cookieOf(tcf) });
    expect(list.json.shops.find((x: any) => x.slug === 'northgate').senderRefused).toBe(true);
  });

  test('a network failure is not retried (it may have been sent)', async () => {
    let n = 0;
    vi.stubGlobal('fetch', async () => { n++; throw new Error('timeout'); });
    const tw = { ...env, SMS_PROVIDER: 'twilio', TWILIO_ACCOUNT_SID: 'ACtest', TWILIO_AUTH_TOKEN: 'tok' } as Env;
    const out = await run(SAT_1420, tw);
    expect(out.map((o) => o.status)).toEqual(['failed', 'failed']);
    expect(n).toBe(2);
    await run(SAT_1420 + MIN, tw);
    expect(n).toBe(2);
  });
});

describe('text bodies: one GSM-7 segment', () => {
  const s = { name: 'Northgate Barbers', short_name: 'Northgate', hold_minutes: 10 } as ShopRow;
  test('accents outside GSM-7 are simplified, other symbols dropped, long names shortened', () => {
    expect(gsmSafe('Zoë Ångström')).toBe('Zoe Ångström');
    expect(gsmSafe('Kai 😀')).toBe('Kai');
    expect(gsmSafe('O’Neil')).toBe("O'Neil");
    const long = nearTextFor({ APP_DOMAIN: 'chairline.tcfcore.com' }, { ...s, short_name: null, name: 'The Extremely Long Named Gentlemens Grooming Emporium And Barbers' },
      { name: 'Wolfeschlegelsteinhausenbergerdorff Maximilian 😀', shortcode: 'AbCdEfGhJk' });
    expect(long.length).toBeLessThanOrEqual(160);
    expect(isGsm(long)).toBe(true);
    expect(long.endsWith(' chairline.tcfcore.com/t/AbCdEfGhJk')).toBe(true);
    const nameless = reminderTextFor({ APP_DOMAIN: 'chairline.tcfcore.com' }, s, { name: '😀😀', shortcode: 'AbCdEfGhJk' }, at(15, 40), 'Dan', 'Europe/London');
    expect(nameless).toBe("Hi, see you at Northgate at 3:40pm with Dan. Running late or can't make it? chairline.tcfcore.com/t/AbCdEfGhJk");
  });

  test('sender ID: the name on texts if it is a valid UK alphanumeric sender, otherwise TCF', () => {
    expect(senderFor({ short_name: 'Northgate' })).toBe('Northgate');
    expect(senderFor({ short_name: 'Kut 2 Klean' })).toBe('Kut 2 Klean');
    expect(senderFor({ short_name: "Joe's" })).toBe('Chairline');
    expect(senderFor({ short_name: '12345' })).toBe('Chairline');
    expect(senderFor({ short_name: null })).toBe('Chairline');
  });
});

describe('cron: end of day (§7.7)', () => {
  test('at closing + 60 min, open tickets and bookings not yet seated expire; the chair is left alone until the next day', async () => {
    await walkin({ name: 'Wes', phone: '+447700900301' });
    await walkin({ name: 'Cut', status: 'seated', chair: 'brb_dan', seatedAgo: 5 });
    await t.db.prepare("UPDATE tickets SET status = 'called', called_at = ? WHERE name = 'Ellis'").bind(new Date(SAT_1420).toISOString()).run();
    // Saturday closes at 6pm.
    expect((await runCron(env, at(18, 59))).expired).toBe(0);
    const r = await runCron(env, at(19, 0));
    expect(r.expired).toBe(5); // Wes, Theo, Ellis (called), Kwame, Nia
    expect((await row('Wes'))).toMatchObject({ status: 'expired' });
    expect((await row('Wes')).closed_at).not.toBeNull();
    expect((await row('Nia')).status).toBe('expired');
    expect((await row('Cut')).status).toBe('seated');
    const ev = await t.db.prepare("SELECT data FROM events WHERE shop_id = ? AND type = 'day_closed'").bind(SHOP).first<{ data: string }>();
    expect(JSON.parse(ev!.data)).toMatchObject({ expired: 5, day: '2026-12-05' });
    // Next morning: a guest still marked in the chair is closed (not counted towards averages).
    const next = await runCron(env, Date.UTC(2026, 11, 6, 0, 15));
    expect(next.autoDone).toBe(1);
    expect((await row('Cut'))).toMatchObject({ status: 'done', finished_at: null });
    // Tomorrow's bookings are untouched.
  });

  test('a later booking is never expired early', async () => {
    await t.db.prepare(`INSERT INTO tickets (id, shop_id, token, shortcode, display_no, day, name, phone, source, service_id, barber_pref, status,
        joined_at, booked_at, booked_end, added_by) VALUES ('tkt_tmr', ?, 'tok-tmr-xxxxxxxxxxxxxxxxxxxx', 'sctmrabcdef', 9, '2026-12-07', 'Tomo',
        '+447700900700', 'remote', 'svc_cut', 'brb_dan', 'booked', ?, '2026-12-07T10:00:00.000Z', '2026-12-07T10:25:00.000Z', 'guest')`)
      .bind(SHOP, new Date(SAT_1420).toISOString()).run();
    await runCron(env, Date.UTC(2026, 11, 6, 12, 0));
    expect((await row('Tomo')).status).toBe('booked');
  });
});

describe('cron: privacy (§9)', () => {
  test('phone numbers are deleted 30 days after the ticket closes (fake clock), names cut to the first name', async () => {
    const closed = SAT_1420;
    await walkin({ name: 'Jordan Price', phone: '+447700900401', status: 'done' });
    await walkin({ name: 'Open Guest', phone: '+447700900402', status: 'waiting' });
    await t.db.batch([
      t.db.prepare("UPDATE tickets SET closed_at = ? WHERE name = 'Jordan Price'").bind(new Date(closed).toISOString()),
      t.db.prepare("UPDATE tickets SET status = 'cancelled', closed_at = ? WHERE name = 'Theo'").bind(new Date(closed).toISOString()),
      t.db.prepare("UPDATE tickets SET status = 'no_show', closed_at = ? WHERE name = 'Ellis'").bind(new Date(closed).toISOString()),
      t.db.prepare(`INSERT INTO text_log (id, shop_id, ticket_id, kind, provider_id, status, created_at) VALUES ('txt_old', ?, 'x', 'near', 'SMold', 'sent', ?)`)
        .bind(SHOP, new Date(closed).toISOString())
    ]);
    const before = await runCron(env, closed + 29 * DAY);
    expect(before.phonesCleared).toBe(0);
    expect((await row('Jordan Price')).phone).toBe('+447700900401');

    const r = await runCron(env, closed + 30 * DAY + MIN);
    expect(r.phonesCleared).toBe(3);
    expect(await row('Jordan Price')).toBeNull();
    const jordan = await t.db.prepare("SELECT * FROM tickets WHERE name = 'Jordan'").first<any>();
    expect(jordan).toMatchObject({ phone: null, status: 'done', service_id: 'svc_cut' });
    expect((await row('Theo')).phone).toBeNull();
    expect((await row('Ellis')).phone).toBeNull();
    expect((await t.db.prepare("SELECT provider_id FROM text_log WHERE id = 'txt_old'").first<any>()).provider_id).toBeNull();
    // A ticket that never closed (it expires at end of day first, then 30 days from then).
    expect((await row('Open Guest')).status).toBe('expired');
    expect((await row('Open Guest')).phone).toBe('+447700900402');
    // Nothing in the database still holds those numbers.
    const anywhere = await t.db.prepare(`SELECT COUNT(*) AS n FROM tickets WHERE phone IN ('+447700900401', '+447700900101', '+447700900102')`).first<{ n: number }>();
    expect(anywhere!.n).toBe(0);
  });

  test('rate-limit counters holding phone numbers are deleted after two days', async () => {
    await t.db.prepare(`INSERT INTO rate_limits (key, count, window_start) VALUES ('join:phone:shop_northgate:+447700900401', 1, ?)`)
      .bind(new Date(SAT_1420).toISOString()).run();
    await runCron(env, SAT_1420 + DAY);
    expect(await t.db.prepare('SELECT COUNT(*) AS n FROM rate_limits').first<{ n: number }>()).toEqual({ n: 1 });
    await runCron(env, SAT_1420 + 2 * DAY + MIN);
    expect(await t.db.prepare('SELECT COUNT(*) AS n FROM rate_limits').first<{ n: number }>()).toEqual({ n: 0 });
  });
});

describe('cron: clean-up', () => {
  test('old pairing codes and never-collected screens are deleted after a day; paired screens stay', async () => {
    const iso = (ms: number) => new Date(ms).toISOString();
    await t.db.batch([
      t.db.prepare("INSERT INTO pair_codes (code, nonce_hash, created_at, expires_at) VALUES ('AAAAAA', 'h', ?, ?)").bind(iso(SAT_1420 - 2 * DAY), iso(SAT_1420 - 2 * DAY + 10 * MIN)),
      t.db.prepare("INSERT INTO pair_codes (code, nonce_hash, created_at, expires_at) VALUES ('BBBBBB', 'h', ?, ?)").bind(iso(SAT_1420), iso(SAT_1420 + 10 * MIN)),
      t.db.prepare("INSERT INTO screens (id, shop_id, name, token_hash, paired_at) VALUES ('scr_p', ?, 'Old', 'pending:abc', ?)").bind(SHOP, iso(SAT_1420 - 2 * DAY)),
      t.db.prepare("INSERT INTO screens (id, shop_id, name, token_hash, paired_at) VALUES ('scr_ok', ?, 'Front', 'realhash', ?)").bind(SHOP, iso(SAT_1420 - 30 * DAY))
    ]);
    const r = await runCron(env, SAT_1420);
    expect(r).toMatchObject({ pairCodesDeleted: 1, screensDeleted: 1 });
    expect((await t.db.prepare('SELECT code FROM pair_codes').all()).results).toEqual([{ code: 'BBBBBB' }]);
    expect((await t.db.prepare('SELECT id FROM screens WHERE shop_id = ?').bind(SHOP).all()).results).toEqual([{ id: 'scr_ok' }]);
  });
});

describe('two shops', () => {
  test('each shop texts only its own guests, from its own name, against its own allowance', async () => {
    await t.db.batch([
      t.db.prepare(`INSERT INTO shops (id, slug, name, short_name, display_key, created_at, is_concept, text_allowance) VALUES ('shop_eastside', 'eastside', 'Eastside Cuts', 'Eastside',
          'display-key-eastside-00000000000', ?, 0, 0)`).bind(new Date(SAT_1420).toISOString()),
      t.db.prepare(`INSERT INTO tickets (id, shop_id, token, shortcode, display_no, day, name, phone, source, service_id, barber_pref, status,
          joined_at, booked_at, booked_end, added_by) VALUES ('tkt_east', 'shop_eastside', 'tok-east-xxxxxxxxxxxxxxxxxxx', 'sceastabcde', 1, '2026-12-05', 'Remi',
          '+447700900800', 'remote', 'svc_east', 'brb_east', 'booked', ?, ?, ?, 'guest')`)
        .bind(new Date(SAT_1420).toISOString(), new Date(at(15, 0)).toISOString(), new Date(at(15, 30)).toISOString())
    ]);
    // Northgate's check never touches Eastside's guest.
    await run();
    expect(sentTo('+447700900800')).toHaveLength(0);
    // Eastside has no allowance: its guest is blocked while Northgate's still go.
    let rep = await runCron(env, SAT_1420 + MIN);
    expect(rep.texts).toEqual([{ ticketId: 'tkt_east', kind: 'reminder', status: 'blocked' }]);
    await t.db.prepare("UPDATE shops SET text_allowance = 5 WHERE id = 'shop_eastside'").run();
    rep = await runCron(env, SAT_1420 + 2 * MIN);
    expect(rep.texts).toEqual([{ ticketId: 'tkt_east', kind: 'reminder', status: 'sent' }]);
    expect(sentTo('+447700900800')[0].from).toBe('Eastside');
    expect(await textsUsedThisMonth(t.db, 'shop_eastside', SAT_1420, 'Europe/London')).toBe(1);
    expect(await textsUsedThisMonth(t.db, SHOP, SAT_1420, 'Europe/London')).toBe(2);
  });
});
