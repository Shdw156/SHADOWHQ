// Going live without a terminal (/tcf). Two parts:
//  1. The setup kit: before TCF admin's login exists, /tcf makes the secrets Cloudflare needs, here in the browser.
//     The password is hashed on this computer with the same PBKDF2 the server checks; nothing typed is sent anywhere.
//  2. The checklist: once signed in, what's connected and what's still missing. The server only sends yes/no facts.
import { esc } from './_common.ts';
import { hashPassword } from '../lib/crypto.ts';

export const CF_WORKERS_URL = 'https://dash.cloudflare.com/?to=/:account/workers-and-pages';

// ── 1. The setup kit ─────────────────────────────────────────────────────────

export interface Kit {
  /** 'first': nothing can sign in yet. 'password': signed in, changing the TCF password. */
  mode: 'first' | 'password';
  /** A fresh SESSION_SECRET, only when the server says it's missing. */
  session: string | null;
  email: string;
  hash: string;
  err: string;
  busy: boolean;
}

export function newKit(mode: Kit['mode'], needsSession: boolean): Kit {
  return { mode, session: needsSession ? randomHex(32) : null, email: '', hash: '', err: '', busy: false };
}

function randomHex(bytes: number): string {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('');
}

export const MIN_PASSWORD = 12;

/** Checks the form and makes the hash. Returns an error message, or '' when the kit now holds the values. */
export async function makeLogin(kit: Kit, email: string, password: string, confirm: string): Promise<string> {
  const e = email.trim().toLowerCase();
  if (kit.mode === 'first' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) return 'Enter the email you want to sign in with.';
  if (password.length < MIN_PASSWORD) return `Use a password of at least ${MIN_PASSWORD} characters. Three or four random words work well.`;
  if (password.length > 200) return 'Use a password of 200 characters or fewer.';
  if (password !== confirm) return "The two passwords don't match.";
  kit.email = e;
  kit.hash = await hashPassword(password);
  return '';
}

/** The value behind a Copy button. */
export function kitValue(kit: Kit, key: string): string {
  return key === 'session' ? kit.session ?? '' : key === 'email' ? kit.email : key === 'hash' ? kit.hash : '';
}

const val = (name: string, value: string, key: string) => `<div class="kit-val">
  <div class="kit-name"><span class="mono">${esc(name)}</span><button type="button" class="btn line sm" data-copy="${key}">Copy</button></div>
  <div class="secret">${esc(value)}</div></div>`;

