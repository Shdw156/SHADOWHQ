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

## Phase 4 — TV display, QR, pairing
- **QR code**: a small encoder written in-house (`src/lib/qr.ts`: byte mode, level M, versions 1–10, up to 213 bytes) instead of a library, so there's no new dependency. Checked against an independent decoder (zxing-cpp) for every version 1–10 and all 8 masks, and decoded from real 1080p and 720p TV screenshots. Served as SVG from `/api/s/{shop}/qr.svg` (public: it's only the join link), cached for an hour. `?src=tv` adds `?src=tv` to the link and uses a transparent background on the bone panel; `?download=1` downloads it (used by owner settings in Phase 5). The link uses `APP_DOMAIN`, so set that to the live domain before printing anything.
- **TV layout**: built at the design's 1600×900 and scaled to fit the screen (1920×1080 = ×1.2; a 720p TV stick = ×0.8), so it matches the design at any resolution. The pairing code uses the design's 0.06em letter-spacing: at the design-system value (0.12em) the code doesn't fit the panel.
- **Up next**: walk-ins still waiting plus today's bookings not yet in a chair, ordered by the engine's estimated start, top 6. Walk-ins show "≈ {m} min" (the same rounded-to-5 number as everywhere else; "Next" when it's 0). Bookings show the booked time and "Booked · {barber}" with the accent rule. Free chairs say "Free". When the shop is closed or paused, the wait area shows the same message as the join page.
- **First names only**: the TV shows the first word of the name, so "Jordan Price" typed on the board appears as "Jordan". The TV view never includes phone numbers, tokens or surnames (tested).
- **Pairing tokens**: when staff claim a code, the screen row is created with a placeholder; the screen's own poll (holding the nonce) then creates the real token, stores only its hash and deletes the code. So the token is handed over once, only to the screen that asked for the code. It's kept in an HttpOnly cookie (400 days) and in localStorage; either one is enough after a restart. The server never sends the token back to the page again, so if localStorage is cleared the cookie carries on alone.
- **Claim lockout**: 10 wrong codes for a shop within 10 minutes locks claiming for that shop for 15 minutes (even with the right code). A badly typed code (wrong length, or letters that are never used) is refused without counting as a try.
- **Polling budget**: a paired TV polls every 10 s. The pairing screen polls every 3 s for its first hour, then every 10 s, so a screen left unpaired overnight doesn't use up the free request allowance. "Last seen" is saved at most every 2 minutes to keep database writes low.
- **Running unattended**: one timer chain, the screen is only redrawn when something changed, and the QR panel is drawn once. The page reloads itself once a night around 4am, shop time. A simulated 12-hour run (4,341 polls played back quickly, with the line changing and the list paused and reopened every 300 polls) kept the JS heap flat (1.75 → 1.76 MB) and the event listeners constant (27).
- **Older TV browsers**: the TV page script is built as a classic script for Chrome 61 / Safari 12 (the guest and board pages target current phones), because smart TVs and TV sticks often run an old Chromium.
- **Cleaning up**: unclaimed or expired pairing codes, and screens that were claimed but never collected their token, are deleted by the Phase 6 cron after a day.

## Phase 5 — Owner settings + TCF admin
- **One Save button**: edits on the page (identity, hours, closed days, barbers, services, booking rules, hold time) collect into a draft. **Save** checks them all on the server and writes them in one transaction, then every screen picks them up on its next poll. The button reads SAVE when something changed and SAVED when nothing has, and leaving with unsaved changes asks first. Things that take effect on their own act at once and say so in a toast: add a barber, add a service, reset a learned time, change the PIN, rotate the backup TV link, upload or remove the mark, request a top-up or Pro.
- **Owner login**: email + password (PBKDF2), a signed cookie for 30 days. The cookie carries a fingerprint of the password hash and is checked against the owners table on every request, so a password reset (from TCF admin) signs the owner out everywhere. 10 wrong tries per connection locks for 15 minutes. A signed-in owner can open their own shop's board without the PIN, and no other shop's board.
- **House colour presets**: the default `#C9A96E` first, then the design's oxblood, navy and bone, plus a hex box for any colour. (The design shows a darker gold `#8A6A33` first; the default accent is kept as the first swatch so a new shop starts on a preset.) The guest pages already lighten dark colours for the dark background.
- **Name on texts**: `short_name` is editable as "Name on texts (max 11)", letters, numbers and spaces only and at least one letter. That's the rule for a UK alphanumeric sender ID (Phase 6).
- **Barbers**: tap a name to edit name, chair, working days, services offered and Takes bookings. Ticking every service stores "all" (NULL), so a service added later is offered by default. You can't remove a barber, or turn off their bookings, while they have bookings coming up. The message says to cancel those on the board first, so a booked guest is never left with no barber. Removed barbers are kept, marked inactive, so past tickets still have a name. Two barbers can't share a chair number.
- **Learned times**: each cell shows the learned average for that barber and service. Tapping it resets it to the service's standard time.
- **Mark (logo)**: a PNG or SVG up to 500 KB, stored as a data URL in the existing `mark_url` column (no new storage service). It's served from `/api/s/{shop}/mark` with a locked-down CSP (`default-src 'none'; sandbox`). SVGs with scripts, event handlers, `foreignObject`, outside links or entities are refused. PNGs must start with the PNG signature.
- **QR downloads**: SVG and PNG are both made on the server from the same in-house encoder (the PNG is a plain greyscale PNG written by `src/lib/png.ts`). The print version links to `/s/{shop}?src=print`.
- **Texts box**: "{used} of {allowance} this month", counting texts sent since the 1st, shop time. Top-ups are extra texts that don't reset monthly and are used only after the month's allowance runs out (enforced in Phase 6). **Add 200 · £15** and **Move to Pro** don't take payment in v1: they log a request (shown in TCF admin) and open TCF's contact link. Shadow adds the texts in TCF admin.
- **Guest data** section is read-only: 30-day deletion, no promotional texts and one text per guest are fixed rules, not settings.
- **TCF admin** (`/tcf`): its own login, from Wrangler secrets `TCF_ADMIN_EMAIL` + `TCF_ADMIN_PASSWORD_HASH` (make the hash with `npm run hash-password`). The session lasts 12 hours, and 5 wrong tries lock for 15 minutes. If the secrets aren't set, the page refuses every login.
- **Create shop**: name, slug, owner email, plan. Slugs are 3–40 lowercase letters, numbers and single hyphens, and words the app uses (`admin`, `tcf`, `api`, `tv`, …) are refused. A new shop starts with Mon–Fri 9–6, Sat 9–5, Sunday closed; Skin fade 30 / Haircut 25 / Beard trim 15; one barber "Barber 1" on chair 1; a random 6-digit board PIN; a temporary owner password. It starts as a **concept** shop (texts only go to the test list) until Shadow makes it live. The password and PIN are shown **once**, with Copy all, and only their hashes are stored. Reset owner makes a new password the same way.
- **Usage**: TCF admin shows each shop's texts this month, today's walk-ins and bookings, screens and barbers. If `CF_ACCOUNT_ID` and `CF_ANALYTICS_TOKEN` (an Account Analytics read token) are set, it also shows the Worker's daily requests for 7 days from Cloudflare's GraphQL API. That part is untested against the live API.

## Phase 6 — Texts, allowance, retention cron
- **One text per ticket, enforced in the database.** A text is "claimed" in one D1 transaction. The `text_log` row is inserted only if the ticket still has no `near_sent_at` (and, for a real send, only if the shop has allowance or a top-up left). The same transaction sets `near_sent_at`, and for a walk-in, status `near`. Two checks running at once (a board poll and the cron, say) can't both text the same guest or both spend the last text. Tested with three at once.
- **When the check runs**: after every queue change (join, book, seat, finish, leave, late, cancel…), on every cron run (every 15 minutes), and on board polls. A board poll runs it only when the engine (`shouldSendNear`) says a text is due, so it costs nothing extra otherwise. That matters because a wait can drop under 15 minutes without anyone tapping anything, and the open board catches it within 5 seconds instead of waiting for the cron. A TCF top-up or a bigger allowance also runs it, so a guest who was waiting for a text gets it straight away.
- **Who gets one**: exactly the engine's rules (`shouldSendNear`, unchanged). A walk-in with a mobile gets it at 2nd in line or closer, or when their wait is 15 minutes or less, while the shop is open. A booking gets its reminder in the last hour before it, even before opening time, or at once if it was booked less than an hour ahead. Joining an empty line from home texts at once (you're 1st), as the spec says.
- **Allowance**: counted per shop per calendar month in shop time (UK). A text counts when the provider accepts it (`text_log.status` `sending` or `sent`). Failed, skipped (concept) and blocked rows never count. Top-ups are used only after the month's allowance runs out, and a failed send gives its top-up text back.
- **Allowance used up**: nothing is sent; the guest's page works as normal. The ticket gets a `blocked` row in `text_log` (once a day per ticket), and the board shows **NO TEXT – ALLOWANCE USED** on that guest. Owner settings already show the top-up prompt (Phase 5). The board only looks for blocked rows while someone with a mobile is still waiting for their text (one small indexed read).
- **A failed send is never retried**, including a timeout, because the provider may have sent it and one text per ticket comes first. It's logged as `failed` and doesn't count. The guest's page still shows the "nearly up" state; the live page is the backup.
- **Concept shops** (`is_concept`) only text numbers on `TEST_PHONE_ALLOWLIST` (comma-separated UK mobiles; any format). Anyone else is handled as if texted: the page shows the text, nothing is sent and no allowance is used (`skipped`). New shops start as concept shops (Phase 5).
- **Text bodies** are the engine's exact words (`nearTextBody` / `bookingReminderBody`), with the guest's name, shop name and barber name made GSM-7 safe first. Accents outside GSM-7 are simplified (ë → e), other symbols and emoji are dropped, and curly quotes become straight. If a body would pass 160 characters, the guest's name is cut to its first word, then shortened, then the shop name. A name with nothing usable becomes "Hi". So every text is one segment.
- **Sender ID (researched December 2026, from Twilio's UK guidelines and docs):**
  - The UK allows alphanumeric sender IDs **without registration** ("dynamic"), and Twilio recommends them for one-way texts. The exceptions are names on the MEF SenderID Protection Registry or BT's protected list (banks, big brands), which need a Letter of Authorisation. Ordinary barbershop names aren't on it.
  - Guests **can't reply** to a name, which suits these one-way service texts: the link is how they reply.
  - Rules: up to 11 characters, letters, digits and spaces, at least one letter. UK networks dislike other symbols, so "Name on texts" allows only those (Phase 5).
  - **A Twilio Messaging Service holds only one alphanumeric sender**, and a `From` sent with a Messaging Service must be in its pool. So each shop's name is sent as `From` **without** a Messaging Service. This differs from §15's "use a Twilio Messaging Service", which can't give each shop its own name.
  - If Twilio refuses a name at once (errors 21212, 21267, 21606, 21612), the same text is sent once from TCF's sender instead. That's the Messaging Service, if `TWILIO_MESSAGING_SERVICE_SID` is set (put TCF's sender in its pool), otherwise the name "TCF". This is still one text to the guest.
  - **Each shop's outcome** is recorded as an `sms_sender_refused` event, and TCF admin shows **NAME REFUSED** next to the shop.
  - Northgate (concept) uses "Northgate", expected fine; to confirm on the first real send.
  - **Not caught in v1**: a name blocked later by the network (Twilio errors 30041/30042 arrive by status callback, and v1 has no callback endpoint). So TCF should check each shop's name at onboarding and have the owner confirm they own it. *(Now caught by delivery reports: see "Pilot numbers and text delivery" below.)*
  - Trial Twilio accounts can't send from a name (21267). Use a paid account, with alphanumeric sender IDs switched on in the Twilio console.
  - **Coming in July 2027**: Ofcom's new rule (General Condition C9, published 15 July 2026) makes text providers check that a sender name belongs to the business using it. Expect Twilio to ask TCF to verify each shop before then.
  - Price: Twilio's UK rate is about $0.056 a text (≈ 4–4.5p), so 200 texts cost TCF about £9 a month per shop at full use.
- **End of day (§7.7)**: at closing + 60 minutes, walk-ins and bookings not yet in a chair become `expired` (closed now). A guest still marked "in the chair" from an earlier day is closed as `done` with no finish time, so it never changes the learned averages and the chair is free the next morning. Anything left from an earlier day is closed on the next run. One `day_closed` event per shop per day records the counts.
- **Privacy (§9)**, checked on every cron run (indexed, so it reads only rows it changes):
  - Phone numbers are nulled 30 days after the ticket closed (done, left, cancelled, no-show or expired).
  - Names are cut to the first word at the same time ("Jordan Price" typed on the board → "Jordan").
  - The provider's message id is cleared from `text_log` (it could be used to look the number up at Twilio). The row stays so the monthly counts stay right.
  - Rate-limit counters (some hold a phone number in their key) are deleted after 2 days; their longest window is a day.
  - The event log never stores phone numbers or names (checked).
- **Clean-up**: pairing codes that expired over a day ago, and screens claimed but never collected after a day, are deleted. Paired screens stay.
- **New indexes only** (`migrations/0003_retention.sql`), no new columns or tables.
- **Local dev**: `npm run dev` adds `--test-scheduled`, so the cron can be run by hand (see README). With `SMS_PROVIDER=fake`, texts go to the terminal.

## Phase 7 — Hardening
- **Tenant isolation** is tested through the real routes with a second shop made in TCF admin (`test/hardening.test.ts`). A source scan also fails the tests if any SQL on a shop table lacks `shop_id`. Seven exceptions are listed in the test with their reasons: the guest's own token lookup, owner-email uniqueness, and the all-shop retention and clean-up jobs. The scan found six guest-route re-reads by ticket id alone; they now also check `shop_id`.
- **D1 read budget** is tested with 90 days of history. That test found the board's day list reading every ticket the shop ever had: about 4,500 rows a poll, which would have used up the free D1 reads within weeks. The spec's booking index is (shop_id, barber_pref, booked_at), which only serves one barber. `migrations/0004` adds (shop_id, booked_at), and a board poll now reads 42 rows. The cron's queries are steered onto the small indexes (`+day`, `+phone`), so a run reads about 140 rows. Removed an index from `0003` that SQLite never used.
- **Fail closed**: without a `SESSION_SECRET` of at least 32 characters, every API call answers 503 "Chairline isn't set up yet.", and `/api/health` reports `configured: false`. So a half-configured deploy can't issue unsigned or weak cookies.
- **Request size**: bodies over 1 MB are refused (413) before they're read; the largest real request is a 500 KB logo.
- **Lighthouse** (mobile, simulated slow 4G, against `wrangler dev`): guest pages score 94–100 for performance, accessibility and best practices. Pages got a favicon (the missing `/favicon.ico` was a console error) and meta descriptions. SEO stays at 60 because every page is deliberately `noindex`: private links reached by QR code, and demo shops shouldn't be found in search.
- **Kept to match the design**: the fine-print grey (`#6E6B65`, 3.7:1 contrast) and the 10.5–11px labels. Lighthouse flags both, but every score is still at least 94. Listed in REVIEW.md for Shadow to decide.
- **No shop-wide PIN cap**: board PIN lockout stays per connection as §11 says. A shop-wide cap would let a stranger lock the staff out.
- **Signed cookies must be byte-exact**: a signature is accepted only in its one canonical base64url spelling. Before this, changing the signature's last character between letters that differ only in base64's spare bits gave the same signature bytes. That's not a forgery, but it made a board test fail about 1 run in 20. Every one-character change to a cookie's signature is now refused (tested).

## Pre-launch review (after Phase 7)
A Claude code review of the whole build (`cf07fa0..HEAD`) found 3 important bugs and 4 small ones. All are fixed, with tests. The engine (`src/queue/`) was not changed.
- **Undo of a no-show never puts two guests on one chair.** A guest who had been called goes back to their chair only if nobody else has been seated in it or called to it since. Otherwise they go back to the line in their old place (`waiting`, or `near` if they'd had their text; a booking goes back to `booked`), and the barber calls them again. Undo is also refused if the same number has joined the line again or booked again since ("{name} has joined again since."), so one number still holds one place and one upcoming booking.
- **Seat's database check now matches Call's**: no other guest seated in, *or called to*, the chair. Before, a Call and a Seat on two devices at the same moment could both win.
- **Owner settings can't strand a booking.** Saving is refused if an upcoming booking would land on a new closed day, a day the shop no longer opens, a day its barber no longer works, or a service the barber no longer does (or that's switched off). The message names the first booking: "Kofi has a booking at 3:15 on Sat 5 December that this change would leave stranded. Cancel it on the board first, or undo the change." Cutting opening hours shorter isn't checked: the board can still call and seat those guests.
- **Getting your place back** (re-entering your number) no longer counts towards the number's 3-joins-a-day limit. The per-connection limit (5 per 10 minutes) still applies first, so numbers can't be tried in bulk.
- **`Origin: null`** (and any Origin that isn't a URL) gets a clean 403 instead of a 500.
- **The board's Add booking day picker** shows holiday closures as closed, like the guest Book page. The closures are read in the same database round trip as the day's bookings.
- **Removing a screen** only deletes the pairing code of this shop's own screen (`pair_codes` has no shop column, so the delete checks the screen's shop).

## Pilot numbers and text delivery (before the first pilot)
Two small additions so the founding-shop pilots can be run and judged (LAUNCH_PLAN steps 7–8). No change to the engine, and no new tables or columns.
- **Pilot numbers** (`GET /api/tcf/shops/{id}/numbers?days=7|14|30`, the **Numbers** panel in `/tcf`): one shop's counts over the last 7, 14 or 30 days, shop time, today included. Walk-ins (joined from home, added at the counter, served, left, no-shows, average wait from joining to the chair), bookings (online, by staff, served, cancelled, no-shows), texts sent and texts that didn't arrive. A walk-in counts on the day it joined and a booking on its booked day, so bookings still to come aren't counted. If the shop was set up part-way through, the panel says so. **Copy for WhatsApp** gives the owner the same numbers as plain text, without the internal ones (texts that didn't arrive). Counts only: no names or numbers leave the database. Walk-outs aren't something Chairline can see, so the shop's tally sheet still covers those.
- **TCF only, not the owner page.** The roadmap parks owner stats until 3+ paying shops ask. Shadow sends the numbers at the day-14 review.
- **Delivery reports**: each text asks Twilio for a status callback (`StatusCallback`) to `/api/sms/twilio/status?shop={id}`. The endpoint checks `X-Twilio-Signature` against `TWILIO_AUTH_TOKEN` (full URL, then the POST fields sorted by name, HMAC-SHA1, Base64, as Twilio's webhook security docs describe; the URL is also tried with and without `:443`, as Twilio's libraries do). It's written without Twilio's SDK, to keep `hono` the only dependency. The shop id in the URL is covered by the signature, and the text is looked up with that shop's scope.
- **Only failures are written.** `undelivered` or `failed` adds one `sms_undelivered` event per ticket (status, error code, near or reminder: no number, no message). Delivered, sent and queued reports write nothing. Errors 30041/30042 (the network blocked the shop's name) also add `sms_sender_refused`, so TCF admin shows NAME REFUSED as for an instant refusal. A text that didn't arrive still counts against the allowance, as the provider accepted it. It isn't re-sent: one text per ticket, and the live page is the backup.
- **Shown in TCF admin** as **N NOT DELIVERED** (last 30 days) next to the shop. Not on the board in v1: staff already see a called guest's hold run out.
- **Local runs don't ask for reports**: Twilio can't reach `localhost`.
- **A new partial index** (`migrations/0005`, `events_tcf`) covers just the four event types TCF admin reads (requests and the two text problems). The read-budget test found the TCF shop list reading every event once per shop: about 100,000 rows a page load with 90 days of history for 3 shops (2% of the free daily reads each time). It now reads 115, and a shop's 30-day numbers read about 2,300. Ordinary events aren't in the index, so writing them costs nothing extra. Queries repeat the index's condition word for word (`TCF_EVENTS`), because SQLite only uses a partial index when they do.

## Going live without a terminal
Shadow isn't a developer. Going live used to need a terminal on Shadow's side (Node, `wrangler secret put`, `npm run hash-password`); now it doesn't. No change to the engine or the data model, and no new dependency.
- **The setup kit is on `/tcf`, not a separate page.** It shows only while the server says the TCF login doesn't exist yet:
  - 403 `not_set_up` from every `/api/tcf/*` call (checked before the cookie, so the page can tell it apart from "sign in");
  - or 503 `not_configured` when the sign-in key is missing too.

  Once the secrets exist, `/tcf` is a normal login again. So nobody can use the page to change a working login, and forgetting the password is fixed by deleting `TCF_ADMIN_PASSWORD_HASH` in Cloudflare, which brings the page back.
- **Everything is made in the browser.** The sign-in key is 32 random bytes from `crypto.getRandomValues`. The password hash uses `hashPassword` from `src/lib/crypto.ts`, the same code the server verifies with, bundled into `tcf.js`. Nothing is sent to the server, and the values are lost on reload. Passwords must be 12+ characters.
- **Secrets are added in Cloudflare's dashboard, type Secret**, then Deploy. Not as Text: `wrangler deploy` replaces plain-text variables with `wrangler.jsonc`'s `vars`, but keeps secrets.
- **Claude sets the sign-in key itself at deploy time** (`openssl rand -hex 32 | wrangler secret put SESSION_SECRET`), so it's never printed or seen. The kit only offers one if it's missing.
- **The checklist (`GET /api/tcf/setup`, TCF sign-in only) returns facts, not values:**
  - whether each secret is set, and whether it has the right shape: `AC` + 32 hex for the Account SID, 32 hex for the auth token, `MG` + 32 hex for a Messaging Service;
  - how many test phones are valid UK mobiles, and how many are ignored;
  - whether texts are real or practice;
  - the shop and concept-shop counts.

  `APP_DOMAIN` and `TCF_CONTACT_URL` are shown as they are: they're plain settings that already appear in every text and owner page. A test checks that no secret, hash or phone number is in the response.
- **What counts as "to do":** the web address, both Twilio secrets, real texts on, and test phones if any concept shop exists. The backup sender, contact link and request counts are optional.
- **Real texts stay a deliberate switch.** `SMS_PROVIDER` stays `"fake"` in `wrangler.jsonc` until Twilio is connected and Shadow asks; Claude then changes it and redeploys. Real texts never start just because Twilio keys appeared.
- **Claude deploys from a "Chairline" environment.** The Cloudflare token goes in through the secure credential form, never chat, and only once the session is on a personal environment called Chairline (`START_HERE.md` §3). The Default environment is shared with SHDW's sessions, and a credential saved there would be sent from them too.

## Salon wording, deleting a salon, and an EU database (selling to nail salons)
Chairline now sells mainly to nail bars, with hair, lash, brow and beauty salons next. Shadow approved these changes (18 Dec 2026). No change to the engine.
- **Each salon has its own two words**: what its team are called (`staff_word`: nail tech, stylist, barber, lash tech, therapist) and what their places are called (`seat_word`: desk, chair, station, room, bed). They're new columns on `shops` (`migrations/0006`), with defaults of barber and chair. So shops made before, Northgate included, see exactly what they saw. This is the data model change that was asked about.
- **Fixed lists, not free text.** Every word has a plural with an s and starts with a consonant, and each place word has its preposition ("in the chair", "at the desk", "on the bed"), so no salon can end up with broken grammar or stray HTML. `src/lib/words.ts` holds the lists and helpers, and both the Worker and the page scripts use it. An unknown value in the database reads as barber and chair.
- **Where the words show:**
  - client pages: choose your nail tech, "Desk 1 with Mia", "At the desk";
  - the board: DESK 1, AT DESK, the line's column;
  - the TV: "At the desk";
  - owner settings: the section title, Add a nail tech, Desk number;
  - server messages: "Called Chloe to desk 1.", "Choose a nail tech.".

  The seated screen says "Enjoy the cut." for barbers and "Sit back and relax." for everyone else. The texts never used these words, so they're unchanged. Static page descriptions are now neutral.
- **The words match the approved salon designs**: nail tech and desk for nail bars ("At the desk"), stylist for hair.
- **The owner can change both words** in Settings › Identity. **TCF admin sets them when creating a shop** from a "Type of business":
  - Nail salon: nail tech and desk;
  - Hair salon: stylist and chair;
  - Lash, brow or beauty salon: therapist and room;
  - Barbershop: barber and chair.

  The type also sets the starter services (nails: gel manicure 45, BIAB infill 60, acrylic full set 75, gel pedicure 50) and the first team member ("Nail tech 1"). An API call without a type still makes a barbershop, as before.
- **Deleting a salon** (TCF admin › Delete, `POST /api/tcf/shops/{id}/delete`) is how the agreement's promises are kept: switch everything off when the agreement ends (clause 8.4) and delete the clients' details within 30 days (clause 5.11).
  - TCF types the salon's link name to confirm.
  - It deletes, in one batch, every row in every shop table for that shop (`SHOP_TABLES`): its pairing codes; its rate-limit keys, which hold phone numbers and IPs with the shop id inside; and the shop.
  - Its links, board, TV and owner login stop working at once. Other shops are untouched, and that's tested.
  - There's no undo, by design. Only TCF can do it, never the owner.
- **The database is created in the EU** (`wrangler d1 create chairline-db --jurisdiction eu`, REVIEW.md §5). Cloudflare then runs and stores it only in EU data centres. UK law treats the EU as adequate, so the agreement and the privacy notice can say "stored in the EU". A jurisdiction can only be set when a database is created, so this must be right the first time.
- **The privacy notice is fuller.** It now covers:
  - what's kept, why, and for how long;
  - who else handles it: Cloudflare, Twilio, and Google Fonts, which sees the IP address only;
  - the client's rights, and the ICO.

  It's still a draft for a professional to check.

## Salons with no TV (phones only)

- **A TV is optional.** Many salons only have phones, so nothing in Chairline needs a TV. Without one, three jobs need another way:
  - **Letting people join.** The printed door poster and desk cards carry the QR.
  - **Showing the wait.** The QR opens the join page, which already shows the live wait for each team member before anyone joins. So the poster in the window works from outside.
  - **Showing who's next.** Each client who scanned sees their own place on their phone. Staff call anyone they added by hand, as before.
- **Any screen works, upright too.** The screen page (`/tv` and the backup link) now has a stacked layout for a tablet or old phone stood upright: 900 wide, or 780 on a phone so the type is bigger, and as tall as the screen allows. It also asks the browser to keep the screen on (Screen Wake Lock: Safari 16.4+, Chrome). Pairing is unchanged.
  - Fixed: on a phone, the page measured itself with `innerWidth`, which grows to the 1600px stage. That pushed everything off-screen, so a phone showed black. It now uses the visible area (`clientWidth`) and clips the stage in a fixed frame.
- **"TV screens" is now "Screens"** on the board, in owner settings and in TCF admin. The messages say "the screen" ("Paired. Look at the screen."), because it may be a tablet or a phone.
- **Poster and cards** (`/s/{shop}/print`, linked from owner settings › Board & print and from TCF admin › Print):
  - A4 page 1: the door or window poster, "See the wait. Take your place from anywhere.", with a big QR, the three steps from design/Card and the short link for anyone whose camera won't scan.
  - A4 page 2: four A6 desk cards to cut out, in design/Card's layout ("Skip the wait.", or "Skip the bench." for barbers).
  - **Printed on white, not bone**, to save ink on home printers. It keeps design/Card's double ink frame, and the salon's accent is darkened for paper (`accentBone`).
  - It's public, like the QR and the join page, so it needs no login and shows nothing private.
- **Several staff phones can run the board** (the board cookie is per device, with no limit). Each open board polls every 5 s, so on the free plan TCF suggests one main board. A locked phone pauses polling (iOS), and a hidden page slows to every 30 s.
- **Not changed:** staff-added walk-ins still take no phone number (BUILD_SPEC §4), so they get no text. Letting staff type a client's number would change the spec and how phone numbers are collected, so it's a question for Shadow, not done here.

## Sole trader, trading as shdw.studios (19 Dec 2026)

- **Who sells Chairline.** TCF Firm Ltd is out. Shadow sells Chairline as a sole trader, **trading as shdw.studios**, until a company is running again. Customer-facing text now says "Chairline" (support, admin, the backup text sender) or "shdw.studios" (the "by" line on the home page). Nothing a salon or client sees mentions TCF.
- **Internal names stay.** The `/tcf` address, `src/api/tcf.ts`, the `TCF_*` settings and the `tcf_*` columns keep their names. Renaming them would break the login secrets already described in GO_LIVE.md and gain nothing. In this repo, "TCF" now just means Chairline admin. Older entries above that say "TCF" mean Shadow / Chairline admin.
- **The seller's details** are four settings:
  - `OPERATOR_TRADING_AS` = `shdw.studios`, in `wrangler.jsonc`;
  - `OPERATOR_NAME`, `OPERATOR_ADDRESS` and `OPERATOR_EMAIL`, added by Shadow as Secrets at go-live. They're personal, so they're never in the repo.

  A sole trader's website must show their name, a postal address and an email (E-Commerce Regulations 2002, reg 6). So every salon's privacy page names "{name}, trading as shdw.studios" as the provider and shows the address and email in a "Who provides Chairline" section. Until name and address are both set, it says "the people who make Chairline" and leaves the section out. An email that doesn't look like one is ignored.
- **The public API shows them.** `/api/s/{shop}/public` returns `operator` (name, trading as, address, email). This is what the law needs published, and it is shown only once Shadow sets it. The Going live checklist (`/api/tcf/setup`) says only whether each is set, never the value, like every other setting there.
- **`TCF_CONTACT_URL` has no default now.** The old `mailto:hello@tcfcore.com` went with the company. Claude sets Shadow's WhatsApp link or email at go-live; until then the checklist shows **Contact link** as a to-do, as before.
- **Backup text sender** is "Chairline" (was "TCF"), used only when a network refuses a salon's own name. It's still one text per ticket.
- **Moving to a company later.** Change the three Secrets and the `OPERATOR_TRADING_AS` var, then redeploy. Every privacy page updates. The salon agreement has a clause allowing its transfer to Shadow's company with written notice.
- **The address is `chairline.shdw.studios`** (decided 19 Dec 2026; Shadow owns shdw.studios). It's a Worker custom domain set in `wrangler.jsonc` `routes` at go-live, so deploys keep it. It adds one DNS record, `chairline`, to Shadow's shdw.studios zone, with Shadow's OK at the time; no other record there is touched. The ads' QR code (`marketing/social/src/qr.svg`) and the links in their mock texts now use it, and the affected films were re-rendered. `APP_DOMAIN` stays `localhost:8787` in the repo until go-live.

## Prices settled (20 Dec 2026)

- **Starter £29 a month, 200 texts. Pro £49 a month, 500 texts. Extra texts £20 for 200.** The top-up was £15, which barely covered the texts (200 × 4.4p ≈ £8.80 plus card fees). The owner page buttons, the owner's request message, BUILD_SPEC §5, the pilot offer and the salon agreement now say £20.
- **Picking a plan sets its texts.** In Chairline admin, choosing Pro sets the shop's allowance to 500 and Starter to 200 (on the new-shop form too). The number can still be edited by hand afterwards.
- **Founding salons** (the first 5): free setup, first month free, then £29 locked for 12 months (agreement clause 2.6). After them: free setup, 14 days free, then the normal price.
- The full offer, scripts and approach live in the Chairline sales playbook (a Claude Doc), not in the repo.
