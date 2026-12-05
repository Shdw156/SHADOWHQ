# Decisions

Choices made where the spec was silent or a check changed the plan. Newest phase last. Each says what was decided and why.

## Phase 0 — Setup

- **Repo.** The session was opened on `Shdw156/SHADOWHQ` (empty, public). Chairline is built at its root on branch `claude/great-carson-35aiuk`. The kit asks for a private repo of its own. **Owner action:** make this repo private, or rename it to `chairline` and make it private. No secrets are ever committed.
- **Compatibility date `2026-08-01`.** The newest date the local Workers runtime used in tests supports. Nothing in Chairline needs a newer runtime feature.
- **Pages as static assets with `_redirects` rewrites** (`/s/northgate` → `join.html`, status 200), so page loads never cost a Worker request. Only `/api/*` and the SMS shortlink `/t/*` run the Worker (`run_worker_first`).
- **Page scripts in TypeScript, bundled with esbuild** into `public/js/` (one small file per page). `wrangler dev`/`deploy` runs the build automatically. No framework.
- **Hours `weekday`: 0 = Sunday … 6 = Saturday** (same as JavaScript). **`working_days`: 7 characters, Monday first**, so the spec's default `'1111110'` means Monday–Saturday.
- **Seed matches the designs**: Kofi doesn't do skin fades and Reece doesn't work Sundays (as in design/Book and design/Admin), so services-per-barber is visible in the demo. Dan and Kofi work 7 days so the shop is staffed on Sunday.
- **Sample bookings**: 4 bookings (Dan, Kofi, Reece, Kofi) starting at least 35 minutes from now, on 15-minute steps from opening. If today hasn't got 2 hours left, they go on the next open day (so the demo always has bookings coming up). One is a staff-added phone booking with no mobile (no reminder text), to show both kinds. `npm run seed -- --line` also adds 5 walk-ins.
- **Demo phone numbers** are in Ofcom's drama range (`+447700900xxx`), which never reaches a real phone. Concept shops never text anyone who isn't on the test allowlist anyway (§11).
- **Local logins** (`123456`, `owner@northgate.test` / `northgate-demo`, `tcf@local.test` / `tcf-local-password`) exist only in the local database and `.dev.vars`. Production shops are created in `/tcf` with their own passwords; the TCF password is a hash in a Wrangler secret.
- **PBKDF2 at 210,000 iterations is kept** as the spec says. Checked in the Workers runtime: it's supported and takes about 25–30 ms. The Workers Free plan allows 10 ms CPU per request, with room for occasional overruns. Logins are rare (a board PIN is remembered for 90 days), so this should be fine. If logins ever fail with error 1102, switching to Workers Paid ($5/month, already planned in §15) fixes it. Listed in REVIEW.md.

