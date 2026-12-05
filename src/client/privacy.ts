// Privacy notice: /s/{shop}/privacy (BUILD_SPEC §11, §13 draft text — to be checked by a professional before launch).
import { api, applyShop, brandHtml, esc, pathParts, stateHtml } from './_common.ts';
import type { ShopHead } from './_common.ts';

const app = document.getElementById('app') as HTMLElement;
const slug = pathParts()[1] ?? '';

async function load() {
  const res = await api<{ shop: ShopHead; contact: string | null }>(`/api/s/${encodeURIComponent(slug)}/public`);
  if (!res.ok) { app.innerHTML = stateHtml("This shop link isn't right.", 'Check the link or scan the code in the shop again.'); return; }
  const { shop, contact } = res.data;
  applyShop(shop, 'Privacy');
  const n = esc(shop.name);
  const reach = contact
    ? `ask at ${n}, or contact <a href="${esc(contact)}">TCF Firm Ltd</a>.`
    : `ask at ${n}.`;
  app.innerHTML = `<main class="prose">
    <header class="top">${brandHtml(shop, true)}</header>
    <h1>Privacy</h1>
    <p>${n} uses Chairline, provided by TCF Firm Ltd, to run its queue and bookings. When you join the line or book, we collect your first name and mobile number so we can hold your place or your booking and send you one text: when you're nearly up, or an hour before your booking. We don't send marketing. Your number is deleted 30 days after your visit. ${n} is responsible for your information; TCF Firm Ltd processes it on ${n}'s behalf. Questions or requests: ${reach}</p>
    <p><a href="/s/${esc(slug)}">Back</a></p>
  </main>`;
}
load();
