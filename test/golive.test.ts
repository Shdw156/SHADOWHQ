// Going live without a terminal: the /tcf setup kit (secrets made in the browser) and the go-live checklist.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { makeDb, seed, SAT_1420 } from './helpers.ts';
import type { TestDb } from './helpers.ts';
import { createApp } from '../src/app.ts';
import type { Env } from '../src/env.ts';
import { hashPassword, verifyPassword } from '../src/lib/crypto.ts';
import { checklist, makeLogin, newKit } from '../src/client/_setup.ts';
import type { Setup } from '../src/client/_setup.ts';
import { operatorOf } from '../src/api/util.ts';

const TCF = { email: 'shadow@tcf.test', password: 'tcf-admin-password-1' };
const SECRETS = {
  SESSION_SECRET: 'golive-session-secret-golive-session-secret',
  TWILIO_ACCOUNT_SID: 'AC' + '0123456789abcdef'.repeat(2),
  TWILIO_AUTH_TOKEN: 'fedcba9876543210'.repeat(2),
  TWILIO_MESSAGING_SERVICE_SID: 'MG' + 'a1b2c3d4e5f60718'.repeat(2),
  CF_ACCOUNT_ID: 'cf-account-id-for-tests',
  CF_ANALYTICS_TOKEN: 'cf-analytics-token-for-tests'
};
let t: TestDb;
let base: Env;
const app = createApp();
let ipSeq = 0;

async function call(method: string, path: string, e: Env, o: { body?: unknown; cookie?: string } = {}) {
  const res = await app.request(path, {
    method,
    headers: {
      'x-test-now': String(SAT_1420), 'cf-connecting-ip': `10.7.0.${ipSeq}`,
      ...(o.body !== undefined ? { 'content-type': 'application/json' } : {}), ...(o.cookie ? { cookie: o.cookie } : {})
    },
    body: o.body !== undefined ? JSON.stringify(o.body) : undefined
  }, e);
  const text = await res.text();
  let json: any = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, json, text, headers: res.headers };
}
const signIn = async (e: Env, who = TCF) => (await call('POST', '/api/tcf/login', e, { body: who })).headers.get('set-cookie')?.split(';')[0] ?? '';

beforeAll(async () => {
  t = await makeDb();
  base = {
    DB: t.db, APP_DOMAIN: 'chairline.test', TEST_CLOCK: '1', SMS_PROVIDER: 'twilio', ...SECRETS,
    TEST_PHONE_ALLOWLIST: '+447700900111, 07700900222, not-a-phone',
    TCF_CONTACT_URL: 'mailto:hello@chairline.test',
    OPERATOR_NAME: 'Jane Test', OPERATOR_TRADING_AS: 'shdw.studios', OPERATOR_ADDRESS: '1 Test Street, London', OPERATOR_EMAIL: 'hello@chairline.test',
    TCF_ADMIN_EMAIL: TCF.email, TCF_ADMIN_PASSWORD_HASH: await hashPassword(TCF.password, 1000)
  } as Env;
});
afterAll(async () => { await t.mf.dispose(); });
beforeEach(async () => {
  ipSeq++;
  await seed(t.db, SAT_1420);
  await t.db.prepare('DELETE FROM rate_limits').run();
});

