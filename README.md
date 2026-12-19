# Chairline

One live line for nail bars, hair salons and barbers: walk-ins and bookings together. By shdw.studios.

**Keep your walk-ins. Take bookings. One line.**

This repo holds the whole product: the guest pages (join the line, book a time, ticket, booking), the barber board, the shop TV, owner settings and Chairline admin (`/tcf`). It runs on Cloudflare Workers + D1 (free tier first).

- What to build, exactly: [`docs/BUILD_SPEC.md`](docs/BUILD_SPEC.md)
- How it looks: [`docs/DESIGN_SYSTEM.md`](docs/DESIGN_SYSTEM.md) and `design/`
- Decisions made during the build: [`DECISIONS.md`](DECISIONS.md)
- What changed in each phase: [`CHANGELOG.md`](CHANGELOG.md)
- Before going live: [`REVIEW.md`](REVIEW.md) (written at the end of Phase 7), then [`GO_LIVE.md`](GO_LIVE.md)
- The whole journey for Shadow, start to first paying shops: [`docs/Chairline-walkthrough.pdf`](docs/Chairline-walkthrough.pdf)

---

## Run it on your own computer (no developer experience needed)

You need a Mac or Windows computer. You don't need a Cloudflare account to try it locally.

### 1. Install Node.js (one time)

1. Go to **https://nodejs.org** and download the **LTS** version (22 or newer).
2. Open the downloaded file and click through the installer with the default options.
3. Open a terminal:
   - **Mac:** press `Cmd + Space`, type `Terminal`, press Enter.
   - **Windows:** press the Windows key, type `PowerShell`, press Enter.
4. Check it worked. Type this and press Enter:
   ```
   node --version
   ```
   You should see something like `v22.11.0`. If it says "not found", restart the computer and try again.

### 2. Download the code (one time)

1. On GitHub, open this repository, click the green **Code** button → **Download ZIP**.
2. Unzip it somewhere easy, for example your Desktop. You get a folder (for example `chairline-main`).
3. In the terminal, go into that folder. Type `cd ` (with a space), drag the folder onto the terminal window, then press Enter.

### 3. Set it up (one time, about 2 minutes)

Type these two commands, pressing Enter after each and waiting for it to finish:

```
npm install
npm run setup
```

`npm run setup` creates a private local settings file (`.dev.vars`, never uploaded anywhere), builds the database on your computer and loads the demo shop **Northgate Barbers (Concept)** with four bookings for today and a few people in the line.

### 4. Start it

```
npm run dev
```

Leave this terminal window open while you use Chairline. When it says `Ready on http://localhost:8787`, open these in your browser:

| What | Address | Login (local demo only) |
|---|---|---|
| Join page (guest) | http://localhost:8787/s/northgate | — |
| Book a time (guest) | http://localhost:8787/s/northgate/book | — |
| Barber board | http://localhost:8787/s/northgate/board | PIN `123456` |
| Shop screen (optional: TV, tablet or old phone) | http://localhost:8787/tv (pair it from the board: **Screens**) | — |
| Poster and cards | http://localhost:8787/s/northgate/print | — |
| Owner settings | http://localhost:8787/admin | `owner@northgate.test` / `northgate-demo` |
| Chairline admin | http://localhost:8787/tcf | `tcf@local.test` / `tcf-local-password` |

To stop it, click the terminal and press `Ctrl + C`.

**Tip — see it as a phone:** in Chrome, press `F12` (Windows) or `Cmd + Option + I` (Mac), then click the phone icon at the top left of the panel and choose **iPhone 12 Pro** or similar.

**Try it on your real phone:** your phone must be on the same Wi-Fi. Start with `npm run dev -- --ip 0.0.0.0` and open `http://<your computer's IP>:8787/s/northgate` on the phone.

### Reset the demo

Bookings are placed relative to the time you run the seed. To get fresh ones (and a fresh line):

```
npm run seed -- --line
```

(`npm run seed` on its own loads the shop and the four bookings, with an empty line.)

### Run the tests

```
npm test
```

All tests should pass (the line engine's 43 tests plus the database, API and security tests).

---

## How it's built

- **Cloudflare Workers** (TypeScript, [Hono](https://hono.dev)) for `/api/*` only. Every page, stylesheet and script is a **static asset** (free and unlimited on Cloudflare).
- **D1** (SQLite) for data. Tables are in `migrations/`. Every row belongs to a shop.
- **Cron Trigger** every 15 minutes: texts check, end-of-day expiry, deleting phone numbers after 30 days.
- **Texts** through `src/sms/` (Twilio first; swappable). Locally (`SMS_PROVIDER=fake`), texts are written to the terminal instead of sent. Northgate is a concept shop, so it only "texts" numbers on `TEST_PHONE_ALLOWLIST` in `.dev.vars` (e.g. `TEST_PHONE_ALLOWLIST=07700900111`); other numbers show `[text not sent]`.
- **Run the cron locally** (`npm run dev` starts with `--test-scheduled`):
  `curl -X POST 'http://localhost:8787/cdn-cgi/local/explorer/api/local/scheduled?worker=chairline' -H 'content-type: application/json' -d '{"cron":"*/15 * * * *"}'`
- The **line engine** (`src/queue/engine.ts`) does all the maths: wait estimates, bookings and walk-ins fitting around them, free times, who's next. Everything else calls it.

```
src/queue/      line engine (pure functions) + its 43 tests
src/lib/        time zones, crypto, formatting
src/data/       D1 data layer (loads a shop and calls the engine)
src/api/        API routes (guest, booking, board, TV, owner, Chairline admin in tcf.ts)
src/sms/        text adapter (Twilio + fake)
src/client/     small page scripts (TypeScript → public/js)
public/         the pages and CSS (static assets)
migrations/     database tables
scripts/        setup, seed, build, password hashing
test/           database and API tests (Vitest + local D1)
```

Going live: [`GO_LIVE.md`](GO_LIVE.md) is the plain-English guide (no terminal needed), and `REVIEW.md` §5 has the exact commands. **Don't deploy before the review.**
