# Sales kit: demo video, walk-in opener, "not now" card

## 1 · The 45-second demo video

`chairline-demo-45s.mp4` (1080 × 1920, with sound) and `chairline-demo-cover.png`.

It's a real recording of the real app on three screens at once: a client scans the door poster and joins, the nail tech taps Finished, Call and Seat, the screen updates by itself, she gets her one "nearly up" text, then her turn, then she's seated. It ends on the founding offer.

How to use it:
- **In the salon:** have it saved on your phone (in Photos, not a link) so it plays with no signal. Turn the sound on, turn the brightness up, hand them the phone.
- **On WhatsApp:** only to someone who asked for it or gave you their number. Never cold.
- The poster QR and the text in the video show `chairline.shdw.studios`. That address works once the domain is connected (see `GO_LIVE.md`).

## 2 · The first 20 seconds (walk-in opener)

Same as the playbook, cut down to what you actually say at the door. Walk in when it's quiet: never mid-rush, never on a Saturday.

**At the desk (5 s)**
> "Hi, sorry to catch you while you're working. I'm [your name] from shdw.studios. I'm local. Is the owner or manager in?"

**To the owner (10 s)**
> "Quick question: on a busy Saturday, when you're full and someone walks in, what happens?"

Then stop talking and let them answer. Their answer is the pitch.

**Into the demo (5 s)**
> "That's exactly what I've made something for. Can I show you on my phone? It's 45 seconds."

Hand them the phone with the video ready.

**If the owner isn't in**
> "No worries. When's a quiet time to catch them? Can I leave this for them?" Leave a "not now" card.

**If they say "not now"**
> "No problem at all. Can I leave you this? The code on it lets you try it as if you were a client, and my WhatsApp's on there. Is it OK if I pop back in a couple of weeks?"

If they say no to that, write them down as do-not-contact and don't go back.

## 3 · The "not now" card

It's in the **Chairline document templates** page, tab **Not now card** (claude.ai artifact).

- Fill in **Your details** once (name, WhatsApp, email). They go onto the card.
- The QR code points to `Chairline web address` + `/s/yoursalon`. Set up a demo salon with the slug `yoursalon` at go-live, or change the slug on the card to match yours.
- **Save PDF** gives an A4 page with four cards. Print at 100% (Actual size) on thick paper (300 gsm if you can), then cut along the dashed lines.
- Before printing a batch, scan the code with your own phone and check it opens the demo.

## Re-recording the video

Only needed if the app's screens change. Everything runs on a local copy of the app, never the live one.

1. Start the app locally: `npx wrangler dev --test-scheduled --port 8787 --var APP_DOMAIN:chairline.shdw.studios`
2. `node marketing/sales/demo/setup.cjs` builds the "Your Salon" demo shop (3 nail techs, 5 clients).
3. `node marketing/sales/demo/capture.cjs` records the three screens into `demo/cap/` (not committed, about 400 MB).
4. `node marketing/sales/demo/poster.cjs` saves the door poster for the scan at the start.
5. Update the code in `NEAR_TEXT` in `compose.html` to the new ticket's code, then copy the sound timings into `demo/sound.json`.
6. `node marketing/social/render.cjs video marketing/sales/demo/compose.html marketing/sales/chairline-demo-45s.mp4`
7. `python3 marketing/social/sound/score.py demo` adds the sound.
