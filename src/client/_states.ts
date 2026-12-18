// Screens shared by the ticket and the booking page: "It's your turn.", "Enjoy the cut.", "Thanks for coming".
import { brandHtml, esc, mmss, serverNow } from './_common.ts';
import type { ShopHead } from './_common.ts';
import { cap, seatedLine, wordsOf } from '../lib/words.ts';

export function turnHtml(
  shop: ShopHead, who: string, called: { chair: number; barber: string; holdUntil: number } | null, onTheWay: boolean,
  cantLabel: string, cantAct = 'leave'
): string {
  const where = called ? `${esc(cap(shop.seat))} ${called.chair} with <b>${esc(called.barber)}</b>` : '';
  return `<main class="turn">
    ${brandHtml(shop, true)}
    <div class="who">${esc(who)}</div>
    <h1>It's your<br><em>turn.</em></h1>
    <div class="where">${where}</div>
    <div class="hold" ${called ? `data-until="${called.holdUntil}"` : ''}><span class="lbl">PLACE HELD FOR</span><span class="val" aria-live="off">${called ? mmss(called.holdUntil - serverNow()) : ''}</span></div>
    <div class="bottom">
      <button type="button" class="btn bone h56" data-act="coming" ${onTheWay ? 'disabled' : ''}>${onTheWay ? 'On my way ✓' : "I'm on my way"}</button>
      <button type="button" class="textbtn" data-act="${esc(cantAct)}">${esc(cantLabel)}</button>
    </div>
  </main>`;
}

export function tickHold() {
  const el = document.querySelector('.hold[data-until]') as HTMLElement | null;
  if (!el) return;
  const left = Number(el.dataset.until) - serverNow();
  const val = el.querySelector('.val');
  if (val) val.textContent = mmss(left);
}

export function endHtml(
  shop: ShopHead, status: string, seated: { chair: number; barber: string } | null, again: { label: string; href: string }
): string {
  const btn = `<a class="btn ghost h52" href="${esc(again.href)}">${esc(again.label)}</a>`;
  if (status === 'seated') {
    return `<main class="state"><h1>${esc(seatedLine(wordsOf(shop)))}</h1><p>${seated ? `${esc(cap(shop.seat))} ${seated.chair} with ${esc(seated.barber)}.` : ''}</p></main>`;
  }
  if (status === 'done') {
    const review = shop.reviewUrl ? `<a class="btn h52" href="${esc(shop.reviewUrl)}" target="_blank" rel="noopener noreferrer">Leave a Google review</a>` : '';
    return `<main class="state"><h1>Thanks for coming to ${esc(shop.name)}.</h1><p>See you next time.</p>${review}</main>`;
  }
  if (status === 'no_show') {
    return `<main class="state"><h1>Your place was released.</h1><p>Your turn came and went. You're welcome to come back any time.</p>${btn}</main>`;
  }
  // expired: the shop closed with the ticket still open.
  return `<main class="state"><h1>The shop has closed.</h1><p>Your place ended when ${esc(shop.short)} closed for the day. See you soon.</p>${btn}</main>`;
}
