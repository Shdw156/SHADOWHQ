# Chairline — review before going live

Chairline is built through all eight phases (0–7), and a first Claude code review has been done: its 7 findings are fixed and tested (DECISIONS.md, "Pre-launch review"). Two additions for the pilots since then: **pilot numbers** in Chairline admin and **text delivery reports** from Twilio (DECISIONS.md, "Pilot numbers and text delivery"). Going live no longer needs a terminal on Shadow's side (GO_LIVE.md, and DECISIONS.md "Going live without a terminal"). For selling to nail salons: each salon's own words (nail tech, desk), a type of business when creating a shop, deleting a salon in Chairline admin, a fuller privacy notice and an EU database (DECISIONS.md, "Salon wording…"). **Nothing has been deployed.** This file is for Shadow, and for a Claude review, before anything goes live. It covers what's built, how it was checked, what isn't checked yet, the known risks, and the exact steps to deploy.

---

## 1. What was built

| Phase | What | Where |
|---|---|---|
| 0 | Cloudflare Workers + D1 project, migrations, Northgate demo seed, README | `wrangler.jsonc`, `migrations/`, `src/seed.ts`, `scripts/` |
| 1 | The line engine wired to D1 (one round trip per shop), bookings saved with the §9 conditional insert | `src/queue/engine.ts` (unchanged maths), `src/data/` |
| 2 | Guest pages: Join, Ticket (every state), Book a time, Booking page (+ `.ics`), Privacy | `public/*.html`, `src/client/`, `src/api/guest.ts` |
| 3 | Barber board with PIN: chairs, booked strip, the line, warnings, undo | `src/api/board.ts`, `src/client/board.ts` |
| 4 | TV display, in-house QR code, pairing by code, backup link | `src/api/tv.ts`, `src/lib/qr.ts`, `src/client/tv.ts` |
| 5 | Owner settings (`/admin`) and Chairline admin (`/tcf`): create shops, plans, allowances, top-ups | `src/api/owner.ts`, `src/api/tcf.ts`, `src/client/admin.ts`, `src/client/tcf.ts` |
| 6 | Texts: Twilio adapter, the near text and booking reminder (one per ticket), allowance and top-ups; cron for end of day, 30-day number deletion and clean-up | `src/sms/`, `src/cron.ts` |
| 7 | Hardening: two-shop isolation, the shop-scope check, rate limits, double-booking race, headers, D1 read budget, Lighthouse | `test/hardening.test.ts`, `migrations/0004_bookings_index.sql` |

Every decision the spec left open is written down in `DECISIONS.md`. `CHANGELOG.md` has a demo note per phase.

**Stack, and what it costs:**
- Workers (only `/api/*` and `/t/*` run code). Every page, CSS and JS file is a static asset, which is free and unlimited.
- D1 for data, and a Cron Trigger every 15 minutes.
- No paid service has been added. The one new runtime cost is Twilio, about 4–4.5p per text.
- Dependencies are `hono` only (plus dev tools). The QR code and PNG writer are written in-house.

---

## 2. How it was checked

**224 automated tests**, all passing (`npm test`). They run on a real local D1 database (Miniflare), and the API tests use a fake clock.

| File | Tests | Covers |
|---|---|---|
| `src/queue/engine.test.ts` | 43 | The line engine: waits, bookings and walk-ins together, free times, seating, late/leave, no-show, text triggers. Unchanged from the kit. |
| `test/data.test.ts` | 18 | Data layer on the seed: estimates, slots, a 12-way booking race (one wins), both UK clock changes |
| `test/api.test.ts` | 23 | Guest API: every ticket state, booking, `.ics`, rate limits, polling limit, cross-site POSTs refused, headers |
| `test/board.test.ts` | 23 | Every board action, two devices at once, PIN lockout, warnings, undo |
| `test/tv.test.ts` | 19 | QR maths (checked against an independent decoder), single-use pairing codes, nonce, lockout, revoke, first names only, isolation |
| `test/owner.test.ts` | 20 | Owner settings, mark upload and SVG safety, QR downloads, Chairline admin creating a second shop |
| `test/texts.test.ts` | 23 | Exact text words; one text per ticket under a race; reminder timing across BST; allowance, top-ups, failed sends; concept shops; the Twilio request and fallback; end of day; 30-day deletion |
| `test/golive.test.ts` | 11 | The `/tcf` setup kit: its browser-made sign-in key and password code are accepted by the server; weak or mismatched passwords refused; a replaced code ends old sessions. The Going live checklist: admin sign-in only, no secret's value ever in the response, badly pasted Twilio values flagged |
| `test/salons.test.ts` | 9 | Each salon's words (nail tech and desk) on its pages, board, TV, server messages and settings; Northgate unchanged; unknown words refused; the type of business at creation; deleting a salon removes every row of it and nothing of another shop |
| `test/hardening.test.ts` | 17 | Two-shop isolation on every surface, "every query has a shop scope" scan, rate limits, API double-booking races, headers, fail-closed without a secret, cookie tampering, D1 read budget |

