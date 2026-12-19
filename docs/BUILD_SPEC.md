# Chairline v1 — Build Spec

Owner: Shadow, a sole trader trading as shdw.studios (was TCF Firm Ltd until Dec 2026; "TCF" in names like `/tcf` and `TCF_*` is now just an internal label for Chairline admin). Status: approved for build. First version 23 Nov 2026; **bookings and TV pairing added 30 Nov 2026**.
Demo shop for all development: **Northgate Barbers (Concept)**, slug `northgate`. Always labelled "Concept" anywhere public.

---

## 1. What Chairline is

One live line for a barbershop that takes **walk-ins and bookings together**. Guests either take a place in the line from their phone (scan the QR code or open the shop's link, leave, get one text when they're nearly up) or book a time with a barber. Bookings hold their time on the barber's chair, and walk-ins are fitted around them, so every wait shown is real. Barbers run everything from one board on a tablet or phone. A TV in the shop shows who's in the chair and who's next, booked or walked in. The owner controls branding, hours, barbers, services, booking rules and text usage.

The pitch in one line: **Keep your walk-ins. Take bookings. One line.**

No payments, no deposits and no guest accounts in v1.

---

## 2. Surfaces and routes

| Surface | Route | Who | Access |
|---|---|---|---|
| Join (walk-in) | `/s/{shop}` | Guest | Public |
| Ticket | `/s/{shop}/t/{token}` | Guest | Anyone with the token (random, 22+ chars) |
| Book a time | `/s/{shop}/book` | Guest | Public (only when the shop has bookings on) |
| Booking (manage) | `/s/{shop}/b/{token}` | Guest | Anyone with the token (random, 22+ chars) |
| Barber board | `/s/{shop}/board` | Staff | Shop PIN (6 digits), then a remembered device cookie (90 days) |
| Shop screen (optional) | `/tv` | A TV, tablet or old phone | Paired with a 6-character code (§5.1); backup: `/s/{shop}/tv/{displayKey}` |
| Poster and cards | `/s/{shop}/print` | Owner / Chairline admin | Public (shows only the join QR and link); §5.2 |
| Owner settings | `/admin` | Owner | Email + password |
| Privacy notice | `/s/{shop}/privacy` | Public | Public |
| Chairline admin (super-admin) | `/tcf` | Shadow only | Separate login; create shops, set plans, top up texts, see usage |

`{shop}` is a lowercase slug (`a-z0-9-`, 3–40 chars).

---

## 3. Guest flow

Walk-in ticket states: `waiting` → (`near`) → `called` → `seated` → `done`. Exits: `left` (guest gave up), `no_show` (barber marked), `expired` (shop closed with ticket open).
Booking states: `booked` → `called` → `seated` → `done`. Exits: `cancelled` (guest or staff cancelled), `no_show`, `expired`. A booking is a ticket with `booked_at` set.

### 3.1 Join (`/s/{shop}`)
- Header: shop mark + shop name, live chip `LIVE · {n} WAITING`.
- If the shop has bookings on, a two-option switch sits at the top: **Join the line** (shows "≈ {m} min") and **Book a time** (links to `/s/{shop}/book`). Join the line is selected. With bookings off, there's no switch and the page is walk-in only.
- Headline "Take your place." Sub: "No app, no account. One text when you're nearly up."
- **Barber picker**: a card per working barber who does the chosen service, plus "First free" (if the owner has it on). Each card shows that choice's live estimated wait (from §7.3, which already allows for bookings). "First free" is listed first. Barbers on break show their wait including the break. Barbers not working today are hidden.
- **Service list**: radio rows, name + usual duration (from settings). Choosing a service hides barbers who don't do it.
- **Name** (first name, 1–30 chars) and **Mobile** (UK mobile: strip spaces/dashes; valid if `^(\+44|0044|0)7\d{9}$`; store as E.164 `+447…`).
- Footer: summary "{barber} · {service}" and "≈ {time}" estimate; button **Take my place**; line "One text only, never marketing. Number deleted after 30 days. Privacy".
- Tapping the button with invalid input does not submit; it shows inline: "Add your first name and a UK mobile to hold your place."
- Join is refused (friendly message, no form) when: line paused ("{Shop} isn't taking online places right now. Walk-ins welcome."), shop closed ("We're closed. Opens {day} {time}."), or the new guest's estimated start would be after closing ("The list is full for today."). If bookings are on, each of these messages also shows **Book a time instead**.
- One active ticket per phone number per shop. Joining again returns the existing ticket.
- On success: redirect to the ticket URL. Set a cookie so revisiting `/s/{shop}` on the same phone shows "You're already in — view your ticket".

