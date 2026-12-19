// The one text per ticket (§7.5, §8): the walk-in "nearly up" text and the booking reminder.
// Runs after every queue change (src/api/hooks.ts) and on every cron run (src/cron.ts).
//
// One text per ticket, ever: a text is claimed in one D1 transaction that inserts its text_log row only if
// the ticket still has no near_sent_at (and, for a real send, only if the shop has allowance left), then
// sets near_sent_at. Two checks running at once can't both claim the same ticket, or the last text.
import type { Env } from '../env.ts';
import type { Ticket } from '../queue/engine.ts';
import { nearTextBody, bookingReminderBody, normaliseUkMobile } from '../queue/engine.ts';
import { getShopById, loadContext, textsDue } from '../data/context.ts';
import type { ShopContext } from '../data/context.ts';
import type { ShopRow, TicketRow } from '../data/rows.ts';
import { iso, localToEpoch, monthStart } from '../lib/time.ts';
import { hmLower } from '../lib/format.ts';
import { newId } from '../lib/crypto.ts';
import { getProvider } from './provider.ts';

/** text_log statuses that count against the monthly allowance: accepted by the provider (or being sent). */
export const COUNTED = `status IN ('sending','sent')`;
/** When a shop's sender ID is refused (§15): send from this instead. */
export const FALLBACK_SENDER = 'Chairline';
const MAX_LEN = 160;

export async function textsUsedThisMonth(db: D1Database, shopId: string, now: number, tz: string): Promise<number> {
  const r = await db.prepare(`SELECT COUNT(*) AS n FROM text_log WHERE shop_id = ? AND created_at >= ? AND ${COUNTED}`)
    .bind(shopId, iso(monthStart(now, tz))).first<{ n: number }>();
  return r?.n ?? 0;
}

/** Texts the shop can still send: what's left of this month's allowance, then top-ups. */
export function textsLeft(shop: Pick<ShopRow, 'text_allowance' | 'text_topup'>, used: number): number {
  return Math.max(0, shop.text_allowance - used) + Math.max(0, shop.text_topup);
}

// ── GSM-7, one segment ───────────────────────────────────────────────────────

const GSM = new Set(
  '@£$¥èéùìòÇØøÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà'
);

export function isGsm(s: string): boolean {
  for (const ch of s) if (!GSM.has(ch)) return false;
  return true;
}

