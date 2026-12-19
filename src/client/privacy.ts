// Privacy notice: /s/{shop}/privacy (BUILD_SPEC §11, §13 draft text — to be checked by a professional before launch).
import { api, applyShop, brandHtml, esc, pathParts, stateHtml } from './_common.ts';
import type { ShopHead } from './_common.ts';

interface Operator { name: string; tradingAs: string | null; address: string; email: string | null }

const app = document.getElementById('app') as HTMLElement;
const slug = pathParts()[1] ?? '';

async function load() {
  const res = await api<{ shop: ShopHead; contact: string | null; operator: Operator | null }>(`/api/s/${encodeURIComponent(slug)}/public`);
  if (!res.ok) { app.innerHTML = stateHtml("This shop link isn't right.", 'Check the link or scan the code in the shop again.'); return; }
  const { shop, contact, operator } = res.data;
  applyShop(shop, 'Privacy');
  const n = esc(shop.name);
  // Who provides Chairline: "Jane Doe, trading as shdw.studios" (a sole trader) or a company's name and number.
  const who = operator ? `${esc(operator.name)}${operator.tradingAs ? `, trading as ${esc(operator.tradingAs)}` : ''}` : 'the people who make Chairline';
  const mail = operator?.email ? `<a href="mailto:${esc(operator.email)}">${esc(operator.email)}</a>` : null;
  const reach = mail ? `ask at ${n}, or email Chairline at ${mail}.`
    : contact ? `ask at ${n}, or <a href="${esc(contact)}">contact Chairline</a>.`
    : `ask at ${n}.`;
  app.innerHTML = `<main class="prose">
    <header class="top">${brandHtml(shop, true)}</header>
    <h1>Privacy</h1>
    <p>${n} uses Chairline to run its line and bookings. ${n} is responsible for your information. Chairline is provided by ${who}, who handles it on ${n}'s behalf.</p>
    <h2>What we keep</h2>
    <p>When you join the line from your phone or book a time: your first name, your mobile number, the service and the person you chose, and the times of your visit. If you join in person, we don't ask for your number.</p>
    <h2>Why</h2>
    <p>To hold your place or your booking, show you how long the wait is, and send you one text: when you're nearly up, or about an hour before your booking. We never send marketing, and we never pass your number to anyone to market to you.</p>
    <h2>How long</h2>
    <p>Your mobile number is deleted 30 days after your visit, and your name is cut to your first name. Your first name, service and visit times are kept while ${n} uses Chairline, so it can see how busy it gets.</p>
    <h2>Who else handles it</h2>
    <p>Cloudflare hosts Chairline and stores its database in the EU. Twilio sends the text. Google Fonts supplies the typefaces on these pages and sees your device's internet address, but nothing you type.</p>
    <h2>Your rights</h2>
    <p>You can ask to see, correct or delete your details. To do that, or with any question, ${reach} If you're unhappy with the answer, you can complain to the Information Commissioner's Office at ico.org.uk.</p>
    ${operator ? `<h2>Who provides Chairline</h2>
    <p>${who}<br>${esc(operator.address)}${mail ? `<br>${mail}` : ''}</p>` : ''}
    <p><a href="/s/${esc(slug)}">Back</a></p>
  </main>`;
}
load();
