// Staff access: the board PIN cookie (90 days), the owner session (30 days) and the TCF admin session (12 hours).
// All are signed, HttpOnly cookies. Each carries a fingerprint of the secret it was issued for (PIN or password
// hash), so changing the PIN or password signs every device out.
import type { ShopRow } from '../data/rows.ts';
import { sha256Hex, signValue, verifyValue } from '../lib/crypto.ts';
import { getCookie, setAppCookie, clearAppCookie } from './util.ts';
import type { C } from './util.ts';

export const BOARD_DAYS = 90;
export const PIN_LOCK_TRIES = 5;
export const PIN_LOCK_SECONDS = 15 * 60;

export const boardCookieName = (slug: string) => 'clb_' + slug;
export const OWNER_COOKIE = 'clo';
export const OWNER_DAYS = 30;
export const TCF_COOKIE = 'cla';
export const TCF_HOURS = 12;

interface BoardClaim { s: string; k: string; e: number }
export interface OwnerClaim { o: string; s: string; k: string; e: number }
interface TcfClaim { a: 'tcf'; k: string; e: number }

/** A short fingerprint of a stored hash (PIN or password). */
export async function fingerprint(tag: string, hash: string | null | undefined): Promise<string> {
  return (await sha256Hex(tag + ':' + (hash ?? ''))).slice(0, 16);
}

/** A short fingerprint of the PIN hash: changing the PIN signs every board device out. */
async function pinKey(shop: ShopRow): Promise<string> {
  return fingerprint('pin', shop.board_pin_hash);
}

export async function issueBoardCookie(c: C, shop: ShopRow, now: number) {
  const claim: BoardClaim = { s: shop.id, k: await pinKey(shop), e: now + BOARD_DAYS * 86_400_000 };
  setAppCookie(c, boardCookieName(shop.slug), await signValue(claim, c.env.SESSION_SECRET), BOARD_DAYS * 86_400);
}

export function clearBoardCookie(c: C, shop: ShopRow) {
  clearAppCookie(c, boardCookieName(shop.slug));
}

export async function hasBoardAccess(c: C, shop: ShopRow, now: number): Promise<boolean> {
  const claim = await verifyValue<BoardClaim>(getCookie(c, boardCookieName(shop.slug)), c.env.SESSION_SECRET);
  return !!claim && claim.s === shop.id && claim.e > now && !!shop.board_pin_hash && claim.k === (await pinKey(shop));
}

export async function issueOwnerCookie(c: C, owner: { id: string; shop_id: string; password_hash: string }, now: number) {
  const claim: OwnerClaim = { o: owner.id, s: owner.shop_id, k: await fingerprint('pw', owner.password_hash), e: now + OWNER_DAYS * 86_400_000 };
  setAppCookie(c, OWNER_COOKIE, await signValue(claim, c.env.SESSION_SECRET), OWNER_DAYS * 86_400);
}

export function clearOwnerCookie(c: C) {
  clearAppCookie(c, OWNER_COOKIE);
}

export interface OwnerSession { ownerId: string; shopId: string; email: string }

/** The signed-in owner, checked against the database (a removed owner or changed password signs out). */
export async function ownerSession(c: C, now: number): Promise<OwnerSession | null> {
  const claim = await verifyValue<OwnerClaim>(getCookie(c, OWNER_COOKIE), c.env.SESSION_SECRET);
  if (!claim || claim.e <= now) return null;
  const row = await c.env.DB.prepare('SELECT id, shop_id, email, password_hash FROM owners WHERE id = ? AND shop_id = ?')
    .bind(claim.o, claim.s).first<{ id: string; shop_id: string; email: string; password_hash: string }>();
  if (!row || claim.k !== (await fingerprint('pw', row.password_hash))) return null;
  return { ownerId: row.id, shopId: row.shop_id, email: row.email };
}

/** The board and its actions accept the board PIN cookie or the shop owner's session. */
export async function staffAllowed(c: C, shop: ShopRow, now: number): Promise<boolean> {
  if (await hasBoardAccess(c, shop, now)) return true;
  const o = await ownerSession(c, now);
  return !!o && o.shopId === shop.id;
}

// ── TCF admin (Shadow only): credentials come from Wrangler secrets, never the database ──

export async function issueTcfCookie(c: C, now: number) {
  const claim: TcfClaim = { a: 'tcf', k: await fingerprint('tcf', c.env.TCF_ADMIN_PASSWORD_HASH), e: now + TCF_HOURS * 3_600_000 };
  setAppCookie(c, TCF_COOKIE, await signValue(claim, c.env.SESSION_SECRET), TCF_HOURS * 3600);
}

export function clearTcfCookie(c: C) {
  clearAppCookie(c, TCF_COOKIE);
}

export async function tcfAllowed(c: C, now: number): Promise<boolean> {
  if (!c.env.TCF_ADMIN_EMAIL || !c.env.TCF_ADMIN_PASSWORD_HASH) return false;
  const claim = await verifyValue<TcfClaim>(getCookie(c, TCF_COOKIE), c.env.SESSION_SECRET);
  return !!claim && claim.a === 'tcf' && claim.e > now && claim.k === (await fingerprint('tcf', c.env.TCF_ADMIN_PASSWORD_HASH));
}