**Phase 7 "Done when":**
- **Tenant isolation (two shops):** `test/hardening.test.ts`. A second shop made through Chairline admin is used through its own pages. Then every board action, owner setting, guest route, TV link and text check is tried across the two shops; nothing leaks or changes. A source scan fails the build if any SQL on a shop table lacks `shop_id`. There are 7 listed exceptions, each with its reason: guest token lookup, owner-email uniqueness, the all-shop retention jobs.
- **Rate limits and lockouts:**
  - joins: per connection, and 3 a day per phone;
  - bookings: per connection, and per phone;
  - free-time lookups, TV pairing codes, polling;
  - lockouts: board PIN, owner login, admin login, TV claim per shop.
- **Double-booking race:**
  - the 12-way race in the data layer;
  - 10 phones at once through the API (exactly one wins);
  - overlapping times, with a guest and the board at once.
- **Lighthouse mobile ≥ 90:** on the guest pages against `wrangler dev`, Lighthouse 12, mobile, simulated slow 4G:

  | Page | Performance | Accessibility | Best practices |
  |---|---|---|---|
  | Join `/s/northgate` | 100 | 96 | 96 |
  | Ticket `/s/northgate/t/…` | 98 | 100 | 100 |
  | Book `/s/northgate/book` | 95 | 95 | 96 |
  | Booking `/s/northgate/b/…` | 96 | 94 | 100 |
  | Privacy | 100 | 100 | 100 |

  SEO scores 60 on purpose. Every page is `noindex`: they're private links reached by QR code, and demo shops shouldn't show up in search. Live on Cloudflare (compression, HTTP/2–3) should be the same or faster.
- **D1 read budget (§15):** checked with 90 days of history (9,000 tickets, 6,000 text log rows, 20,000 events) across two shops.
  - Rows read per request: board poll 42; ticket poll 35; booking poll 35; join page 34; free-time lookup 37; TV poll 34; one cron run 138.
  - This test caught the board reading 4,500 rows a poll, fixed with an index (`migrations/0004`). The 5 million rows a day free limit is far away.

**Checked by hand in a browser (Chromium):**
- all guest pages at iPhone size;
- board in two windows;
- TV pairing, plus a simulated 12-hour run (memory flat);
- owner settings at desktop and phone size;
- Chairline admin creating a shop;
- texts going through the fake provider in the local Worker;
- the board showing NO TEXT – ALLOWANCE USED.

---

## 3. Not yet checked (needs a person, a device or a key)

1. **A real iPhone 11 in Safari and Android Chrome.** Everything was checked in Chromium at phone size, not on real phones.
   - Check: join in under 20 s; book in under 45 s; lock the phone, unlock, and the ticket updates at once; the `.ics` opens in Calendar.
2. **Both texts on a real phone** (Phase 6 "Done when"). This needs a paid Twilio account and its keys. Steps are in §5. Tests cover the exact Twilio request, but no real text has been sent.
3. **Twilio's delivery reports for real.** The signature check follows Twilio's published method (full URL, then the POST fields sorted by name, HMAC-SHA1 with the Auth Token, Base64). It's tested against an independent HMAC, but not yet against a real Twilio request. Twilio's docs pages couldn't be opened from the build session, so check this on the first real text (§5 step 7, item 4).
4. **The deployed Worker.** Real D1 speed, the cron running on Cloudflare, and the admin usage chart (Cloudflare GraphQL), which has never been called for real.
5. **Smart TVs, TV sticks and phones as screens.** The screen page targets old Chromium (Chrome 61 / Safari 12) and was checked at 1080p and 720p in current Chromium, and upright and sideways at phone and tablet size. Try a real TV browser or Fire TV stick for an evening. Try an old iPhone stood upright on a charger for a day, with Auto-Lock on Never, to check it stays on.
   - Print the poster and cards from a real printer at 100% and scan both QR codes with an iPhone and an Android phone.