/** A name made safe for a one-segment text: accents dropped where needed, anything outside GSM-7 removed. */
export function gsmSafe(input: string): string {
  let out = '';
  for (const raw of input.replace(/[‘’ʼ`]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-')) {
    if (GSM.has(raw)) { out += raw; continue; }
    const plain = raw.normalize('NFD').replace(/[̀-ͯ]/g, '');
    if (plain && isGsm(plain)) out += plain;
  }
  return out.replace(/\s+/g, ' ').trim();
}

/** Builds the body and shortens the guest's name, then the shop name, until it fits one segment. */
function fit(build: (name: string, shop: string) => string, name: string, shop: string): string {
  let n = gsmSafe(name) || 'Hi';
  let s = gsmSafe(shop) || 'the shop';
  let body = build(n, s);
  if (body.length > MAX_LEN) { n = n.split(' ')[0]; body = build(n, s); }
  if (body.length > MAX_LEN) { n = n.slice(0, Math.max(1, n.length - (body.length - MAX_LEN))); body = build(n, s); }
  if (body.length > MAX_LEN) { s = s.slice(0, Math.max(3, s.length - (body.length - MAX_LEN))).trim(); body = build(n, s); }
  return body;
}

export function shortLink(env: Pick<Env, 'APP_DOMAIN'>, t: Pick<TicketRow, 'shortcode'>): string {
  return `${env.APP_DOMAIN}/t/${t.shortcode}`;
}

/** The exact walk-in "nearly up" text (also shown on the ticket page once sent). */
export function nearTextFor(env: Pick<Env, 'APP_DOMAIN'>, shop: ShopRow, t: Pick<TicketRow, 'name' | 'shortcode'>): string {
  const link = shortLink(env, t);
  return fit((name, s) => nearTextBody({ name, shop: s, holdMinutes: shop.hold_minutes, link }), t.name, shop.short_name || shop.name);
}

/** The exact booking reminder (also shown on the booking page once sent). */
export function reminderTextFor(
  env: Pick<Env, 'APP_DOMAIN'>, shop: ShopRow, t: Pick<TicketRow, 'name' | 'shortcode'>, bookedAt: number, barber: string, tz: string
): string {
  const link = shortLink(env, t);
  const b = gsmSafe(barber) || 'us';
  return fit((name, s) => bookingReminderBody({ name, shop: s, time: hmLower(bookedAt, tz), barber: b, link }), t.name, shop.short_name || shop.name);
}

/** The sender ID: the shop's name on texts if it's a valid UK alphanumeric sender (≤ 11, letters/numbers/spaces). */
export function senderFor(shop: Pick<ShopRow, 'short_name'>): string {
  const s = (shop.short_name ?? '').trim();
  return /^(?=.*[A-Za-z])[A-Za-z0-9 ]{1,11}$/.test(s) ? s : FALLBACK_SENDER;
}

/** Concept shops only text numbers on TEST_PHONE_ALLOWLIST (comma-separated UK mobiles). */
export function allowlist(env: Pick<Env, 'TEST_PHONE_ALLOWLIST'>): Set<string> {
  const out = new Set<string>();
  for (const part of (env.TEST_PHONE_ALLOWLIST ?? '').split(',')) {
    const p = normaliseUkMobile(part.trim());
    if (p) out.add(p);
  }
  return out;
}

// ── The check ────────────────────────────────────────────────────────────────

export interface TextOutcome { ticketId: string; kind: 'near' | 'reminder'; status: 'sent' | 'failed' | 'skipped' | 'blocked' }

/**
 * Sends any texts now due for one shop. Returns what happened to each ticket that was due.
 * Never throws for a provider problem: a failed send is logged and not retried (one text per ticket).
 */
export async function runTextChecks(env: Env, shopId: string, now: number): Promise<TextOutcome[]> {
  const db = env.DB;
  const shop = await getShopById(db, shopId);
  if (!shop) return [];
  const ctx = await loadContext(db, shop, now);
  const due = textsDue(ctx, Number.MAX_SAFE_INTEGER); // everyone due; the allowance is applied below
  if (!due.length) return [];
  let left = textsLeft(shop, await textsUsedThisMonth(db, shop.id, now, ctx.tz));
  const testList = shop.is_concept ? allowlist(env) : null;
  const out: TextOutcome[] = [];
  for (const t of due) {
    const row = ctx.ticketRows.find((r) => r.id === t.id);
    if (!row || !row.phone) continue;
    const kind = t.bookedAt != null ? 'reminder' : 'near';
    if (testList && !testList.has(row.phone)) {
      // Concept shop and not a test number: behave as if texted (the guest page shows the text), send nothing.
      if (await claim(db, ctx, row, kind, 'skipped', now)) {
        out.push({ ticketId: t.id, kind, status: 'skipped' });
        console.log(`[text not sent] ${shop.slug} is a concept shop and …${row.phone.slice(-3)} isn't on TEST_PHONE_ALLOWLIST`);
      }
      continue;
    }
    if (left <= 0) {
      await markBlocked(db, ctx, row, kind, now);
      out.push({ ticketId: t.id, kind, status: 'blocked' });
      continue;
    }
    const c = await claim(db, ctx, row, kind, 'sending', now);
    if (!c) continue; // another check got there first, or the last text has just gone
    left -= 1;
    const body = kind === 'near' ? nearTextFor(env, shop, row) : reminderTextFor(env, shop, row, t.bookedAt as number, barberName(ctx, t), ctx.tz);
    const ok = await deliver(env, shop, row, body, c.logId, now);
    if (!ok && c.usedTopup) {
      await db.prepare('UPDATE shops SET text_topup = text_topup + 1 WHERE id = ?').bind(shop.id).run(); // give it back
    }
    out.push({ ticketId: t.id, kind, status: ok ? 'sent' : 'failed' });
  }
  return out;
}

function barberName(ctx: ShopContext, t: Ticket): string {
  return ctx.barberRows.find((b) => b.id === t.barberPref)?.name ?? '';
}

/**
 * Claims the ticket's one text in one transaction: text_log row (only if the ticket hasn't had its text, and for a
 * real send only if the shop has allowance or a top-up left), then near_sent_at (+ status 'near' for a walk-in),
 * then takes one top-up text if this month's allowance is already used.
 */