export function kitHtml(kit: Kit): string {
  const first = kit.mode === 'first';
  const names = [kit.session ? 'SESSION_SECRET' : '', first ? 'TCF_ADMIN_EMAIL' : '', 'TCF_ADMIN_PASSWORD_HASH'].filter(Boolean);
  let n = 0;
  const step = (title: string, body: string) => `<section class="kit-step"><div class="kit-n">${++n}</div><div class="kit-body"><h2>${title}</h2>${body}</div></section>`;
  return `<main class="kit">
  <div class="ad-kick">Chairline</div>
  <h1>${first ? 'Set up Chairline admin' : 'Change your password'}</h1>
  <p class="note">${first
    ? `Chairline is running, but Cloudflare needs ${names.length === 2 ? 'two' : 'three'} secrets before you can sign in. This page makes them on this computer. Nothing you type here is sent anywhere.`
    : 'This page makes a new password code on this computer. Nothing you type here is sent anywhere. Your old password keeps working until you replace the code in Cloudflare.'}</p>
  ${kit.session ? step('Sign-in key', `<p class="note">A long random code that locks every sign-in. You never type it, and nobody needs to know it.</p>${val('SESSION_SECRET', kit.session, 'session')}`) : ''}
  ${step(first ? 'Your admin login' : 'Your new password', kit.hash
    ? `${first ? val('TCF_ADMIN_EMAIL', kit.email, 'email') : ''}${val('TCF_ADMIN_PASSWORD_HASH', kit.hash, 'hash')}
       <p class="note">This code is made from your password but can't be turned back into it. Keep the password itself somewhere safe, like a password manager: there's no "forgot password" for Chairline admin, only this page again.</p>
       <button type="button" class="link quiet" data-act="kit-redo">Start again with a different password</button>`
    : `<form id="kit" class="kit-form" novalidate>
        ${first ? `<div class="field"><label class="lbl" for="k-em">Email you'll sign in with</label><input id="k-em" class="input" type="email" autocomplete="username" value="${esc(kit.email)}"></div>` : ''}
        <div class="field"><label class="lbl" for="k-pw">${first ? 'Password' : 'New password'} (${MIN_PASSWORD}+ characters)</label><input id="k-pw" class="input" type="password" autocomplete="new-password"></div>
        <div class="field"><label class="lbl" for="k-pw2">Type it again</label><input id="k-pw2" class="input" type="password" autocomplete="new-password"></div>
        <p class="err" role="alert">${esc(kit.err)}</p>
        <button class="btn" type="submit"${kit.busy ? ' disabled' : ''}>${kit.busy ? 'Making it…' : first ? 'Make my login' : 'Make the new code'}</button>
      </form>`)}
  ${step('Add them in Cloudflare', `<ol class="kit-list">
      <li>Open <a href="${CF_WORKERS_URL}" target="_blank" rel="noopener">Cloudflare › Workers &amp; Pages</a> and sign in.</li>
      <li>Click <b>chairline</b>, then the <b>Settings</b> tab.</li>
      ${first
        ? `<li>Under <b>Variables and Secrets</b>, click <b>Add</b>.</li>
           <li>For each one above: set <b>Type</b> to <b>Secret</b>, copy the name into <b>Variable name</b>, and press Copy here and paste into <b>Value</b>. Click <b>Add variable</b> for the next one.</li>`
        : `<li>Under <b>Variables and Secrets</b>, find <b>TCF_ADMIN_PASSWORD_HASH</b> and click its edit (pencil) button.</li>
           <li>Press Copy above and paste it in as the new <b>Value</b>.</li>`}
      <li>Click <b>Deploy</b>. ${first ? 'Then come back here.' : "You'll be signed out here: sign in with the new password."}</li>
    </ol>
    <p class="note">Names must match exactly, capitals and underscores included. Don't paste these codes into chats or emails.</p>`)}
  <div class="kit-foot">
    ${first ? '<button type="button" class="btn" data-act="kit-check">I\'ve clicked Deploy: check again</button>' : '<button type="button" class="btn line" data-act="kit-back">Back to Chairline admin</button>'}
  </div>
</main>`;
}

// ── 2. The go-live checklist ─────────────────────────────────────────────────

type Shape = 'ok' | 'missing' | 'check';
export interface Setup {
  appDomain: string; appDomainLive: boolean; sessionSecret: boolean; tcfLogin: boolean;
  smsProvider: 'twilio' | 'fake'; twilioSid: Shape; twilioToken: Shape; messagingService: Shape;
  testPhones: number; testPhonesIgnored: number; contactUrl: string | null; analytics: boolean; shops: number; conceptShops: number;
  /** Who provides Chairline (privacy page): which of name, address and email are set, and the business name. */
  operator: { name: boolean; address: boolean; email: Shape; tradingAs: string | null };
}
type State = 'done' | 'todo' | 'check' | 'optional';
interface Item { label: string; name?: string; state: State; detail: string; who: string }

/** Your name, postal address and email: the law asks the website to show who provides it. */
function operatorItem(o: Setup['operator']): Item {
  const missing = [!o.name && 'OPERATOR_NAME', !o.address && 'OPERATOR_ADDRESS', o.email === 'missing' && 'OPERATOR_EMAIL'].filter(Boolean) as string[];
  const as = o.tradingAs ? `, trading as ${o.tradingAs}` : '';
  if (o.email === 'check') return { label: 'Who provides Chairline', name: 'OPERATOR_EMAIL', state: 'check', who: 'You, in Cloudflare',
    detail: "It's there, but it doesn't look like an email address. Replace the secret." };
  if (!missing.length) return { label: 'Who provides Chairline', state: 'done', who: '', detail: `Shown on every salon's privacy page: your name${as}, address and email.` };
  return { label: 'Who provides Chairline', name: missing.join(', '), state: 'todo', who: 'You, in Cloudflare',
    detail: `The law asks the website to show who provides it. Add as secrets: OPERATOR_NAME (your full legal name), OPERATOR_ADDRESS (a UK postal address where letters reach you) and OPERATOR_EMAIL. They appear on each salon's privacy page${as ? ` as "your name${as}"` : ''}.` };
}