6. **Login speed on the Free plan.** PBKDF2 (210,000 rounds, as the spec says) takes about 25–30 ms of CPU, and Workers Free allows 10 ms. Cloudflare allows occasional overruns, so it should be fine. If board, owner or admin logins ever fail with **error 1102**, move to Workers Paid ($5/month).
7. **The privacy notice** is the §13 draft. It must be reviewed by a professional before a real shop uses it.
8. **The Ofcom rule from July 2027.** Texts from a shop's own name will need checks that the name belongs to that business; Twilio will ask. See DECISIONS.md, Phase 6.

---

## 4. Known risks and limits

| Risk | Why it matters | What to do |
|---|---|---|
| **Free plan request budget** | An open board polls every 5 s (~7,200 requests a day), a TV every 10 s. About 7 busy shops fit in the 100,000 a day free tier (§15). | Watch Chairline admin → usage. Move to Workers Paid ($5/month) before the 5th live shop or past 60,000 requests a day. |
| **Join limit per connection** | 5 joins per 10 minutes per IP per shop (§11). Guests on the same shop Wi-Fi, or behind a mobile network's shared address, could hit it on a busy day. | Watch for "Too many tries" complaints. Staff can always add walk-ins on the board. Raise the limit in `src/api/guest.ts` if needed. |
| **Alphanumeric sender blocked later** | Twilio rejects some names at once (handled: falls back to the backup sender). Others are blocked later by the network (errors 30041/30042). That text doesn't arrive, and it isn't re-sent (one text per ticket). | Twilio's delivery report now flags it: Chairline admin shows **NAME REFUSED** and **N NOT DELIVERED** for the shop. At onboarding, check the shop's "name on texts" isn't a famous brand, and have the owner confirm it's theirs. |
| **A failed text is never retried** | One text per ticket comes first. A timeout may still have been delivered. | The live page is the backup. Failed texts don't count against the allowance. |
| **Fine-print contrast** | The design's fine-print grey (`#6E6B65` on `#0B0B0C`, 3.7:1) is below WCAG AA for 11px text. It was kept to match the approved design. | Decide whether to lighten it (one line in `public/css/app.css`, `--faint`). |
| **Small labels** | The design's 10.5–11px mono labels make Lighthouse flag "legible font sizes" (still ≥ 94 everywhere). | Design choice, kept. |
| **Board PIN guessing** | 5 wrong PINs per connection lock it for 15 minutes. There's no shop-wide cap, because one would let a stranger lock the staff out. | A 6-digit PIN with that lockout is fine for a board; owners can change it any time. |
| **Event log grows** | `events` (the audit/undo log) has no retention rule in the spec. It holds no phone numbers or names. | Fine for years at this size. Add a yearly clean-up later if wanted. |
| **APP_DOMAIN** | QR codes and text links use it. Printing QR codes before the domain is final means reprinting. | Set the final domain before printing anything (§5 step 3). |
| **Repository is public** | The code has no secrets, but the business logic is visible. | Make `shdw156/shadowhq` private (or move Chairline to its own private repo). |

**Security summary:**
- **Cookies:** signed, HttpOnly, SameSite=Lax, and Secure on https.
  - Board: 90 days, signed out when the PIN changes.
  - Owner: 30 days, signed out when the password changes.
  - Chairline admin: 12 hours.
  - TV: 400 days, revocable.
- **Requests:**
  - Cross-site writes are refused, and bodies over 1 MB are refused.
  - Every query is shop-scoped (tested).
  - Without `SESSION_SECRET` the API refuses everything (fail closed).
- **Pages:** strict CSP, with no inline scripts and no third-party scripts (Google Fonts CSS only). Uploaded logos are sanitised and served sandboxed.
- **Data:**
  - Secrets live only in Wrangler secrets; `.dev.vars` is git-ignored.
  - Phone numbers are deleted 30 days after a ticket closes, and names are cut to the first name.
  - Rate-limit keys holding a phone number are deleted after 2 days.

---

## 5. Exact deploy steps (when Shadow says go)