describe('Before the TCF login exists, /tcf shows the setup kit', () => {
  test('every TCF admin call says "not set up" (not "sign in"), so the page knows to show the kit', async () => {
    const e = { ...base, TCF_ADMIN_EMAIL: undefined, TCF_ADMIN_PASSWORD_HASH: undefined } as Env;
    for (const [m, p] of [['GET', '/api/tcf/shops'], ['GET', '/api/tcf/setup'], ['GET', '/api/tcf/usage'], ['POST', '/api/tcf/shops']] as const) {
      const r = await call(m, p, e, m === 'POST' ? { body: {} } : {});
      expect(r.status, p).toBe(403);
      expect(r.json.error, p).toBe('not_set_up');
    }
    const login = await call('POST', '/api/tcf/login', e, { body: TCF });
    expect(login.status).toBe(403);
    expect(login.json.error).toBe('not_set_up');
    // Half set up is still not set up.
    expect((await call('GET', '/api/tcf/shops', { ...base, TCF_ADMIN_PASSWORD_HASH: undefined } as Env)).json.error).toBe('not_set_up');
  });

  test('without the sign-in key, every call fails closed with "not_configured" (the kit then makes that key too)', async () => {
    const r = await call('GET', '/api/tcf/shops', { ...base, SESSION_SECRET: '' } as Env);
    expect(r.status).toBe(503);
    expect(r.json.error).toBe('not_configured');
  });

  test('the values the kit makes in the browser are exactly what the server accepts', async () => {
    const kit = newKit('first', true);
    expect(kit.session).toMatch(/^[0-9a-f]{64}$/);
    expect(newKit('first', true).session).not.toBe(kit.session);
    expect(await makeLogin(kit, '  Shadow@TCF.test ', 'four random words here', 'four random words here')).toBe('');
    expect(kit.email).toBe('shadow@tcf.test');
    expect(kit.hash).toMatch(/^pbkdf2\$210000\$[\w-]{22}\$[\w-]{43}$/);
    expect(kit.hash).not.toContain('four random');
    expect(await verifyPassword('four random words here', kit.hash)).toBe(true);
    // Paste them into Cloudflare (here: the env) and sign in.
    const e = { ...base, SESSION_SECRET: kit.session!, TCF_ADMIN_EMAIL: kit.email, TCF_ADMIN_PASSWORD_HASH: kit.hash } as Env;
    const ok = await call('POST', '/api/tcf/login', e, { body: { email: 'shadow@tcf.test', password: 'four random words here' } });
    expect(ok.status).toBe(200);
    const cookie = ok.headers.get('set-cookie')!.split(';')[0];
    expect((await call('GET', '/api/tcf/shops', e, { cookie })).status).toBe(200);
    expect((await call('POST', '/api/tcf/login', e, { body: { email: 'shadow@tcf.test', password: 'four random words HERE' } })).status).toBe(401);
  });

  test('the kit refuses a short password, a mismatch or a missing email before making anything', async () => {
    const kit = newKit('first', false);
    expect(kit.session).toBeNull();
    expect(await makeLogin(kit, 'shadow@tcf.test', 'short', 'short')).toMatch(/at least 12/);
    expect(await makeLogin(kit, 'shadow@tcf.test', 'long enough password', 'long enough passwerd')).toMatch(/don't match/);
    expect(await makeLogin(kit, 'shadow', 'long enough password', 'long enough password')).toMatch(/email/);
    expect(kit.hash).toBe('');
    // Changing the password needs no email: only the new code.
    const change = newKit('password', false);
    expect(await makeLogin(change, '', 'a brand new password', 'a brand new password')).toBe('');
    expect(await verifyPassword('a brand new password', change.hash)).toBe(true);
  });

  test('after the password code is replaced in Cloudflare, the old session ends and the new password works', async () => {
    const cookie = await signIn(base);
    expect((await call('GET', '/api/tcf/shops', base, { cookie })).status).toBe(200);
    const change = newKit('password', false);
    await makeLogin(change, '', 'a brand new password', 'a brand new password');
    const e = { ...base, TCF_ADMIN_PASSWORD_HASH: change.hash } as Env;
    expect((await call('GET', '/api/tcf/shops', e, { cookie })).status).toBe(401);
    expect((await call('POST', '/api/tcf/login', e, { body: TCF })).status).toBe(401);
    expect((await call('POST', '/api/tcf/login', e, { body: { email: TCF.email, password: 'a brand new password' } })).status).toBe(200);
  });
});

describe('The go-live checklist in TCF admin', () => {
  test('needs the TCF sign-in', async () => {
    expect((await call('GET', '/api/tcf/setup', base)).status).toBe(401);
  });

  test('says what is connected, and never sends a secret\'s value', async () => {
    const r = await call('GET', '/api/tcf/setup', base, { cookie: await signIn(base) });
    expect(r.status).toBe(200);
    expect(r.json).toEqual({
      appDomain: 'chairline.test', appDomainLive: true, sessionSecret: true, tcfLogin: true, smsProvider: 'twilio',
      twilioSid: 'ok', twilioToken: 'ok', messagingService: 'ok', testPhones: 2, testPhonesIgnored: 1,
      contactUrl: 'mailto:hello@chairline.test', analytics: true, shops: 1, conceptShops: 1,
      operator: { name: true, address: true, email: 'ok', tradingAs: 'shdw.studios' }
    });
    for (const v of [...Object.values(SECRETS), base.TCF_ADMIN_PASSWORD_HASH!, TCF.email, '447700900111', '7700900222', 'Jane Test', '1 Test Street']) {
      expect(r.text, v).not.toContain(v);
    }
  });

  test('a fresh deploy: practice texts, localhost, nothing from Twilio; badly pasted values say "check"', async () => {
    const fresh = { ...base, APP_DOMAIN: 'localhost:8787', SMS_PROVIDER: 'fake', TWILIO_ACCOUNT_SID: undefined, TWILIO_AUTH_TOKEN: ' ' + SECRETS.TWILIO_AUTH_TOKEN + ' ',
      TWILIO_MESSAGING_SERVICE_SID: 'AC-not-a-messaging-service', TEST_PHONE_ALLOWLIST: undefined, TCF_CONTACT_URL: undefined, CF_ANALYTICS_TOKEN: undefined,
      OPERATOR_NAME: undefined, OPERATOR_ADDRESS: ' ', OPERATOR_EMAIL: 'not an email' } as Env;
    const r = await call('GET', '/api/tcf/setup', fresh, { cookie: await signIn(fresh) });
    expect(r.json).toMatchObject({
      appDomainLive: false, smsProvider: 'fake', twilioSid: 'missing', twilioToken: 'ok', messagingService: 'check',
      testPhones: 0, testPhonesIgnored: 0, contactUrl: null, analytics: false,
      operator: { name: false, address: false, email: 'check', tradingAs: 'shdw.studios' }
    });
    const pasted = await call('GET', '/api/tcf/setup', { ...fresh, TWILIO_ACCOUNT_SID: 'AC123', TWILIO_AUTH_TOKEN: 'my token' } as Env, { cookie: await signIn(fresh) });
    expect(pasted.json).toMatchObject({ twilioSid: 'check', twilioToken: 'check' });
  });
});

describe('The checklist\'s to-do count (what the page shows)', () => {
  const ready: Setup = {
    appDomain: 'chairline.example', appDomainLive: true, sessionSecret: true, tcfLogin: true, smsProvider: 'twilio',
    twilioSid: 'ok', twilioToken: 'ok', messagingService: 'missing', testPhones: 0, testPhonesIgnored: 0,
    contactUrl: null, analytics: false, shops: 1, conceptShops: 0,
    operator: { name: true, address: true, email: 'ok', tradingAs: 'shdw.studios' }
  };
  const states = (s: Setup) => Object.fromEntries(checklist(s).items.map((i) => [i.label, i.state]));

  test('ready once the address, Twilio and real texts are done; the optional items don\'t count', () => {
    expect(checklist(ready)).toMatchObject({ left: 0, ready: true });
    expect(states(ready)).toMatchObject({ 'Backup sender': 'optional', 'Test phones': 'optional', 'Contact link': 'optional', 'Request counts': 'optional' });
  });

  test('a fresh deploy has five things to do: the address, two Twilio secrets, switching texts on, and who provides Chairline', () => {
    const fresh = { ...ready, appDomainLive: false, smsProvider: 'fake', twilioSid: 'missing', twilioToken: 'missing',
      operator: { name: false, address: false, email: 'missing', tradingAs: 'shdw.studios' } } as Setup;
    expect(checklist(fresh).left).toBe(5);
    const items = checklist(fresh).items.filter((i) => i.state === 'todo');
    expect(items.map((i) => [i.label, i.who])).toEqual([
      ['Web address', 'Claude'], ['Twilio account', 'You, in Cloudflare'], ['Twilio auth token', 'You, in Cloudflare'], ['Real texts', 'Claude'],
      ['Who provides Chairline', 'You, in Cloudflare']
    ]);
    expect(items[4].name).toBe('OPERATOR_NAME, OPERATOR_ADDRESS, OPERATOR_EMAIL');
  });

  test('who provides Chairline: done with name, address and email; a bad email needs checking', () => {
    expect(states(ready)['Who provides Chairline']).toBe('done');
    expect(states({ ...ready, operator: { ...ready.operator, address: false } })['Who provides Chairline']).toBe('todo');
    expect(states({ ...ready, operator: { ...ready.operator, email: 'check' } })['Who provides Chairline']).toBe('check');
  });

  test('texts switched on without Twilio, a concept shop with no test phones, or a bad number all need attention', () => {
    expect(states({ ...ready, twilioToken: 'missing' })['Real texts']).toBe('check');
    expect(checklist({ ...ready, conceptShops: 1 }).left).toBe(1);
    expect(states({ ...ready, conceptShops: 1, testPhones: 1 })['Test phones']).toBe('done');
    expect(states({ ...ready, testPhones: 1, testPhonesIgnored: 1 })['Test phones']).toBe('check');
    expect(states({ ...ready, messagingService: 'check' })['Backup sender']).toBe('check');
  });
});

describe('Who provides Chairline (each salon\'s privacy page)', () => {
  test('the public shop info carries the name, business name, address and email', async () => {
    const r = await call('GET', '/api/s/northgate/public', base);
    expect((r.json as { operator: unknown }).operator).toEqual({
      name: 'Jane Test', tradingAs: 'shdw.studios', address: '1 Test Street, London', email: 'hello@chairline.test'
    });
  });

  test('nothing is shown until both the name and the address are set; a bad email is left out', () => {
    expect(operatorOf({ OPERATOR_NAME: 'Jane Test', OPERATOR_ADDRESS: '  ' })).toBeNull();
    expect(operatorOf({ OPERATOR_ADDRESS: '1 Test Street' })).toBeNull();
    expect(operatorOf({ OPERATOR_NAME: ' Example  Ltd (company 12345678) ', OPERATOR_TRADING_AS: ' ', OPERATOR_ADDRESS: '1 Test\nStreet', OPERATOR_EMAIL: 'nope' }))
      .toEqual({ name: 'Example Ltd (company 12345678)', tradingAs: null, address: '1 Test Street', email: null });
  });
});
