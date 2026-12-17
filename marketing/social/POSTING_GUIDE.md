# Chairline social pack: how to post it

Everything is in `export/`:

| Folder | What | Size | Where |
|---|---|---|---|
| `videos/` | 6 videos (MP4) + a cover image for each | 1080×1920 | TikTok, Instagram Reels, Stories |
| `posts/` | 4 feed posts | 1080×1350 | Instagram and Facebook feed |
| `carousel/` | 6 slides, one swipe post | 1080×1350 | Instagram (and TikTok photo mode) |
| `stories/` | 2 stories | 1080×1920 | Instagram and Facebook stories |
| `profile-picture.png` | The "C" mark | 1080×1080 | Profile picture on every account |

The videos have no music on purpose. Add a sound inside the app (see "Sound" below).

## Set up the accounts (once)

- **Name:** Chairline. **Category:** Software, or Business service.
- **Bio:** `Walk-ins and bookings, one live line. For nail bars and hair salons in the UK. DM "FOUNDING" for free setup.`
- **Link:** your WhatsApp link for now. Switch it to the website once it's live.
- **Profile picture:** `profile-picture.png`.
- **Pin to the top of your profile:** the carousel, video 02 and the founding post (Instagram). On TikTok, pin videos 01, 02 and 06.

## Sound

- TikTok business accounts can only use the **Commercial Music Library**. Pick something calm and instrumental, and keep it quiet.
- On Instagram, use a sound the app offers your account. Same rule: calm, low volume.
- Never use a song you don't have the rights to.

## Covers

- **Instagram:** when posting a Reel, tap *Edit cover* → *Add from camera roll* → choose the video's `-cover.png`.
- **TikTok:** pick the frame that matches the cover file. Most are in the first 2 seconds.

## Two-week plan

Post in the evening (around 7–9pm), and on Sundays and Mondays when many salons are quieter. Reply to every comment the same day.

| Day | TikTok | Instagram |
|---|---|---|
| Week 1 · Mon | Video 01 | Reel 01 + Story 2 (poll) |
| Week 1 · Wed | Video 02 | Carousel |
| Week 1 · Fri | Video 03 | Reel 03 |
| Week 1 · Sun | — | Post 1 + Story 1 (founding) |
| Week 2 · Mon | Video 04 | Reel 04 |
| Week 2 · Wed | Video 05 | Post 4 (hair) |
| Week 2 · Fri | Video 06 | Reel 06 + Post 3 (founding) |
| Week 2 · Sun | Repost your best video | Post 2 + Reel 02 |

After two weeks, check which video got the most views and saves, and make more like it.

## Captions

Copy, paste, done. No exclamation marks; calm and clear is the voice.

**Hashtags (pick 5–6 each time):** `#nailbar #nailsalon #nailtech #salonowner #hairsalon #hairstylist #salonlife #walkinswelcome #smallbusinessuk`

### Video 01 · "How long's the wait?"
> Every Saturday, the same four questions. Chairline puts the answer on your clients' phones: their place in line, live, and one text when they're nearly up. No app for them to download.
>
> Nail bars and hair salons in the UK: DM us FOUNDING for free setup and your first month free.

### Video 02 · What your clients see
> What your clients see, start to finish. Scan the code in your window. Pick a nail tech. Wait anywhere. One text when it's nearly their turn. No app, no account, no crowded waiting area.

### Video 03 · Saturday, waiting area
> Twelve clients, six chairs. Some won't wait. With Chairline they scan the code and go, and come back when it's their turn.

### Video 04 · Walk-ins fit around bookings
> Walk-ins and bookings on the same day, without the clash. Chairline puts each walk-in where it won't hold up a booking, and a time can only be booked once.

### Video 05 · Hair: book the next one
> The easiest rebook happens before they leave the chair. A small card at each mirror: clients scan, pick their stylist and a time, and get one reminder an hour before.

### Video 06 · Founding salons
> We're looking for founding salons. Free setup, done with you. First month free. Then £29 a month, no commission. In return: honest feedback, and your OK to share a quote and a photo. Comment or DM FOUNDING.

### Post 1 · No app
> No app. No account. No crowded waiting area. Clients scan a code, wait wherever they like, and get one text when they're nearly up.

### Post 2 · In their pocket
> Your waiting area, now in their pocket. Their live place in line, the time they're up, a "running late" button, and one text. Never adverts.

### Post 3 · Founding salons
> Use the Video 06 caption.

### Post 4 · Hair
> Booked cuts and walk-in blow-dries, in one live line. Clients rebook at the mirror, get one reminder an hour before, and walk-ins fit around bookings.

### Carousel · How to empty your waiting area
> How to empty your waiting area without turning walk-ins away. Four steps, no app for your clients. Save this for Saturday.

### Story 1 · Founding
Add a **"DM"** sticker (or a link sticker to your WhatsApp) under the "DM us FOUNDING" box.

### Story 2 · Poll
Add a **poll** or **quiz** sticker in the empty space in the middle. Options:
`Under 15 min` · `15–45 min` · `Over 45 min` · `We turn them away`
Then share the results in a story a few days later.

## When someone comments or DMs

- Someone who comments "FOUNDING" or messages you first has asked. Reply by DM the same day with a short hello and a time for a demo.
- Don't send cold DMs to salons that haven't asked. UK rules usually need their consent first. That applies to sole traders, and many salons are sole traders.

## Keep it honest

- The screens show **"Your Salon"**, a made-up salon. Never caption them as a real client.
- When a founding salon agrees **in writing**, make new posts with their real quote and photo. Those will be your best ads.
- The QR code in the ads opens chairline.tcfcore.com. It works once we go live.
- Only claim what Chairline does today. Ask before adding a new claim (for example "saves you X hours").

## Changing the ads

The source files are in `src/`. Each video is an HTML page that animates. `render.cjs` turns it into an MP4 with Playwright and ffmpeg:

```
node render.cjs video src/v1-wait.html export/videos/01-how-long-is-the-wait.mp4 1.4 export/videos/01-how-long-is-the-wait-cover.png
node render.cjs still src/posts.html export/posts/1-no-app.png 1080 1350 "?p=f1"
```

Open any `src/v*.html` in a browser to watch it loop live.