### 3.2 Ticket (`/s/{shop}/t/{token}`)
- Bone-coloured ticket card (see design): shop name, display number `NO. 0047` (per-shop daily counter, display only), big ordinal position (`4th` + "in line"), "IN THE CHAIR ≈ {h:mm} PM", stub with Barber / Service / Name.
- Progress bar: segments = position at join; filled = places moved up.
- Line: "{n} people ahead" / "You're next". "UPDATES BY ITSELF".
- Buttons: **Running late** (once per ticket: adds 10 minutes to the guest's earliest start; toast "Pushed back 10 minutes. Your place is safe."; button becomes "Late noted") and **Leave queue** (bottom sheet: "Give up your place?" → "Keep my place" / "Give it up" → status `left`, screen "Place released." with **Rejoin the queue**).
- Polls every 10 s. If the page is hidden, poll every 30 s; refresh immediately when it becomes visible.
- **Near state** (when the text is sent, §8): card headline becomes "Head back now." + "You're {ordinal} in line." Above the card, show the text that was sent (styled as a message preview).
- **Called state**: full-screen bone page "It's your turn." + "Chair {n} with {barber}" + countdown "PLACE HELD FOR 9:59" (hold length from settings, default 10 min). Buttons **I'm on my way** (sets `on_the_way=1`, board shows it; toast "{barber} knows you're on your way.") and **I can't make it** (same sheet as Leave).
- When the hold runs out, nothing is automatic: the board flags the ticket "HOLD EXPIRED" and the barber chooses Seat or No-show.
- Seated/done: "Enjoy the cut." Done: "Thanks for coming to {shop}." with an optional on-screen button to the shop's Google review link (owner setting). **Never** ask for a review by text.

### 3.3 Book a time (`/s/{shop}/book`)
One page, top to bottom, each section opening when the one above is chosen. Sticky footer shows the choice so far and the button.
1. **Barber** — a card per barber who takes bookings, with "Next free {day} {time}". Bookings always need a barber (no "First free" here).
2. **Service** — only services that barber does, with usual duration (that barber's learned average, rounded to 5 min).
3. **Day** — a horizontal strip: Today, then the next days up to the shop's "book ahead" limit (default 14 days). Closed days and days the barber doesn't work are greyed out.
4. **Time** — free start times from `availableSlots()` (§7.8), grouped Morning / Afternoon / Evening, 15-minute steps. Times inside the minimum notice (default 30 min) aren't shown. If a day is full: "{barber} is fully booked on {day}." plus the next day with space.
5. **Name** and **Mobile** — same rules as Join.
- Button: **Book {h:mm}** (for example "Book 3:40"). Footer line: "One reminder text an hour before. Never marketing. Number deleted 30 days after your visit."
- The server re-checks the slot when saving (two people can't get the same time; see §9). If it's gone: "That time's just gone. Here are the nearest free times." and the time list refreshes.
- One upcoming booking per phone number per shop. Booking again shows "You've already got {day} {time} with {barber}." with **View booking**.
- On success: redirect to the booking page.

### 3.4 Booking page (`/s/{shop}/b/{token}`)
- Bone card, same family as the ticket: "BOOKED", big time "3:40" + "PM", the day ("Saturday 28 November"), stub with Barber / Service / Name.
- Line: "We'll text you an hour before. Nothing else." Once the reminder has gone, show it above the card as a message preview (like the near text).
- If the barber is running 5+ minutes behind (from the engine's estimate for this booking), show `{BARBER} IS RUNNING ≈ {m} MIN BEHIND` on the card.
- Buttons: **Add to calendar** (downloads an `.ics` file; no account needed), **Running late** (shown from 15 min before the booked time; once; sets late to 10 min past the booked time; toast "{barber} knows you're running late."; button becomes "Late noted"), **Cancel booking** (sheet: "Cancel your booking?" / "Your time goes back on the list for someone else." / "Keep it" / "Cancel booking" → status `cancelled`, screen "Booking cancelled." with **Book another time**). To change a time, cancel and book again (v1).
- **I'm here** — shown from 15 min before the booked time until it's seated; sets `arrived_at`; the board shows `ARRIVED`. Staff can also tap Arrived on the board.
- Once called, seated or done, the page shows the same states as the ticket (§3.2): "It's your turn." with chair and barber, "Enjoy the cut.", "Thanks for coming to {shop}."
- Polls every 30 s until the day of the booking, then every 10 s from 1 hour before.

---

## 4. Barber board (`/s/{shop}/board`)

Tablet landscape first (1180×820 reference), must also work on a phone (stacked).

- Top bar: shop mark, name, status chip (`OPEN · {n} WAITING · ~{m} MIN` or amber `PAUSED · NOT TAKING NEW GUESTS`), **Pause list / Resume list**, **+ Add walk-in**, **+ Add booking** (when bookings are on), and a menu with **Screens** (§5.1).
- **Chair cards** (one per barber working today): `CHAIR {n}`, barber name, tag IN CHAIR / FREE / BREAK. Under the tag, if the barber has a booking still to come today: "Next booking {h:mm} · {guest}".
  - In chair: guest name · service, live timer (mm:ss since seated), **Finished**. If the cut is running into the next booking: amber "Running into {guest}'s {h:mm}".
  - Free: use `nextForChair()` with the shop context (§7.8). Three cases:
    - a booking is due → "Booked {h:mm}: {guest} · {service}" and **Call {guest}**;
    - a walk-in fits before the next booking (or there's no booking) → "Next for {barber}: {guest} · {service}" and **Call {guest}**;
    - nobody fits and the booked guest hasn't arrived → "Keeping free for {guest} · booked {h:mm}".
    - If nobody's waiting and nothing's booked: "Nobody waiting for {barber}".
  - **Call** sets that ticket to `called`, assigns this chair, starts the hold.
  - Break: "On break · back {time}" and **Back in the chair**. Barbers can start a break from a chair menu (15 / 30 / 45 min or custom). If a break would cover a booking, warn first: "{guest} is booked at {h:mm}. Start the break anyway?"
- **Booked strip** (above the walk-in list, when bookings are on): one row per booking from now to 3 hours ahead (and any earlier ones not yet seated): time, guest name, barber, service, status chip, **Arrived** (becomes **Seat** once they've arrived) and **No-show**. Tap the strip header to see the full day.
  - Booking chips: `BOOKED`, `REMINDED` (reminder text sent), `ARRIVED`, `DUE` (from 5 min before), `LATE +10` (guest pressed Running late), `NOT ARRIVED +{m}` (more than 10 min past the booked time with no arrival; `isBookingOverdue()`), `CALLED` (with hold countdown).
  - **No-show** on a booking: status `no_show`; toast with **Undo** for 4 s.
- **The line** (walk-ins): one row per open walk-in ticket in queue order: `NO.` (01, 02…), guest name, source ("Joined from home" / "Walked in"), service, barber choice, waited (minutes), status chip, **Seat** and **No-show**.
  - Status chips: `TEXTED` (near text sent, guest away), `ON THE WAY`, `IN SHOP` (walk-ins), `AWAY` (remote, not yet texted), `CALLED` (with hold countdown), `HOLD EXPIRED`, `LATE +10`.
- **Seat** a row: put the guest in a free, non-break chair matching their choice and service, using `seatTarget()` (a walk-in prefers a chair whose booking isn't due). If seating a walk-in would run into that chair's next booking (`runsIntoBooking()`), ask first with a toast: "{barber} has {guest} booked at {h:mm}." and a **Seat anyway** button. If none: toast "{barber}'s chair isn't free yet." / "No free chair yet." Seating records `seated_at` and the chair.
- **Finished** a chair: ticket → `done`, records `finished_at`, updates that barber's average for that service (§7.2), toast "{guest} finished · {m} min. Average updated."
- **No-show**: ticket → `no_show`; toast with **Undo** for 4 s (restores status and position).
- **Add walk-in** (side panel): name (optional; default "Walk-in {n}"), service, barber choice. No phone. Added to the back.
- **Add booking** (side panel, for phone and in-person bookings): barber, service, day, time (same `availableSlots()`), name, mobile (optional — no mobile means no reminder text).
- Staff can drag to reorder the walk-in list (v1 optional — only if time allows; otherwise "Move up / Move down" in a row menu). Bookings are never reordered; they move only by changing the time (cancel and re-add in v1).
- Board optimistic-updates on tap, then confirms with the server; on conflict it re-fetches and shows "Updated by another device."

---

## 5. Shop screen (`/tv`) — optional

A screen is optional: salons with only phones use the poster and cards (§5.2) instead. Any screen works: a TV (1920×1080 target; the design is 1600×900, scaled proportionally), or a tablet or old phone stood upright, which gets a stacked layout (900 wide, 780 on a phone; as tall as the screen allows, 1300–2000; QR panel along the bottom). Phones and tablets are asked to keep the screen on (Screen Wake Lock). Dark.
- Left: shop mark + name, "Wait if you join now: {m} minutes". "In the chair": each chair with barber and guest **first name only** (or "{guest}, you're up" in the accent when called; "Back {time}" on break). "Up next": the next 6 guests by estimated start, walk-ins and bookings together. Walk-ins show "≈ {m} min"; bookings show their time ("3:40") and a small `BOOKED` tag.
- Right: bone panel "Don't wait here. Take your place from anywhere." + the shop's QR code (generated server-side as SVG, pointing to `/s/{shop}?src=tv`) + "Scan, go about your day. We text you when you're nearly up." If bookings are on, the first line becomes "Scan to join the line, or book a time." (the QR opens the Join page, which has the Book a time switch). Booked rows in "Up next" have a thin accent rule on the left.
- Polls every 10 s. Must run unattended for 12+ hours (no memory growth; reload itself once a night).
- Privacy: first names only, never phone numbers, never surnames.

### 5.1 Pairing a screen (no typing on the screen beyond one address)
1. On the screen's web browser (smart TV, Fire TV Stick, Android TV box, a computer plugged into the TV, or a tablet or old phone), open `{domain}/tv`.
2. An unpaired screen shows "Pair this screen.", three numbered steps, and a 6-character code in very large Geist Mono (for example `K7P 2QD`) on a bone panel with a countdown line. The code changes every 10 minutes. No shop branding until it's paired.
3. On the board (or owner settings), **Screens → Add a screen**: enter the code and a name ("Front window"). The board shows "Paired. Look at the screen."
4. Within 3 seconds the screen switches to the shop display. It stays paired after power cuts and restarts.
- Settings and the board list paired screens (name, last seen). **Remove** sends that screen back to the pairing code.
- Backup for TVs whose browser forgets everything on restart: owner settings show a secret TV link (`/s/{shop}/tv/{displayKey}`) that can be bookmarked; **Rotate** makes a new one.

---

### 5.2 Poster and cards (`/s/{shop}/print`)

What a salon puts up so clients can see the wait and join, with or without a screen. Two A4 pages, printed at 100%, on white (to save ink) with design/Card's double ink frame and the salon's accent darkened for paper:
- **Page 1, door or window poster:** mark, salon name, "See the wait." / *"Take your place from anywhere."*, a large QR (`/api/s/{shop}/qr.svg?src=print`, which opens the Join page with its live waits), "Point your phone camera here", the three steps (Scan the code · Add your name · Come back when we text), "Want a set time? Scan, then tap Book a time." when bookings are on, and the short link (`{domain}/s/{shop}`) for anyone whose camera won't scan.
- **Page 2, four A6 desk cards** with dashed cut lines: design/Card's layout, "Skip the wait." (barbers: "Skip the bench.").
- Linked from owner settings › Board & print and from Chairline admin (Print).

## 6. Owner settings (`/admin`)

Sections (design numbers them I–VIII):
1. **Identity**: shop name, mark (upload PNG/SVG ≤ 500 KB, or use the first letter), house colour (4 presets + custom hex), Google review link (optional).
2. **Hours**: per day open/close or closed; holiday closures (date list).
3. **Texts**: plan name, allowance, used this month (resets on the 1st, UK time), bar; buttons **Add 200 · £15** and **Move to Pro** (v1: these send Chairline a request / open WhatsApp link — no in-app payment).
4. **Chairs & services**: barbers (name, chair number, working days, active, **takes bookings** on/off, **services they do** — tick list, all ticked by default); services (name, default minutes); per-barber per-service learned averages (read-only, with "reset to default").
5. **Bookings**: bookings on/off (default on); **First free** on the join page on/off (default on); how far ahead guests can book (7 / 14 / 28 days, default 14); minimum notice (none / 15 / 30 / 60 / 120 min, default 30); last booking time (default: the latest start that finishes by closing). Time steps are fixed at 15 min in v1.
6. **Guest data**: retention (fixed 30 days in v1, shown read-only), privacy notice on (always), promotional texts: Never (read-only statement), texts per guest: One.
7. **Screens** (optional: a TV, a tablet or an old phone): paired list (name, last seen), Add a screen (enter the screen's code), Remove, backup screen link with Copy and Rotate.
8. **Board & print**: board PIN (change), hold length for a called guest (5/10/15 min), **Poster and cards** (opens §5.2 to print), shop QR code (download SVG/PNG for print).

---

## 7. Line logic (`src/queue/`) — test this heavily

### 7.1 Ordering
Open walk-in tickets (`waiting`, `near`, `called`) ordered by `joined_at`, then by manual `sort_override` if staff moved someone. Remote guests and in-shop walk-ins share one numbered list. Bookings are never in this list; they keep their booked time.

### 7.2 Learned service times
`avg[barber][service]` starts at the service's default minutes. On each Finished: `new = round(0.7 * old + 0.3 * actual)`, where `actual = (finished_at − seated_at)` in minutes, clamped 5–120. Ignore cuts shorter than 3 min (mis-taps). Bookings and walk-ins both update the average.

### 7.3 Wait estimates (one function, used everywhere)
Simulate the next few hours:
1. For each working chair compute `free_at`: if in chair → `seated_at + avg[barber][service]` (never earlier than now + 2 min); if on break → `break_until`; if free → now.
2. Called guests (walk-in or booked) are placed on their called chair first.
3. Each upcoming booking reserves its barber's chair from its booked time (or later, if the guest is running late).
4. Then run a **chair-driven** simulation: repeatedly take the working chair with the earliest `free_at` that has a guest left (an eligible walk-in, or a booking). Eligible walk-in = the barber does their service **and** they chose that barber, chose "First free", or chose a barber who isn't working today or doesn't do that service. The chair takes the first ready walk-in in queue order whose cut will **finish by the chair's next booking**; if none fits, the next booking; if there's no booking, the first ready walk-in, or the one who'll be ready soonest. `start = max(free_at, ready time)` (for a booking, `max(free_at, booked time)`); then `free_at = start + avg[barber][service]`.
5. Each walk-in's ETA = its `start`; position = its index in the walk-in list (1-based). Each booking's estimate = its likely start (later than booked if the chair is running behind; shown to staff on the board).
6. Join-page estimates: run the same simulation with a new walk-in at the back for each barber choice that does the chosen service.
7. Round displayed waits up to the nearest 5 minutes; display times as h:mm (UK time, 12-hour, "PM" on the ticket).
**Already implemented and tested in `src/queue/engine.ts` (`estimateQueue`, `joinEstimates`).**

### 7.4 Late
Running late sets `late_until`, once per ticket. Walk-in: time pressed + 10 min; they keep their number, and while they're not back yet the simulation seats people behind them first. Booking: 10 min past the booked time (or past now, if later); a short walk-in can use the gap. (`applyLate`.)

### 7.5 Near text trigger (checked on every queue change and every cron run)
Walk-ins: send the near text once per ticket when the guest is **2nd in line or closer** for their barber choice, **or** their ETA is within 15 minutes — whichever comes first — and only if: ticket is remote (has a phone), not already texted, shop has allowance left, shop is open. Mark `near_sent_at`. In-shop walk-ins never get texts.
Bookings: send the reminder once, in the last 60 minutes before the booked time (straight away if the booking was made less than an hour ahead), if there's a phone and allowance left — even before opening time. Uses the same `near_sent_at` column, so it's still one text per ticket. (`shouldSendNear`.)

### 7.6 Called and hold
Calling is always a barber tap in v1 ("Call {guest}" on a free chair) — never automatic. Calling sets `called_at` and the chair; the hold length comes from settings. Hold expiry only flags the board; the barber decides Seat or No-show.

### 7.7 End of day
At closing + 60 min, open tickets and bookings not yet seated → `expired`. Guests see "We've closed for today."

### 7.8 Bookings
- A booking always has a barber (`barber_pref`) and a booked start time (`booked_at`). Its length is that barber's learned average for the service.
- Free times: `availableSlots()` — 15-minute steps from opening, after the minimum notice, finishing by the last booking time, and not overlapping another booking for the same barber (`booked`, `called` or `seated`). Cancelled bookings free their time. Walk-ins never block a booking time; they're fitted around bookings by §7.3.
- Who's next on a free chair: `nextForChair(barber, tickets, ctx)` — a booking due within 5 minutes first; otherwise the first walk-in whose cut fits before the next booking; otherwise the booking if the guest has arrived; otherwise nobody (keep the chair free).
- Not arrived: `isBookingOverdue()` is true 10 minutes after the booked (or late) time with no arrival. The board flags it; staff choose No-show or keep waiting. Nothing is automatic.
- Barber ↔ service: a barber with a service list only gets those services, for walk-ins and bookings (`offers()`).

---

## 8. SMS

- Adapter interface `send({to, from, body, shopId, ticketId}) → {ok, providerId, cost?}`. Implement Twilio first. Keys in secrets.
- Sender ID: the shop's short name (max 11 chars, letters/numbers) if the provider and UK rules allow it for this use; otherwise a Chairline number. See §15 and record each shop's outcome in `DECISIONS.md`.
- Bodies (exact, one segment, ≤ 160 chars, GSM characters only):
  - Walk-in near text: `{Name}, you're nearly up at {Shop}. Head back now - we'll hold your place for {hold} min. {shortlink}` (`nearTextBody()`)
  - Booking reminder: `{Name}, see you at {Shop} at {time} with {Barber}. Running late or can't make it? {shortlink}` (`bookingReminderBody()`; `{time}` like `3:40pm`)
  - `{shortlink}` = `{domain}/t/{shortcode}` redirecting to the ticket or booking page.
- No other texts in v1 — no booking confirmation text (the confirmation is the booking page and the calendar file). No marketing ever. No review requests.
- Every send writes `text_log` (shop, ticket, provider id, status, created_at). Count against the shop's monthly allowance (sent attempts that the provider accepted).
- If the allowance is used up: don't send; the ticket/booking page still works; board shows `NO TEXT – ALLOWANCE USED`; owner settings show a top-up prompt.

---

## 9. Data model (D1 / SQLite)

```sql
CREATE TABLE shops (
  id TEXT PRIMARY KEY, slug TEXT UNIQUE NOT NULL, name TEXT NOT NULL, short_name TEXT,
  colour TEXT DEFAULT '#C9A96E', mark_url TEXT, review_url TEXT,
  plan TEXT DEFAULT 'starter', text_allowance INTEGER DEFAULT 200, text_topup INTEGER DEFAULT 0,
  hold_minutes INTEGER DEFAULT 10, paused INTEGER DEFAULT 0,
  bookings_on INTEGER DEFAULT 1, first_free_on INTEGER DEFAULT 1,
  book_days_ahead INTEGER DEFAULT 14, book_notice_minutes INTEGER DEFAULT 30, last_booking TEXT, -- "HH:MM" or NULL
  board_pin_hash TEXT, display_key TEXT NOT NULL, timezone TEXT DEFAULT 'Europe/London',
  is_concept INTEGER DEFAULT 0, created_at TEXT NOT NULL
);
CREATE TABLE owners (id TEXT PRIMARY KEY, shop_id TEXT NOT NULL REFERENCES shops(id), email TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE hours (shop_id TEXT NOT NULL, weekday INTEGER NOT NULL, opens TEXT, closes TEXT, PRIMARY KEY (shop_id, weekday));
CREATE TABLE closures (shop_id TEXT NOT NULL, date TEXT NOT NULL, PRIMARY KEY (shop_id, date));
CREATE TABLE barbers (
  id TEXT PRIMARY KEY, shop_id TEXT NOT NULL, name TEXT NOT NULL, chair INTEGER NOT NULL,
  working_days TEXT DEFAULT '1111110', active INTEGER DEFAULT 1, break_until TEXT,
  takes_bookings INTEGER DEFAULT 1, services TEXT -- JSON array of service ids; NULL = all services
);
CREATE TABLE services (id TEXT PRIMARY KEY, shop_id TEXT NOT NULL, name TEXT NOT NULL, default_minutes INTEGER NOT NULL, sort INTEGER DEFAULT 0, active INTEGER DEFAULT 1);
CREATE TABLE averages (shop_id TEXT NOT NULL, barber_id TEXT NOT NULL, service_id TEXT NOT NULL, minutes INTEGER NOT NULL, PRIMARY KEY (barber_id, service_id));
CREATE TABLE tickets (
  id TEXT PRIMARY KEY, shop_id TEXT NOT NULL, token TEXT UNIQUE NOT NULL, shortcode TEXT UNIQUE,
  display_no INTEGER NOT NULL, day TEXT NOT NULL,  -- for bookings: the booked day
  name TEXT NOT NULL, phone TEXT, source TEXT NOT NULL CHECK (source IN ('remote','walkin')),
  service_id TEXT NOT NULL, barber_pref TEXT,  -- barber id, or NULL for First free (bookings always have one)
  status TEXT NOT NULL, late_until TEXT, on_the_way INTEGER DEFAULT 0, sort_override REAL,
  joined_at TEXT NOT NULL, near_sent_at TEXT, called_at TEXT, seated_at TEXT, finished_at TEXT, closed_at TEXT,
  chair_barber_id TEXT,
  booked_at TEXT, booked_end TEXT, arrived_at TEXT, added_by TEXT CHECK (added_by IN ('guest','staff'))
);
CREATE INDEX tickets_open ON tickets(shop_id, status, joined_at);
CREATE INDEX tickets_booked ON tickets(shop_id, barber_pref, booked_at) WHERE booked_at IS NOT NULL;
CREATE TABLE screens (id TEXT PRIMARY KEY, shop_id TEXT NOT NULL, name TEXT NOT NULL, token_hash TEXT UNIQUE NOT NULL, paired_at TEXT NOT NULL, last_seen_at TEXT);
CREATE TABLE pair_codes (code TEXT PRIMARY KEY, nonce_hash TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL, screen_id TEXT); -- screen_id set when claimed
CREATE TABLE text_log (id TEXT PRIMARY KEY, shop_id TEXT NOT NULL, ticket_id TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('near','reminder')), provider_id TEXT, status TEXT, created_at TEXT NOT NULL);
CREATE TABLE events (id TEXT PRIMARY KEY, shop_id TEXT NOT NULL, ticket_id TEXT, type TEXT NOT NULL, data TEXT, created_at TEXT NOT NULL); -- audit + undo
CREATE TABLE rate_limits (key TEXT PRIMARY KEY, count INTEGER NOT NULL, window_start TEXT NOT NULL);
```

- A booking's `source` is `remote` when it has a mobile (it gets the reminder) and `walkin` when staff added it without one (no text). `shouldSendNear()` relies on this.
- **No double bookings.** Save a booking with a single conditional insert (`INSERT … SELECT … WHERE NOT EXISTS (an overlapping booked/called/seated booking for that barber)`), using `booked_end` (= `booked_at` + that barber's average at the time of booking). If no row was inserted, the slot was taken: return 409 and the nearest free times.
- Retention cron: `UPDATE tickets SET phone = NULL WHERE closed_at < now − 30 days`. Bookings count as closed when done, cancelled, no-show or expired. Delete `text_log` rows' content older than 30 days except counts needed for the current month. Delete used or expired `pair_codes` after 1 day.

---

## 10. API (JSON, all shop-scoped)

Guest: `GET /api/s/{shop}/public` (shop info, live counts, per-choice estimates, whether bookings are on) · `POST /api/s/{shop}/tickets` · `GET /api/t/{token}` · `POST /api/t/{token}/late` · `POST /api/t/{token}/leave` · `POST /api/t/{token}/on-the-way`.
Bookings: `GET /api/s/{shop}/book` (barbers who take bookings, their services, open days) · `GET /api/s/{shop}/slots?barber=&service=&date=YYYY-MM-DD` · `POST /api/s/{shop}/bookings` · `GET /api/b/{token}` · `GET /api/b/{token}/ics` · `POST /api/b/{token}/late` · `POST /api/b/{token}/here` · `POST /api/b/{token}/cancel`.
Board (PIN cookie): `GET /api/s/{shop}/board` · `POST …/tickets/{id}/seat` · `…/call` · `…/no-show` · `…/undo` · `…/move` · `…/arrived` · `…/cancel` · `POST …/walkins` · `POST …/bookings` · `POST …/chairs/{barberId}/finish` · `…/break` · `…/back` · `POST …/pause` · `…/resume` · `GET …/screens` · `POST …/screens/claim` (code + name) · `DELETE …/screens/{id}`.
TV: `POST /api/tv/pair` (unpaired screen gets a code + secret nonce) · `GET /api/tv/pair/{code}?nonce=` (poll every 3 s; once claimed, returns the screen token once) · `GET /api/tv` (screen token in cookie or `Authorization` header) · backup `GET /api/s/{shop}/tv/{displayKey}`.
Owner (session): CRUD for shop settings (including booking settings), hours, closures, barbers (including services and takes-bookings), services, screens; `GET …/usage`.
Chairline admin: create shop, set plan/allowance, add top-up, view all shops' usage.

Every write: validate input, check shop scope, write an `events` row.

---

## 11. Security, privacy, abuse

- Passwords: PBKDF2-SHA256 via WebCrypto, 210k iterations, per-user salt. Sessions: signed, HttpOnly, Secure, SameSite=Lax cookies.
- Board PIN: 6 digits, hashed; lock for 15 min after 5 wrong tries per device/IP.
- Ticket and booking tokens: 22+ random URL-safe chars. Display numbers are not secrets.
- **TV pairing:** codes are 6 characters from `ABCDEFGHJKMNPQRSTUVWXYZ23456789` (no 0/O/1/I/L), valid 10 minutes, single use. The code alone never gives access: only the screen that asked for it (holding the secret nonce) receives the screen token. Claiming needs the board PIN cookie or an owner session; 10 wrong codes per shop per 10 minutes locks claiming for 15 minutes. Screen token: 32 random bytes, stored hashed, kept in a Secure HttpOnly cookie (about 400 days, the browser maximum) and in `localStorage` as a backup; it can only read that shop's TV data. Removing a screen revokes it at once.
- Rate limits: joins — 5 per 10 min per IP per shop; 3 per day per phone per shop. Bookings — 5 per 10 min per IP per shop; 3 attempts per day per phone per shop; one upcoming booking per phone per shop. Slot lookups — 60 per 10 min per IP. Ticket and booking polling — 1 per 5 s per token.
- Input: names stripped of URLs and HTML; max lengths enforced.
- CORS: same-origin only. CSP headers set. No third-party scripts except Google Fonts CSS.
- Privacy notice page per shop (draft text in §13 — must be reviewed by a professional before launch).
- Concept shops (`is_concept=1`) show "Concept" on every surface and never send real texts unless a test phone allowlist matches.

---

## 12. Phases (finish each before the next)

| Phase | Build | Done when |
|---|---|---|
| 0 | Repo, Wrangler, D1, migrations, seed `northgate` concept shop (3 barbers, 3 services, hours, 4 sample bookings for today) | `wrangler dev` runs; seed loads; README explains setup |
| 1 | Wire in the line engine `src/queue/` (already built, bookings included) + a D1 data layer | All engine tests pass; data-layer tests with the seed pass |
| 2 | Guest pages: Join, Ticket (all states), Book a time, Booking page (all states, `.ics`) | On an iPhone 11 in Safari: join in < 20 s; book in < 45 s; two phones can't book the same time; ticket updates within 10 s of a board action |
| 3 | Barber board + PIN, with the booked strip, Arrived, Add booking | Every action in §4 works; two devices stay in sync; walk-ins are never seated into a booked time without a warning |
| 4 | TV display + QR + pairing | A screen pairs with a code in under a minute and stays paired after a restart; runs 12 h unattended; first names only; bookings shown with their time |
| 5 | Owner settings (incl. Bookings, services per barber, TV screens) + Chairline admin | Owner can rebrand, edit hours/barbers/services and booking rules; Shadow can create a second shop |
| 6 | SMS (near text + booking reminder) + allowance + retention cron | Both texts received on a real phone; one text per ticket; cap stops sends; phone numbers nulled after 30 days (tested with a fake clock) |
| 7 | Hardening + `REVIEW.md` | Tenant isolation test (two shops) passes; rate limits and pairing lockout tested; double-booking race tested; Lighthouse mobile ≥ 90; review file written. **Stop for Claude review before deploying live.** |

---

## 13. Copy (exact strings)

- Join switch: "Join the line" / "Book a time".
- Join headline: "Take your place." Sub: "No app, no account. One text when you're nearly up."
- Join footer: "One text only, never marketing. Number deleted after 30 days."
- Invalid: "Add your first name and a UK mobile to hold your place."
- Ticket helper: "Lock your phone and go about your day. We'll text you when you're nearly up."
- Late toast: "Pushed back 10 minutes. Your place is safe."
- Leave sheet: "Give up your place?" / "Everyone behind you moves up. If you rejoin, you'll go to the back." / "Keep my place" / "Give it up"
- Released: "Place released." / "Thanks for letting us know. The next person has moved up." / "Rejoin the queue"
- Called: "It's your turn." / "Chair {n} with {barber}" / "PLACE HELD FOR" / "I'm on my way" / "I can't make it"
- Book headline: "Book a time." Sub: "Pick your barber, then a time that suits you."
- Book footer: "One reminder text an hour before. Never marketing. Number deleted 30 days after your visit."
- Slot gone: "That time's just gone. Here are the nearest free times."
- Fully booked: "{barber} is fully booked on {day}."
- Booking page: "BOOKED" / "We'll text you an hour before. Nothing else." / "Add to calendar" / "Running late" / "I'm here" / "Cancel booking"
- Booking late toast: "{barber} knows you're running late." · I'm here toast: "{barber} knows you're here."
- Before the 15-minute window: "From {h:mm} you can tell us you're here, or running late."
- Invalid (booking): "Add your first name and a UK mobile to hold your booking."
- Barber picker note: "Bookings are with a named barber. For whoever's free first, join the line."
- Service note when a barber doesn't do a service: "{barber} doesn't do {service, lower case}. {others} do."
- Cancel sheet: "Cancel your booking?" / "Your time goes back on the list for someone else." / "Keep it" / "Cancel booking"
- Cancelled: "Booking cancelled." / "Thanks for letting us know. Your time is free for someone else." / "Book another time"
- Board empty: "The list is clear."
- Board keep-free: "Keeping free for {guest} · booked {h:mm}"
- TV panel: "Don't wait here." / "Take your place from anywhere." / "Scan, go about your day. We text you when you're nearly up." (bookings on: "Scan to join the line, or book a time. We text you when you're nearly up.")
- TV "Up next" header: "Up next" / "Walk-ins and bookings, one line"
- TV pairing: "Pair this screen." / "On the staff board, tap Screens." / "Tap Add a screen and type this code." / "This screen switches to your shop by itself." / "YOUR CODE" / "NEW CODE IN {m:ss}" / "The code changes every 10 minutes. Once it's paired, this screen remembers the shop, even after it's switched off."
- Board, after pairing: "Paired. Look at the screen."

**Privacy notice — DRAFT, must be checked by a professional before launch:**
"{Shop} uses Chairline, provided by {operator name} trading as shdw.studios, to run its queue and bookings. When you join the line or book, we collect your first name and mobile number so we can hold your place or your booking and send you one text: when you're nearly up, or an hour before your booking. We don't send marketing. Your number is deleted 30 days after your visit. {Shop} is responsible for your information; {operator name} processes it on {Shop}'s behalf. Questions or requests: {shop contact}."

---

## 14. Not in v1 (do not build)

Payments, deposits or card-on-file for no-shows, repeat/recurring bookings, changing a booking without cancelling, waiting lists for full days, booking more than one service in one go, Reserve with Google / Instagram booking buttons, loyalty, multi-location owners, guest accounts, review texts, marketing texts, native apps, hardware management, ads on the TV. See `docs/ROADMAP.md`.

---

## 15. Checks done on 25 Nov 2026 (build to these)

**Hosting budget (Cloudflare).** Workers Free allows 100,000 requests a day; static assets are free and unlimited. Workers Paid is $5/month with 10 million requests a month included. D1 Free allows 5 million rows read a day.
- Serve every page, CSS, JS and font file as **static assets**. Only `/api/*` runs Worker code.
- Polling budget per shop (10-hour day): board every 5 s ≈ 7,200 requests; TV every 10 s ≈ 3,600; guest tickets ≈ 2,400 (iPhones pause the page when locked); joins, bookings, slot lookups and other calls ≈ 800. That's about **14,000 API requests per shop per day**, so the free tier covers about **7 busy shops**.
- Keep every API query indexed and small (one board poll should read under 100 rows; a slot lookup reads one barber's bookings for one day).
- **Plan:** stay on Free for the build and the demo. Switch to Workers Paid ($5/month) before the 5th live shop, or as soon as daily requests pass 60,000. Show daily request counts in the Chairline admin.

**Texts (Twilio, UK).** Twilio's UK guidance recommends an alphanumeric sender ID for one-way messages. UK alphanumeric IDs are "dynamic" (no pre-registration), **except** names on the MEF protected list, which need a Letter of Authorisation. Guests can't reply to an alphanumeric sender, which suits one-way service texts (the reminder points to the booking page for changes).
- Use a Twilio Messaging Service. Sender ID = the shop's short name (≤ 11 letters/numbers). If a shop's name is refused or protected, fall back to "Chairline" or a Twilio number. Record the outcome per shop.

**Time zone.** Shop hours and bookings are UK local time, and the clocks change (GMT/BST). Cron Triggers run in UTC. Always convert using `Europe/London` (store hours as local "HH:MM", compute each day's open/close and slot times with the time zone). Test both sides of a clock change, including a booking made in October for a day in November.

**iPhone behaviour.** Safari pauses pages when the phone is locked or the tab is in the background. On `visibilitychange` back to visible, fetch immediately. The text message is the real alert; the live page is the backup.

**Address.** Chairline runs under shdw.studios. If a domain the owner keeps (for example shdw.studios, or tcfcore.com while it is kept) has its DNS on Cloudflare, use a `chairline.` subdomain of it (free on the Worker, no new domain to buy). If not, use the free `*.workers.dev` address for the demo and decide on the domain before the first live shop. The TV pairing address (`{domain}/tv`) must be short enough to type with a TV remote.

**Phase 1 is already done.** `src/queue/engine.ts` + `src/queue/engine.test.ts` (43 tests, all passing, bookings included; run with `node --experimental-strip-types --test src/queue/engine.test.ts` on Node 22+). Keep its behaviour. You may move the tests to Vitest, but every existing test must still pass, and the API and pages must call these functions rather than re-implementing the maths.
