# Changelog

One line (or so) per phase: what you can try, and anything not done.

## Phase 0 — Setup
- Cloudflare Workers + D1 project (TypeScript, Hono, static-asset pages), migrations from §9, Northgate Barbers (Concept) seed with 4 bookings relative to now, README for non-developers. **Try:** `npm install && npm run setup && npm run dev`, then http://localhost:8787/api/health shows `{"ok":true,"shops":1}`. Not done: nothing for this phase.

## Phase 1 — Line engine + data layer
- The engine's 43 tests now run in Vitest (`npm test`); only their `import { test }` line changed. New D1 data layer (`src/data/`) loads a shop in one round trip and calls `estimateQueue`, `joinEstimates`, `shouldSendNear`, `seatTarget`, `nextForChair`, `runsIntoBooking`, `availableSlots`, `isBookingOverdue`. Bookings save with the §9 conditional insert. 18 data tests on the seed: estimates, slots, clashes, a 12-way booking race (exactly one wins), one ticket/booking per phone, rate limits, both UK clock changes. **Try:** `npm test` → 61 passing. Not done: nothing for this phase.