## Phase 1 — Engine + data layer
- **Engine tests moved to Vitest** by changing one line (`import { test } from 'vitest'`); `node:assert` stays. The engine itself is unchanged.
- **Data-layer tests run against a real local D1** (Miniflare/workerd), not a mock, so the conditional insert and the race are tested on SQLite as D1 runs it.
- **Extra indexes only** (`migrations/0002_indexes.sql`): phone lookups, events by ticket, monthly text counts, retention, the daily ticket number. No new columns or tables. They keep polls and joins inside D1's free read budget as tickets build up over months.
- **One upcoming booking / one active place per phone is enforced inside the same conditional insert**, so it holds under races too.
- **Join position** (for the ticket's progress bar, "segments = position at join") is stored in the `join` event's data (no new column).
- **Today's bookings are loaded by booked time**, and open walk-ins by status, so one board poll reads only today's rows.
- **Learned length for a new booking** is the barber's average at the time of booking, saved as `booked_end` (§9). Slots use `booked_end`, so a barber getting slower later doesn't create clashes.

## Phase 2 — Guest pages
- **Pages are static HTML shells; a small script per page draws them from the JSON API** (join 8.5 KB, ticket 10 KB, book 12.5 KB, booking 10 KB minified; one 11 KB stylesheet). No framework. The script bundle targets Safari 15+ (iPhone 11 runs current iOS) and Chrome 100+.
- **"Concept"** sits in small capitals under the shop name on every guest screen, so the header still fits a 375 px phone next to the live chip.
- **"You're already in — view your ticket"** is a button at the top of the Join page (from the `cl_t_{shop}` cookie, 16 hours). The form stays visible; joining again with the same number still returns the same ticket.
- **A wait of 0 minutes shows "NOW"** on the barber card instead of "0 MIN".
- **Screens the spec doesn't word**: no-show "Your place was released." / "Your turn came and went. You're welcome to come back any time."; end of day "The shop has closed." Both offer Join the line (or Book another time for bookings). On a booking's "It's your turn." screen, **I can't make it** opens the Cancel sheet.
- **Done screen**: "Thanks for coming to {shop}." with **Leave a Google review** only when the owner has set a review link. Never by text.
- **Privacy notice contact**: the data model has no shop contact field, so "{shop contact}" reads "ask at {Shop}, or contact TCF Firm Ltd" (linking `TCF_CONTACT_URL`). The notice is still the draft from §13 and must be checked by a professional before launch. The Book page footer gets the same **Privacy** link as Join.
- **Slot just gone**: the message shows with the 6 nearest free times; tapping any day shows that day's full list again. **Already booked**: a bottom sheet with "You've already got {day} {time} with {barber}." and **View booking**.
- **Polling**: the server answers at most one poll per ticket every 5 seconds (in memory, no database writes); a page that polls too soon waits 5 seconds and tries again. The "place held" countdown uses the server's clock, so a phone with the wrong time still counts down correctly.
- **Test clock**: API tests send `x-test-now`, which the Worker only reads when `TEST_CLOCK=1`. That variable is never set in `wrangler.jsonc`, so production always uses the real time.

## Phase 3 — Barber board
- **Call puts the guest in `called`** (§4: "sets that ticket to called, assigns this chair, starts the hold"). The design's prototype seats straight away; the spec wins. While called, the chair card shows the guest, the hold countdown (or HOLD EXPIRED / ON THE WAY) and **Seat** / **No-show**.
- **Board sign-in**: a signed cookie for 90 days that carries a fingerprint of the PIN hash, so **changing the PIN signs every board device out**. Lockout is 5 wrong PINs per connection (IP) per 15 minutes; the IP stands in for "device".
- **Breaks** start from a small **BREAK** button on each chair card (the design shows no menu): 15 / 30 / 45 minutes or any number from 5 to 240.
- **Reordering** is **Move up / Move down** in a "⋯" row menu (drag-and-drop is optional in v1 and left out).
- **Undo** shows for 4 seconds; the server accepts it for 10 minutes. Undoing a booking's no-show is refused if someone has booked that time since ("That time has been booked again."), so Undo can never double-book.
- **Finished under 3 minutes** (a mis-tap) doesn't change the average; the toast says "Too short to count towards the average."
- **Every action returns the whole fresh board.** No-show and Arrived update on screen at once; everything else waits for the server (it picks the chair). When another device got there first: "Updated by another device." and the fresh board. Seats and calls use a conditional update that also checks the chair is still empty, so two devices can't put two guests in one chair.
- **Events are only logged when the change actually happened** (the event insert checks `changes() = 1` in the same transaction).
- **Staff walk-ins without a name** are called "Walk-in {ticket number}".
- **Status chip "~{m} MIN"** is the shortest wait a new guest would get for the first service right now (the same number as the join page switch).
- **Bookings added on the board follow the guest rules** (same free times, same notice period, same conditional insert); mobile is optional.
- **Free plan budget**: an open board polls every 5 seconds = 720 requests an hour. One board open 10 hours a day ≈ 7,200 requests, so the Free plan's 100,000 a day covers roughly 10 busy shops before Workers Paid is needed. In REVIEW.md.