Shadow's plain-English version is [`GO_LIVE.md`](GO_LIVE.md): Shadow does the dashboard clicks, and Claude runs the commands below. Shadow never needs a terminal:
- `/tcf` makes the admin login secrets in the browser;
- Chairline admin's **Going live** checklist shows what's still missing.

Run them from a Claude Code session on the **Chairline** environment (or a computer with Node 22.6+), in the repo folder.

**1. Cloudflare access (Chairline only).**
- Shadow makes an API token named "Chairline" (GO_LIVE.md Step 1): the **Edit Cloudflare Workers** template plus Account › D1: Edit.
- **In a Claude Code session:**
  1. If the session is on the Default environment, first move it to a personal **Chairline** environment, so the token never reaches SHDW's sessions. Use `create_environment` with `switch_session: network_only`.
  2. Ask for the token with `request_credential` for `api.cloudflare.com`. The proxy injects it, so wrangler gets a dummy value:
     ```
     export CLOUDFLARE_API_TOKEN=dummy-replaced-by-proxy
     npm ci
     npx wrangler whoami
     ```
- **On a computer instead:** `export CLOUDFLARE_API_TOKEN=…`. Paste it in the terminal only, never into chat or a file in the repo.
- Check nothing named `chairline` exists yet: `npx wrangler d1 list` (no `chairline-db`), and Workers & Pages in the dashboard (no `chairline`). Never touch anything else in the account.

**2. Database.**
```
npx wrangler d1 create chairline-db --jurisdiction eu
```
- `--jurisdiction eu` keeps the database in EU data centres. The salon agreement and the privacy notice say so. It can only be set now, at creation.
- Copy the printed `database_id` into `wrangler.jsonc` (replacing the zeros).
- Then:
  ```
  npx wrangler d1 migrations apply chairline-db --remote
  ```