export function checklist(s: Setup): { items: Item[]; left: number; ready: boolean } {
  const twilio = (label: string, name: string, shape: Shape, where: string, what: string): Item => ({
    label, name, who: shape === 'ok' ? '' : 'You, in Cloudflare',
    state: shape === 'ok' ? 'done' : shape === 'missing' ? 'todo' : 'check',
    detail: shape === 'ok' ? 'Added.' : shape === 'missing'
      ? `${where} Add it as a secret named ${name}.`
      : `It's there, but it doesn't look like ${what}. Copy it again from Twilio and replace the secret.`
  });
  const connected = s.twilioSid === 'ok' && s.twilioToken === 'ok';
  const items: Item[] = [
    { label: 'Web address', name: 'APP_DOMAIN', state: s.appDomainLive ? 'done' : 'todo', who: s.appDomainLive ? '' : 'Claude',
      detail: s.appDomainLive ? `https://${s.appDomain}` : 'Still set for testing on a computer. Claude sets the real address when going live.' },
    { label: 'Sign-in key', name: 'SESSION_SECRET', state: 'done', who: '', detail: 'Added.' },
    { label: 'Your admin login', name: 'TCF_ADMIN_EMAIL', state: 'done', who: '', detail: 'Added. To change the password, use Change my password above.' },
    twilio('Twilio account', 'TWILIO_ACCOUNT_SID', s.twilioSid, 'The Account SID from the Twilio console home page (starts with AC).', 'a Twilio Account SID (AC and 32 letters and numbers)'),
    twilio('Twilio auth token', 'TWILIO_AUTH_TOKEN', s.twilioToken, 'The Auth Token next to the Account SID in the Twilio console (click Show, then copy).', 'a Twilio auth token (32 letters and numbers)'),
    s.smsProvider === 'twilio'
      ? { label: 'Real texts', name: 'SMS_PROVIDER', state: connected ? 'done' : 'check', who: connected ? '' : 'You, in Cloudflare',
          detail: connected ? 'On. Texts that don\'t arrive show as NOT DELIVERED next to the shop.' : "On, but Twilio isn't connected yet, so no texts go out. Finish the two Twilio items above." }
      : { label: 'Real texts', name: 'SMS_PROVIDER', state: 'todo', who: 'Claude',
          detail: `Practice mode: texts are written to the log, not sent.${connected ? ' Twilio is connected: ask Claude to switch real texts on.' : ' Once Twilio is connected, ask Claude to switch real texts on.'}` },
    { label: 'Test phones', name: 'TEST_PHONE_ALLOWLIST',
      state: s.testPhonesIgnored ? 'check' : s.conceptShops && !s.testPhones ? 'todo' : s.testPhones ? 'done' : 'optional',
      who: (s.testPhonesIgnored || (s.conceptShops && !s.testPhones)) ? 'You, in Cloudflare' : '',
      detail: (s.testPhones ? `${s.testPhones} phone${s.testPhones === 1 ? '' : 's'}. Concept (demo) shops only text these.` : s.conceptShops
        ? `You have ${s.conceptShops} concept shop${s.conceptShops === 1 ? '' : 's'} and no test phones, so ${s.conceptShops === 1 ? 'it' : 'they'} can't text anyone. Add your mobile, like +447700900123 (several: put commas between).`
        : 'Optional. Mobiles that concept (demo) shops may text, like +447700900123.')
        + (s.testPhonesIgnored ? ` ${s.testPhonesIgnored} number${s.testPhonesIgnored === 1 ? " isn't a UK mobile and is" : "s aren't UK mobiles and are"} ignored: write them like +447700900123.` : '') },
    { label: 'Backup sender', name: 'TWILIO_MESSAGING_SERVICE_SID', state: s.messagingService === 'ok' ? 'done' : s.messagingService === 'check' ? 'check' : 'optional',
      who: s.messagingService === 'check' ? 'You, in Cloudflare' : '',
      detail: s.messagingService === 'check' ? "It's there, but it doesn't look like a Messaging Service SID (starts with MG). Copy it again from Twilio."
        : `${s.messagingService === 'ok' ? 'Added.' : 'Optional.'} Used only when a phone network refuses a shop's name on texts.` },
    operatorItem(s.operator),
    { label: 'Contact link', name: 'TCF_CONTACT_URL', state: s.contactUrl ? 'done' : 'optional', who: '',
      detail: s.contactUrl ? `${s.contactUrl}: owners use it to reach you.` : 'Optional. Where owners reach you (email or WhatsApp link). Ask Claude to set it.' },
    { label: 'Request counts', name: 'CF_ANALYTICS_TOKEN', state: s.analytics ? 'done' : 'optional', who: '',
      detail: s.analytics ? 'Added: the daily chart is below.' : 'Optional. Shows how close you are to the free plan\'s daily limit (see GO_LIVE.md).' }
  ];
  const left = items.filter((i) => i.state === 'todo' || i.state === 'check').length;
  return { items, left, ready: left === 0 };
}

const MARK: Record<State, string> = { done: '✓', todo: '•', check: '!', optional: '–' };

export function checklistHtml(s: Setup): string {
  const { items, left, ready } = checklist(s);
  return `<section class="sec" id="setup">
    <div class="sec-h"><span class="t">Going live</span><span class="mono ${ready ? 'st-ok' : 'muted'}" style="font-size:11px">${ready ? 'READY FOR REAL TEXTS' : `${left} TO DO`}</span><button type="button" class="link quiet" data-act="change-pw">Change my password</button></div>
    <div class="checks">${items.map((i) => `<div class="check is-${i.state}">
      <span class="check-m" aria-label="${i.state}">${MARK[i.state]}</span>
      <span class="check-t"><span class="check-l">${esc(i.label)}${i.name ? ` <span class="mono muted">${esc(i.name)}</span>` : ''}</span><span class="note">${esc(i.detail)}</span></span>
      <span class="check-w mono">${esc(i.who)}</span>
    </div>`).join('')}</div>
    <p class="note">Secrets go in <a href="${CF_WORKERS_URL}" target="_blank" rel="noopener">Cloudflare › Workers &amp; Pages › chairline › Settings › Variables and Secrets</a>, as type Secret, then Deploy. Never in chats or emails. GO_LIVE.md has every step.</p>
  </section>`;
}
