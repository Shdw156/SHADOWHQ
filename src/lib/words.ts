// Each salon's own words for its team and for where clients sit (DECISIONS.md, "Salon wording").
// A nail bar's clients see "nail tech" and "desk"; a barbershop's see "barber" and "chair".
// Used by the Worker and bundled into the page scripts, so it has no imports.

export const STAFF_WORDS = ['nail tech', 'stylist', 'barber', 'lash tech', 'therapist'] as const;
export const SEAT_WORDS = ['desk', 'chair', 'station', 'room', 'bed'] as const;
export type StaffWord = (typeof STAFF_WORDS)[number];
export type SeatWord = (typeof SEAT_WORDS)[number];

export interface Words { staff: StaffWord; seat: SeatWord }

/** Shops made before this setting existed, and any unknown value, read as a barbershop: nothing they see changes. */
export const DEFAULT_WORDS: Words = { staff: 'barber', seat: 'chair' };

export const isStaffWord = (v: unknown): v is StaffWord => (STAFF_WORDS as readonly unknown[]).includes(v);
export const isSeatWord = (v: unknown): v is SeatWord => (SEAT_WORDS as readonly unknown[]).includes(v);

export function wordsOf(x: { staff_word?: unknown; seat_word?: unknown } | { staff?: unknown; seat?: unknown } | null | undefined): Words {
  const o = (x ?? {}) as Record<string, unknown>;
  const staff = o.staff_word ?? o.staff;
  const seat = o.seat_word ?? o.seat;
  return { staff: isStaffWord(staff) ? staff : DEFAULT_WORDS.staff, seat: isSeatWord(seat) ? seat : DEFAULT_WORDS.seat };
}

/** The kinds of business TCF admin offers when creating a shop: the words, plus starter services the owner then edits. */
export const KINDS = {
  nails: { label: 'Nail salon', staff: 'nail tech', seat: 'desk',
    services: [['Gel manicure', 45], ['BIAB infill', 60], ['Acrylic full set', 75], ['Gel pedicure', 50]] },
  hair: { label: 'Hair salon', staff: 'stylist', seat: 'chair',
    services: [['Cut & finish', 45], ['Blow-dry', 30], ['Root colour', 90]] },
  beauty: { label: 'Lash, brow or beauty salon', staff: 'therapist', seat: 'room',
    services: [['Lash infill', 45], ['Brow lamination', 45], ['Brow wax & tint', 20]] },
  barber: { label: 'Barbershop', staff: 'barber', seat: 'chair',
    services: [['Skin fade', 30], ['Haircut', 25], ['Beard trim', 15]] }
} as const satisfies Record<string, { label: string; staff: StaffWord; seat: SeatWord; services: readonly (readonly [string, number])[] }>;
export type Kind = keyof typeof KINDS;
export const KIND_ORDER: Kind[] = ['nails', 'hair', 'beauty', 'barber'];
export const isKind = (v: unknown): v is Kind => typeof v === 'string' && Object.prototype.hasOwnProperty.call(KINDS, v);

/** "nail tech" → "Nail tech". */
export const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);
/** Every word in the lists makes its plural with an s. */
export const plural = (s: string) => s + 's';
/** "a nail tech", "an …" (no word in the lists starts with a vowel today; this keeps it right if one is added). */
export const aWord = (s: string) => (/^[aeiou]/i.test(s) ? 'an ' : 'a ') + s;

/** Where a client is once they're seated: "in the chair", "at the desk". */
export function inSeat(seat: string): string {
  const at = seat === 'desk' || seat === 'station' ? 'at' : seat === 'bed' ? 'on' : 'in';
  return `${at} the ${seat}`;
}

/** The ticket page's line once a client is seated. */
export const seatedLine = (w: Words) => (w.staff === 'barber' ? 'Enjoy the cut.' : 'Sit back and relax.');

/** The board's short status tag: "IN CHAIR", "AT DESK". */
export const seatTag = (seat: string) => inSeat(seat).replace(' the ', ' ').toUpperCase();