async function claim(
  db: D1Database, ctx: ShopContext, row: TicketRow, kind: 'near' | 'reminder', status: 'sending' | 'skipped', now: number
): Promise<{ logId: string; usedTopup: boolean } | null> {
  const logId = newId('txt');
  const month = iso(monthStart(now, ctx.tz));
  const shopId = ctx.shop.id;
  const allowance = status === 'sending'
    ? `AND ((SELECT COUNT(*) FROM text_log WHERE shop_id = ?2 AND created_at >= ?7 AND ${COUNTED})
             < (SELECT text_allowance FROM shops WHERE id = ?2)
           OR (SELECT text_topup FROM shops WHERE id = ?2) > 0)`
    : '';
  const stmts = [
    db.prepare(`INSERT INTO text_log (id, shop_id, ticket_id, kind, provider_id, status, created_at)
        SELECT ?1, ?2, ?3, ?4, NULL, ?5, ?6
        WHERE EXISTS (SELECT 1 FROM tickets WHERE id = ?3 AND shop_id = ?2 AND near_sent_at IS NULL
          AND phone IS NOT NULL AND status IN ('waiting','booked')) ${allowance}`)
      .bind(...[logId, shopId, row.id, kind, status, iso(now)], ...(status === 'sending' ? [month] : [])),
    db.prepare(`UPDATE tickets SET near_sent_at = ?, status = CASE WHEN booked_at IS NULL THEN 'near' ELSE status END
        WHERE id = ? AND shop_id = ? AND changes() = 1`).bind(iso(now), row.id, shopId)
  ];
  if (status === 'sending') {
    stmts.push(db.prepare(`UPDATE shops SET text_topup = text_topup - 1
        WHERE id = ?1 AND text_topup > 0 AND EXISTS (SELECT 1 FROM text_log WHERE id = ?2)
        AND (SELECT COUNT(*) FROM text_log WHERE shop_id = ?1 AND created_at >= ?3 AND ${COUNTED} AND id != ?2) >= text_allowance`)
      .bind(shopId, logId, month));
  }
  const res = await db.batch(stmts);
  if ((res[0].meta.changes ?? 0) !== 1) return null;
  return { logId, usedTopup: status === 'sending' && (res[2].meta.changes ?? 0) === 1 };
}

/** Notes (once a day per ticket) that a text was due but the allowance is used up: the board shows it. */
async function markBlocked(db: D1Database, ctx: ShopContext, row: TicketRow, kind: string, now: number): Promise<void> {
  const dayStart = iso(localToEpoch(ctx.today, '00:00', ctx.tz));
  await db.prepare(`INSERT INTO text_log (id, shop_id, ticket_id, kind, provider_id, status, created_at)
      SELECT ?1, ?2, ?3, ?4, NULL, 'blocked', ?5
      WHERE NOT EXISTS (SELECT 1 FROM text_log WHERE shop_id = ?2 AND created_at >= ?6 AND ticket_id = ?3 AND status = 'blocked')`)
    .bind(newId('txt'), ctx.shop.id, row.id, kind, iso(now), dayStart).run();
}

/** Tickets the board marks NO TEXT – ALLOWANCE USED (a text was due today and couldn't be sent). */
export async function blockedToday(db: D1Database, ctx: ShopContext): Promise<Set<string>> {
  const dayStart = iso(localToEpoch(ctx.today, '00:00', ctx.tz));
  const r = await db.prepare(`SELECT DISTINCT ticket_id FROM text_log WHERE shop_id = ? AND created_at >= ? AND status = 'blocked'`)
    .bind(ctx.shop.id, dayStart).all<{ ticket_id: string }>();
  return new Set(r.results.map((x) => x.ticket_id));
}

/** Sends through the provider; if the shop's sender ID is refused, tries the fallback sender once. */
async function deliver(env: Env, shop: ShopRow, row: TicketRow, body: string, logId: string, now: number): Promise<boolean> {
  const provider = getProvider(env);
  const from = senderFor(shop);
  const msg = { to: row.phone as string, from, body, shopId: shop.id, ticketId: row.id };
  let res = await provider.send(msg);
  if (!res.ok && res.senderRefused && from !== FALLBACK_SENDER) {
    await env.DB.prepare(`INSERT INTO events (id, shop_id, ticket_id, type, data, created_at) VALUES (?, ?, ?, 'sms_sender_refused', ?, ?)`)
      .bind(newId('evt'), shop.id, row.id, JSON.stringify({ from, error: res.error }), iso(now)).run();
    res = await provider.send({ ...msg, from: FALLBACK_SENDER, fallback: true });
  }
  await env.DB.prepare('UPDATE text_log SET status = ?, provider_id = ? WHERE id = ? AND shop_id = ?')
    .bind(res.ok ? 'sent' : 'failed', res.providerId, logId, shop.id).run();
  if (!res.ok) console.error(`text not sent (${provider.name}): ${res.error ?? 'unknown'}`);
  return res.ok;
}
