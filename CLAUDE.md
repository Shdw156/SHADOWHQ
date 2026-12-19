# CLAUDE.md — Chairline (by shdw.studios)

You are building **Chairline**: one live line for barbershops that takes walk-ins and bookings together, sold and installed by Shadow, a sole trader trading as shdw.studios (TCF Firm Ltd until Dec 2026; "TCF" in internal names like `/tcf` now just means Chairline admin).
Read these files before writing any code, in this order:

1. `docs/BUILD_SPEC.md` — what to build, exactly. This is the source of truth.
2. `docs/DESIGN_SYSTEM.md` — fonts, colours, components. Match it exactly.
3. `design/` — the approved screen designs (source files from the design canvas). Use them as the visual and behavioural reference. Copy the look; do not copy their runtime code.

## This repo is Chairline only

- Work only inside this repository. Never read, change or reference any other repo (Shadow also runs a separate SHDW build at the same time). Using the trading name "shdw.studios" in Chairline's text is fine; the SHDW repo, build and Cloudflare resources stay off-limits.
- Name every Cloudflare resource with `chairline`: Worker `chairline`, D1 database `chairline-db`, KV/other bindings prefixed `chairline-`. Before creating anything in Cloudflare, list existing Workers and databases and confirm nothing with that name exists; never modify or delete a resource that doesn't start with `chairline`.
- Use a Cloudflare API token made just for Chairline (Workers + D1 permissions only), stored in the "Chairline" cloud environment or Wrangler secrets. Never ask for or use SHDW's tokens.

## Non-negotiables

- **One codebase, many shops.** Every row in the database belongs to a `shop_id`. No query runs without a shop scope. Test that two shops never see each other's data.
- **No app download for guests.** Everything is mobile web, works in iPhone Safari (iPhone 11 is the minimum test device) and Android Chrome.
- **Texts are service messages only.** Never add offers, promotions, links to reviews or marketing to any SMS. One text per ticket, maximum: the "nearly up" text for a walk-in, or the reminder an hour before a booking.
- **Bookings never double-book.** Save every booking with the conditional insert in `docs/BUILD_SPEC.md` §9, and test the race.
- **Privacy by default.** Guest phone numbers are deleted (nulled) 30 days after the ticket closes. Nothing else about the guest is kept beyond first name, service and timings.
- **Text allowance is enforced server-side.** When a shop's monthly allowance is used up, texts stop; the live page keeps working; the owner sees a top-up prompt.
- **Free hosting first.** Cloudflare Workers + D1 + Cron Triggers on the owner's Cloudflare account. Check current free-tier limits before choosing anything that might cost money, and tell the owner (Shadow) before adding any paid service.
- **Secrets never in code.** SMS keys, session secrets etc. go in Wrangler secrets. Never commit `.dev.vars`.
- **Build in phases** (see `docs/BUILD_SPEC.md` §12). Finish, test and demo each phase before starting the next. Do not skip ahead.
- **Ask before** adding a dependency over ~50 KB, adding any paid service, or changing the data model in a way the spec doesn't describe.

## Stack

- Cloudflare Workers (TypeScript), Hono for routing.
- D1 (SQLite) for data. Migrations in `/migrations`, numbered.
- Pages, CSS and JS served as **Workers static assets** (free and unlimited); only `/api/*` runs Worker code. Small vanilla TS for interactivity (no React needed). Pages must load fast on 4G.
- Polling for live updates (guest/TV every 10 s, board every 5 s) — no WebSockets in v1.
- Cron Trigger (every 15 min) for data retention and hold-expiry checks.
- SMS through a provider adapter (`src/sms/`), Twilio first, swappable.
- Fonts from Google Fonts: Instrument Serif, Geist, Geist Mono.

## Already built

- `src/queue/engine.ts` — the line engine for walk-ins and bookings (BUILD_SPEC §7, bookings in §7.8), with 43 passing tests in `src/queue/engine.test.ts`. Use it; don't rewrite the maths. Read BUILD_SPEC §15 (checks on hosting limits, texts, time zone, iPhone behaviour) before Phase 0.

## Working style

- Small commits with clear messages. Each phase ends with: tests passing, a short demo note in `CHANGELOG.md`, and a list of anything not done.
- Write tests for the line logic (`src/queue/`) — wait estimates, bookings and walk-ins fitting around them, free times, seating rules, late/leave, no-show undo, text triggers. These are the heart of the product.
- When the spec is unclear, choose the simplest option that matches the design and write the decision in `DECISIONS.md`.
- Before deploying anything live, stop and produce `REVIEW.md` (what was built, what's untested, known risks) so Shadow can have Claude review it.
