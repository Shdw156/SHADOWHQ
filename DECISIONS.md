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
