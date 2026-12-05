# Changelog

One line (or so) per phase: what you can try, and anything not done.

## Phase 0 — Setup
- Cloudflare Workers + D1 project (TypeScript, Hono, static-asset pages), migrations from §9, Northgate Barbers (Concept) seed with 4 bookings relative to now, README for non-developers. **Try:** `npm install && npm run setup && npm run dev`, then http://localhost:8787/api/health shows `{"ok":true,"shops":1}`. Not done: nothing for this phase.

## Phase 1 — Line engine + data layer
- The engine's 43 tests now run in Vitest (`npm test`); only their `import { test }` line changed. New D1 data layer (`src/data/`) loads a shop in one round trip and calls `estimateQueue`, `joinEstimates`, `shouldSendNear`, `seatTarget`, `nextForChair`, `runsIntoBooking`, `availableSlots`, `isBookingOverdue`. Bookings save with the §9 conditional insert. 18 data tests on the seed: estimates, slots, clashes, a 12-way booking race (exactly one wins), one ticket/booking per phone, rate limits, both UK clock changes. **Try:** `npm test` → 61 passing. Not done: nothing for this phase.

## Phase 2 — Guest pages
- Join (`/s/northgate`) with the Join the line / Book a time switch, live waits per barber, "already in" link and the paused/closed/full messages; Ticket with every state (in line, nearly up with the text shown, running late, leave → "Place released.", your turn with the hold countdown and "I'm on my way", in the chair, done with an optional review button, no-show, closed); Book a time (barber → service → day → time → details, fully booked days, "That time's just gone", one booking per number); Booking page (reminder preview, running behind, I'm here / Running late from 15 min before, Add to calendar `.ics`, Cancel). Privacy page. Security headers on every page. 23 new API tests (84 in total). **Try:** `npm run dev`, open http://localhost:8787/s/northgate on your phone-sized browser, join, then book a time. Checked at iPhone size in Chromium: join ≈ 2 s of clicking, book ≈ 1 s, and two phones booking the same time at once → one gets it, the other sees "That time's just gone". Not done: "ticket updates within 10 s of a board action" needs the board (Phase 3); real iPhone Safari check needs a phone (listed in REVIEW.md).