**3. Settings in `wrangler.jsonc` → `vars`.**
- `APP_DOMAIN`: the live address without `https://`:
  - `chairline.shdw.studios`, the decided address. Add `"routes": [{ "pattern": "chairline.shdw.studios", "custom_domain": true }]` so Wrangler keeps it (routes made only in the dashboard are replaced by the file's on deploy). Needs shdw.studios **active on Cloudflare in the same account** and no existing `chairline` record. The custom domain adds one DNS record, `chairline`, in Shadow's shdw.studios zone: confirm with Shadow before the first deploy, and touch no other record there. If the Chairline token can't create it, Shadow adds it in the dashboard (Worker › Settings › Domains & Routes › Add › Custom domain) and the `routes` entry stays in the file.
  - Only if shdw.studios isn't on Cloudflare yet: the `chairline.<your-subdomain>.workers.dev` address, for testing only. No posters on it.
- `TCF_CONTACT_URL`: Shadow's WhatsApp link (for example `https://wa.me/44…`) or `mailto:`. It has no default any more.
- `OPERATOR_TRADING_AS` is already `shdw.studios`.
- Leave `SMS_PROVIDER` as `"fake"` for the first deploy.

**4. First deploy (builds the page scripts too).**
```
npx wrangler deploy
```

**5. Secrets.**
- **The sign-in key.** Claude sets it without it ever being printed:
  ```
  openssl rand -hex 32 | tr -d '\n' | npx wrangler secret put SESSION_SECRET
  ```
- **The admin login.** Shadow opens `https://<APP_DOMAIN>/tcf`, which shows **Set up Chairline admin** until the login exists.
  - It makes `TCF_ADMIN_EMAIL` and `TCF_ADMIN_PASSWORD_HASH` in the browser (PBKDF2, the same as the server).
  - Shadow adds them in the dashboard: Workers & Pages › chairline › Settings › Variables and Secrets › Add › **Secret**, then Deploy.
  - Or, on a computer: `npx wrangler secret put TCF_ADMIN_EMAIL` and `npx wrangler secret put TCF_ADMIN_PASSWORD_HASH`. Make the hash with `npm run hash-password -- 'a long password'`.
- **Business details (sole trader).** Shadow adds `OPERATOR_NAME`, `OPERATOR_ADDRESS` and `OPERATOR_EMAIL` as Secrets (GO_LIVE.md Step 3). They appear on every privacy page, as the E-Commerce Regulations need; until all are set, the privacy page says "the people who make Chairline" and the checklist shows **Who provides Chairline** as a to-do.
- **Dashboard values must be type Secret, not Text.** `wrangler deploy` replaces every plain-text variable with the `vars` in `wrangler.jsonc`, so a Text value would vanish at the next deploy. Secrets are kept.
- Check `https://<APP_DOMAIN>/api/health` says `{"ok":true,"configured":true}`.

**6. First shop.** Sign in at `/tcf`.
- Create the demo shop as **Concept**, type **Nail salon**. Note the owner password and board PIN shown once.
- Sign in at `/admin` as that owner and set it up: name, name on texts, colour, hours, team (nail techs, stylists or barbers), services.
- Open `/s/<slug>` on an iPhone, the board on a tablet or phone, and `/tv` on a TV, tablet or old phone, then pair it. Print `/s/<slug>/print`.

**7. Texts.**
- In Twilio:
  - Use a paid account (trial accounts can't send from a name).
  - Allow SMS to the United Kingdom (Messaging › Settings › Geo permissions).
  - Make sure alphanumeric sender IDs are on.
  - Optionally, create a Messaging Service whose sender pool holds a backup sender ("Chairline" or a UK number), for when a shop's name is refused.
- Then add these secrets: Shadow in the dashboard (GO_LIVE.md Step 4), or `npx wrangler secret put NAME` on a computer.
  - `TWILIO_ACCOUNT_SID`
  - `TWILIO_AUTH_TOKEN`
  - `TWILIO_MESSAGING_SERVICE_SID` (optional)
  - `TEST_PHONE_ALLOWLIST`: Shadow's mobile, e.g. 07700900123 (comma-separate several)
- Chairline admin's **Going live** checklist then shows each one as ✓. It shows **!** if a value doesn't look like a Twilio SID or token.
- Set `"SMS_PROVIDER": "twilio"` in `wrangler.jsonc` and run `npx wrangler deploy` again.
- **Test both texts (Phase 6 "Done when")** on the concept shop:
  1. Join the line from your phone. While you're 1st or 2nd, the "nearly up" text arrives.
  2. Book a time less than an hour ahead. The reminder arrives at once.
  3. Check the board shows TEXTED / REMINDED, and Chairline admin shows 2 texts used.
  4. **Delivery reports:** in Twilio's console (Monitor › Logs › Messaging), open one of the two texts. Its status should reach *Delivered*, and its callback requests to `/api/sms/twilio/status` should show **204**. A **403** means the signature check doesn't match Twilio's: tell Claude before any shop goes live. (No 403s and no NOT DELIVERED in Chairline admin is the normal case.)

**8. Optional: usage chart in Chairline admin.**
- Make a second token with Account Analytics: Read only.
- Then:
  ```
  npx wrangler secret put CF_ACCOUNT_ID
  npx wrangler secret put CF_ANALYTICS_TOKEN
  ```

**9. Going live for a real shop.**
- Have the privacy notice reviewed.
- Confirm the shop's name on texts.
- In Chairline admin, click **Make live** for the shop. Only then do its guests get real texts.
- Print the QR from `/admin` › Board & print, after `APP_DOMAIN` is final.

**10. Watch the first days.**
- Cloudflare dashboard › chairline › Logs and Cron events (every 15 min).
- Error 1102: see §3, item 6.
- Chairline admin: **N NOT DELIVERED** next to a shop means the network didn't deliver some of its texts in the last 30 days. Twilio's message log shows each error (30041/30042: the shop's name was refused).

**Undo a bad deploy:** `npx wrangler rollback`. Database changes after the first are new indexes (`migrations/0002`–`0005`) and two new columns with defaults (`0006`, the salon's words); no migration drops data. Only Chairline admin's **Delete** removes a shop's data, and only for that shop.

---

## 6. Running it locally

```
npm install
npm run setup     # .dev.vars with random secrets, local database, Northgate demo shop
npm run dev       # http://localhost:8787/s/northgate
npm test          # 224 tests
```

Local logins:
- board PIN `123456`;
- owner `owner@northgate.test` / `northgate-demo`;
- Chairline admin `tcf@local.test` / `tcf-local-password`.

These exist only in the local database.

To see texts locally, add `TEST_PHONE_ALLOWLIST=07700900111` to `.dev.vars` and join with that number; the text prints in the terminal. The cron can be run by hand; see the README.
