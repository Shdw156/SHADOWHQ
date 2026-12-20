# Changelog

One line (or so) per phase: what you can try, and anything not done.

## Phase 0 — Setup
- Cloudflare Workers + D1 project (TypeScript, Hono, static-asset pages), migrations from §9, Northgate Barbers (Concept) seed with 4 bookings relative to now, README for non-developers. **Try:** `npm install && npm run setup && npm run dev`, then http://localhost:8787/api/health shows `{"ok":true,"shops":1}`. Not done: nothing for this phase.

## Phase 1 — Line engine + data layer
- The engine's 43 tests now run in Vitest (`npm test`); only their `import { test }` line changed. New D1 data layer (`src/data/`) loads a shop in one round trip and calls `estimateQueue`, `joinEstimates`, `shouldSendNear`, `seatTarget`, `nextForChair`, `runsIntoBooking`, `availableSlots`, `isBookingOverdue`. Bookings save with the §9 conditional insert. 18 data tests on the seed: estimates, slots, clashes, a 12-way booking race (exactly one wins), one ticket/booking per phone, rate limits, both UK clock changes. **Try:** `npm test` → 61 passing. Not done: nothing for this phase.

## Phase 2 — Guest pages
- Join (`/s/northgate`) with the Join the line / Book a time switch, live waits per barber, "already in" link and the paused/closed/full messages; Ticket with every state (in line, nearly up with the text shown, running late, leave → "Place released.", your turn with the hold countdown and "I'm on my way", in the chair, done with an optional review button, no-show, closed); Book a time (barber → service → day → time → details, fully booked days, "That time's just gone", one booking per number); Booking page (reminder preview, running behind, I'm here / Running late from 15 min before, Add to calendar `.ics`, Cancel). Privacy page. Security headers on every page. 23 new API tests (84 in total). **Try:** `npm run dev`, open http://localhost:8787/s/northgate on your phone-sized browser, join, then book a time. Checked at iPhone size in Chromium: join ≈ 2 s of clicking, book ≈ 1 s, and two phones booking the same time at once → one gets it, the other sees "That time's just gone". Not done: "ticket updates within 10 s of a board action" needs the board (Phase 3); real iPhone Safari check needs a phone (listed in REVIEW.md).

## Phase 3 — Barber board
- `/s/northgate/board` (PIN `123456` locally): status chip, Pause/Resume, + Add walk-in, + Add booking; chair cards (in chair with timer and "Running into {guest}'s {time}", free with next-for-chair / "Keeping free for {guest} · booked {time}", called with hold countdown, break with "Back in the chair"); booked strip (next 3 hours, chips BOOKED/REMINDED/DUE/LATE +10/NOT ARRIVED +m/ARRIVED/CALLED, Arrived → Seat, No-show with Undo, full day list with Cancel); the line (status chips, Seat, No-show with Undo, Move up/down). Warnings before seating into a booked time ("Seat anyway") and before a break over a booking. PIN lockout after 5 wrong tries. 23 new board tests (107 in total), including two devices tapping at once. **Try:** open the board in two browser windows, call and seat someone in one: the other updates within 5 s, and the guest's ticket within 10 s. Not done: TV screens button (Phase 4).

## Phase 4 — TV display, QR and pairing
- `/tv` shows "Pair this screen." with a 6-character code (changes every 10 minutes, with the countdown). On the board, **TV screens → Add a screen**: type the code and a name, and the TV switches to the shop within 3 s (1.7 s measured). It stays paired after a restart (cookie and localStorage), and **Remove** sends it back to a code at once. The shop display matches design/TV at 1920×1080 (and 720p): wait if you join now, in the chair (called = "{name}, you're up", break = "Back {time}"), up next (walk-ins "≈ m min", bookings with their time and BOOKED · barber), and the bone panel with a server-generated QR code to `/s/{shop}?src=tv`. First names only. Backup link `/s/{shop}/tv/{displayKey}`. 19 new tests (126 in total): QR maths, single-use codes, nonce check, 10-minute expiry, claim lockout per shop, revoke, cookie/localStorage restart, first names only, tenant isolation, backup link. **Try:** open `/tv` in one window and the board in another, then pair. Not done: rotating the backup link and the QR download buttons are in owner settings (Phase 5); cleaning up old codes is in the cron (Phase 6).

## Phase 5 — Owner settings + TCF admin
- `/admin` matches design/Admin: I Identity (upload mark, shop name, name on texts, house colour swatches + hex, review link), II Hours (each day, closed days with a date list), III Texts (used of allowance, Add 200 · £15, Move to Pro), IV Chairs & services (learned time per barber and service, Not offered, Takes bookings, Today; edit a barber's days/services/chair; add barbers and services; reset a learned time), V Bookings (on/off, first free, book ahead, notice, last booking), VI Guest data, VII TV screens (screens with last seen, backup link Copy/Rotate), VIII Board & print (change PIN, hold time, QR as SVG and PNG). One Save, warns on leaving with unsaved changes; works on a phone. `/tcf`: shops with plan, allowance, texts used, +200 texts, make concept/live, reset owner password; create a shop (password and PIN shown once); requests from owners; Worker requests per day when the analytics token is set. 20 new tests (146 in total), including a second shop made in TCF admin that can't see or open Northgate. **Try:** `/admin` as owner@northgate.test / northgate-demo: change the colour and save, and the join page changes within 10 s. `/tcf` as tcf@local.test / tcf-local-password: create a shop, then open its guest page and its board with the PIN shown. Not done: payment for top-ups (requests go to TCF by message, by design); the live check of Cloudflare usage numbers.

## Phase 6 — Texts, allowance, retention cron
- `src/sms/`: provider adapter with Twilio (one REST call, sends from the shop's name on texts, falls back once to TCF's sender if Twilio refuses the name) and a fake provider for local use and tests. The walk-in "nearly up" text and the booking reminder, one per ticket, enforced in one database transaction. They're checked after every change, on board polls when one is due, and by the cron every 15 minutes. Monthly allowance, then top-ups; the cap stops sends and the board shows NO TEXT – ALLOWANCE USED. A TCF top-up sends what was waiting. Concept shops only text the test list. Every text is one GSM-7 segment. The cron also expires the line at closing + 60 min, deletes phone numbers 30 days after a ticket closes (names cut to the first name, provider ids cleared), and clears old pairing codes and rate-limit counters. UK alphanumeric sender ID researched (allowed without registration except protected brands; see DECISIONS.md). 23 new tests (169 in total), on a fake clock: exact text words, one text per ticket under a race, reminder timing across the clock change, allowance and top-ups, failed sends, concept shops, the Twilio request and fallback, two shops, end of day, 30-day deletion. **Try:** add `TEST_PHONE_ALLOWLIST=07700900111` to `.dev.vars`, `npm run dev`, join the Northgate line with 07700 900111 and watch the terminal for `[fake sms]`. **Not done:** "both texts received on a real phone". That needs a paid Twilio account and its keys (steps in REVIEW.md). No delivery-status callback in v1, so a name the network blocks later isn't caught.

## Phase 7 — Hardening + REVIEW.md
- Two-shop isolation tested across every surface (board actions, owner settings, guest routes, TV links, texts), plus a scan that every database query is shop-scoped. More rate-limit tests (joins and bookings per phone, bookings per connection, free-time lookups, TV codes, TCF lockout). API-level double-booking races (10 phones at once; overlapping times; a guest and the board at once). Header and page checks (strict CSP, no inline scripts). Fail closed without a session secret; bodies over 1 MB refused. The D1 read-budget test with 90 days of history found and fixed a board poll reading every ticket ever (4,500 rows → 42; `migrations/0004`). Lighthouse mobile on guest pages: performance 95–100, accessibility 94–100, best practices 96–100. 17 new tests (186 in total). `REVIEW.md` covers what's built, what's untested, the risks and the exact deploy steps. **Not done:** real iPhone and Android checks, real texts and the live deploy, all waiting on Shadow (see REVIEW.md). **Stopped here for review. Nothing is deployed.**

## Pre-launch review fixes
- A Claude review of the whole build found 7 issues; all fixed (details in DECISIONS.md). Undo of a no-show can no longer put two guests on one chair, or give a number a second place. A Call and a Seat on two devices at once can't both take the same chair. Owner settings refuse a change that would strand an upcoming booking (closed day, barber's days or services). Re-entering your number to get your place back doesn't use up the daily join limit. `Origin: null` gets a 403, not a 500. The board's day picker shows holiday closures. Removing a screen can't touch another shop's pairing code. 8 new tests (194 in total). **Try:** on the board, call a guest, mark them a no-show, call someone else to the same chair, then Undo: the first guest goes back to the line, not the chair. **Not done:** same as Phase 7 (real phones, real texts, live deploy). Nothing is deployed.

## Before the first pilot: pilot numbers and text delivery
- **Pilot numbers** in TCF admin: a **Numbers** button on each shop opens the last 7, 14 or 30 days. It shows walk-ins (from home, at the counter, served, left, no-shows, average wait), bookings (online, by staff, served, cancelled, no-shows) and texts, plus **Copy for WhatsApp** for the day-14 review. **Text delivery reports:** every text asks Twilio for a delivery report, checked by its signature. A text the network didn't deliver shows as **N NOT DELIVERED** next to the shop, and a name the network blocked shows **NAME REFUSED**. A new partial index cut the TCF page from about 100,000 rows read to 115 with 90 days of history. 10 new tests (204 in total). **Try:** `npm run setup && npm run dev`, then `/tcf` (tcf@local.test / tcf-local-password) › Northgate › **Numbers**. **Not done:** delivery reports checked against a real Twilio account (REVIEW.md §3, item 3). Nothing is deployed.

## Going live without a terminal
- **Set up TCF admin from a web page.** Until the TCF login exists, `/tcf` shows a setup page in place of a login nobody can use.
  - It makes the secrets Cloudflare needs, on Shadow's own computer: the sign-in key (if missing), `TCF_ADMIN_EMAIL` and `TCF_ADMIN_PASSWORD_HASH`. The password is hashed in the browser with the same PBKDF2 the server checks, and nothing typed is sent anywhere.
  - It has Copy buttons and click-by-click steps for Cloudflare's Variables and Secrets page.
  - **Change my password** in TCF admin uses the same page.
- **A Going live checklist** in TCF admin. It shows each setting as ✓ done, • to do, ! check or – optional, and who does it (You, in Cloudflare / Claude):
  - web address, sign-in key, admin login;
  - Twilio SID and token, real texts on;
  - test phones, backup sender, contact link, request counts.

  The server only ever sends yes/no facts and whether a value is the right shape, never a value. The checklist sits at the top until everything needed is done, then moves to the bottom.
- **`GO_LIVE.md`**: the plain-English guide, split into what Shadow clicks and what Claude runs. `REVIEW.md` §5 now uses this flow.
- 11 new tests (215 in total).

**Try:** `npm run setup && npm run dev`.
- Empty `TCF_ADMIN_PASSWORD_HASH` in `.dev.vars`, restart, and open `/tcf`.
- Or sign in as tcf@local.test / tcf-local-password and look at **Going live**.

**Not done:** the live deploy itself, which waits for Shadow's "go live". Nothing is deployed.

## Marketing — Social ads for salons
- `marketing/social/`: 6 vertical videos for TikTok and Instagram Reels (1080×1920 MP4, 12–18 s, with covers), 4 feed posts, a 6-slide "how it works" carousel, 2 stories and a profile picture. All use the real app screens with a made-up "Your Salon". `POSTING_GUIDE.md` has a caption for each, hashtags, a two-week plan and the do's and don'ts (no cold DMs, no music without rights, never caption the demo as a real client). Sources are animated HTML pages; `render.cjs` turns them into MP4/PNG with Playwright and ffmpeg. **Try:** open `marketing/social/src/v1-wait.html` in a browser to watch it loop. No app code changed.

## Marketing — "The line", wordless story films
- `marketing/social/`: the main ads are now a wordless series. Five films (15–18 s, 1080×1920 MP4 with covers): Nº 01 Saturday, Nº 02 The U-turn, Nº 03 The gap, Nº 04 Same time next month (hair), Nº 05 Founding. No voice and no on-screen sentences: the world is drawn like a floor plan, people are dots, one client is a rose dot whose path is drawn as one line, and the only words are in the scene (clock, signs, phone screens, the real text messages). At the end the line straightens into the underline of the Chairline wordmark. Also an 8-panel comic carousel of Nº 01 and five wordless feed posts. The first, text-led set moved to `export/extras-text-led/`. `POSTING_GUIDE.md` now starts with the series rules, then captions, covers and a new two-week plan. New code: `src/story.js` and `src/story.css` (line drawing, walking paths, camera, end card); films are `src/e1-…e5-*.html`. **Try:** open `marketing/social/src/e1-saturday.html` in a browser. No app code changed.

## Selling to nail salons
- **Each salon's own words.** A nail bar's clients now see "Choose your nail tech", "Desk 1 with Mia", "At the desk" and "Sit back and relax.", and so do the board and the TV. Owners pick the words in Settings › Identity: nail techs, stylists, barbers, lash techs or therapists; desks, chairs, stations, rooms or beds.
- **Type of business** when TCF creates a shop: nail, hair, lash/brow/beauty or barbershop. It sets the words and starter services. Existing shops keep barber and chair.
- **Delete a salon** in TCF admin, for when an agreement ends. You type the link name to confirm, and every row of that salon goes; nothing of any other.
- **Privacy notice** rewritten: what, why, how long, who else, your rights.
- **The database is created in the EU** at go-live.
- **Tests:** 9 new tests (224 in total), plus a browser walk-through of a nail salon's join, ticket, called, seated, book, board, TV and settings pages. No "barber" or "chair" appears anywhere except the settings dropdown that offers them.
- **Try:** `/tcf` › New shop › Nail salon, then open its guest link and its board.
- **Not done:** real phones and the live deploy, as before. The privacy notice and the salon agreement still need a professional's check.

## Salons with no TV
- **Phones only is enough.** The staff board already worked on a phone. Now the screen page does too: an old phone or tablet stood upright gets its own stacked layout, and it stays awake. Before this fix, a phone used as the screen showed only black.
- **Poster and cards** to print from owner settings › Board & print, or TCF admin › Print. Page 1 is an A4 poster for the door or window ("See the wait."). Page 2 is four desk cards. The QR opens the join page, which shows the live wait.
- "TV screens" is now "Screens" everywhere.
- **Tests:** 3 new (227 in total). Browser checks: the screen page on a phone, a tablet and a TV, upright and sideways; the print kit on screen, on a phone and as a 2-page A4 PDF.
- **Try:** `/s/northgate/print`, and `/s/northgate/tv/{key}` on your phone held upright.
- **Not done:** staff still can't add a client's number for a walk-in they add by hand (spec question). Real phones and the live deploy are still to do, as before.

## Trading as shdw.studios
- **TCF Firm Ltd is gone from everything salons and clients see.** The home page says "BY SHDW.STUDIOS". The screen page lost its "BY TCF" tag. Admin, support messages and the backup text sender now say "Chairline".
- **Your name, address and email** go on every salon's privacy page once you add them as Cloudflare Secrets (`OPERATOR_NAME`, `OPERATOR_ADDRESS`, `OPERATOR_EMAIL`; GO_LIVE.md Step 3). The Going live checklist has a new row, **Who provides Chairline**.
- **Docs:** LAUNCH_CHECK section 3 is now a sole-trader checklist (Self Assessment, name rules, ICO, insurance, what to do about TCF Firm Ltd). GO_LIVE, the walkthrough PDF, README, the spec and REVIEW.md are updated to match.
- **Tests:** 3 new (230 in total).
- **Try:** `/s/northgate/privacy`, then `/tcf` › Going live.
- **Not done:** the web address (chairline.tcfcore.com, or one on a domain you keep) and your contact link wait for go-live.

## Address: chairline.shdw.studios
- **Decided:** Chairline will live at chairline.shdw.studios. GO_LIVE, the walkthrough (and PDF), the launch check, the spec and REVIEW.md say how it's connected at go-live: one `chairline` record in shdw.studios, with Shadow's OK.
- **The ads now use it.** Their QR code pointed at chairline.tcfcore.com, and so did the links in the mock texts. Re-rendered: films Nº 01, 04, 06, 07, 08 and 11 (with their sound), text-led reels 01, 02 and 05, carousel slides 2 and 5, and post Nº 08. Every QR in them was scanned to check.
- **Pilot offer** (Claude Doc) rewritten for nail bars and hair salons, with no TV needed.

## Prices settled (20 Dec 2026)
- Extra texts are now £20 for 200 (was £15) on the owner page and in the owner's request message. Picking Pro or Starter in Chairline admin sets 500 or 200 texts a month. Launch check and decisions updated. 230 tests pass.
