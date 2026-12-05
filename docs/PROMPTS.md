# Prompts to paste into Claude Code — one phase at a time

Paste **one** prompt, let it finish, check the result, then paste the next. Don't paste them all at once.

---

## Prompt 0 — Set up

```
Read CLAUDE.md, docs/BUILD_SPEC.md (including §15, the checks) and docs/DESIGN_SYSTEM.md in full, look through the design/ folder, and look at src/queue/ (already built).
Then do Phase 0 from BUILD_SPEC §12: set up a Cloudflare Workers + D1 project (TypeScript, Hono, pages served as static assets), write the migrations from §9, and a seed for the Concept shop "Northgate Barbers" (slug northgate): barbers Dan (chair 1), Kofi (chair 2), Reece (chair 3); services Skin fade 30, Haircut 25, Beard trim 15; open Mon–Fri 9–19, Sat 8:30–18, Sun 10–16; bookings on, First free on; and 4 sample bookings for today spread across the barbers (relative to the current time, so the demo always has some upcoming).
Write a README with exact setup steps for someone who has a Cloudflare account and a GitHub account but isn't a developer.
Before you start, list anything you need from me (accounts, names, decisions). Stop at the end of Phase 0 and tell me how to run it.
```

## Prompt 1 — Wire in the line engine (already built, bookings included)

```
The line engine for Phase 1 is already written and tested, walk-ins and bookings together: src/queue/engine.ts and src/queue/engine.test.ts (43 tests). Run the tests and show me they pass. Add them to the project's test command (move them to Vitest if you prefer, but keep every test). Then add a thin data layer that loads a shop's barbers (with their services), services, averages, open tickets and today's bookings from D1 and calls estimateQueue / joinEstimates / shouldSendNear / seatTarget / nextForChair / runsIntoBooking / availableSlots / isBookingOverdue. Add tests for that layer with the Northgate seed data, including saving a booking with the conditional insert from BUILD_SPEC §9 so two bookings can't take the same time. Don't change the engine's behaviour without asking me first.
```

## Prompt 2 — Guest pages (join the line + book a time)

```
Do Phase 2: every guest page in BUILD_SPEC §3 — the Join page with the Join the line / Book a time switch, the Ticket page with every state (join, invalid input, paused/closed/full, ticket, near, called with hold countdown, leave sheet, released, seated, done), the Book a time page (§3.3) and the Booking page (§3.4: booked, add to calendar .ics, running late, I'm here, cancel sheet, cancelled, then the same called/seated/done states). Match design/Main.dc.html, design/Book.dc.html, design/Booked.dc.html and DESIGN_SYSTEM.md exactly — fonts, colours, spacing, wording from §13. Pages are static assets with a small script that calls /api for polling and actions. Test on an iPhone-sized viewport, and prove two browsers can't book the same time. Tell me the local URLs to try.
```

## Prompt 3 — Barber board

```
Do Phase 3: the barber board from BUILD_SPEC §4 with the PIN login. Every action must work: Seat, Call, Finished, No-show with 4-second Undo, Add walk-in panel, Add booking panel, the booked strip with Arrived and No-show, the "next booking" line and "Keeping free for" state on chair cards (from nextForChair), the break-over-a-booking warning, the Seat anyway warning when a walk-in would run into a booking (runsIntoBooking), Pause/Resume, breaks, Back in the chair. Match design/Board.dc.html. Optimistic updates, then confirm with the server. Prove two browser windows stay in sync.
```

## Prompt 4 — TV display

```
Do Phase 4: the TV display from BUILD_SPEC §5 with a server-generated QR code (SVG) pointing to the shop's join page, bookings shown with their time in "Up next", and TV pairing (§5.1): /tv shows a 6-character code, the board's TV screens → Add a screen claims it, and the TV switches over within 3 seconds and stays paired after a restart. Also the backup secret link. Match design/TV.dc.html and design/Pair.dc.html, scaled to 1920×1080. First names only. It must run for 12+ hours without slowing down and reload itself once a night. Follow the pairing security rules in §11.
```

## Prompt 5 — Owner settings and TCF admin

```
Do Phase 5: owner settings (BUILD_SPEC §6, including the Bookings section, services and takes-bookings per barber, and TV screens) with email and password login, and the TCF super-admin at /tcf so I can create a new shop, set its plan and allowance, and add top-ups. Match design/Admin.dc.html. Include downloads for the shop's QR code (SVG and PNG) for printing.
```

## Prompt 6 — Texts and data retention

```
Do Phase 6: the SMS adapter with Twilio (BUILD_SPEC §8), the near text and the booking reminder wired to shouldSendNear (one text per ticket, ever), monthly allowances and top-ups, the text_log, and the cron for 30-day phone-number deletion and end-of-day expiry. Concept shops only text numbers on a test allowlist. Tell me exactly which Twilio settings and secrets I need to add, and how to send myself a test text. Check whether a UK alphanumeric sender ID is allowed for this use and write the answer in DECISIONS.md.
```

## Prompt 7 — Hardening and review

```
Do Phase 7: tenant-isolation tests with two shops, rate limits, the TV pairing lockout, a double-booking race test (many booking requests for the same time at once — only one may succeed), security headers, a Lighthouse mobile check, and fixes. Then write REVIEW.md: what's built, what's untested, known risks, and the exact steps to deploy to Cloudflare with my own domain. Do NOT deploy yet. Stop there.
```

After Prompt 7: send REVIEW.md and the repo link to Claude for review before going live.
