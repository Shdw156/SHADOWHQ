// Staff access: the board PIN cookie (90 days) and, from Phase 5, the owner session. Both are signed cookies.
import type { ShopRow } from '../data/rows.ts';
import { sha256Hex, signValue, verifyValue } from '../lib/crypto.ts';
import { getCookie, setAppCookie, clearAppCookie } from './util.ts';
import type { C } from './util.ts';

export const BOARD_DAYS = 90;
export const PIN_LOCK_TRIES = 5;
export const PIN_LOCK_SECONDS = 15 * 60;

export const boardCookieName = (slug: string) => 'clb_' + slug;
export const OWNER_COOKIE = 'clo';

interface BoardClaim { s: string; k: string; e: number }
export interface OwnerClaim { o: string; s: string; e: number }

/** A short fingerprint of the PIN hash: changing the PIN signs every board device out. */
async function pinKey(shop: ShopRow): Promise<string> {
  return (await sha256Hex('pin:' + (shop.board_pin_hash ?? ''))).slice(0, 16);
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

export async function ownerClaim(c: C, now: number): Promise<OwnerClaim | null> {
  const claim = await verifyValue<OwnerClaim>(getCookie(c, OWNER_COOKIE), c.env.SESSION_SECRET);
  return claim && claim.e > now ? claim : null;
}

/** The board and its actions accept the board PIN cookie or the shop owner's session. */
export async function staffAllowed(c: C, shop: ShopRow, now: number): Promise<boolean> {
  if (await hasBoardAccess(c, shop, now)) return true;
  const o = await ownerClaim(c, now);
  return !!o && o.s === shop.id;
}
