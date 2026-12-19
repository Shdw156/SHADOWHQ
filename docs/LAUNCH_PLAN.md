# Chairline — Launch Plan (shdw.studios)

## The whole plan at a glance

1. **Decide and set up** (before any code): name, domain, accounts.
2. **Build the demo** with Claude Code, Phases 0–4: a working Northgate Concept shop you can show on your phone.
3. **Shortlist shops** while the build runs.
4. **Finish the build**, Phases 5–7, then a Claude review.
5. **Go live** on Cloudflare with your domain.
6. **Sign the 5 founding shops** using demo visits.
7. **Install** each one, then support them through their first Saturday.
8. **Day-14 reviews**: move shops to paid and collect referrals.
9. **Decide**: expand across Greater Manchester, or rethink.

Steps 2 and 3 run side by side. Never start selling to a real shop until the demo works on your phone.

---

## 1. Decide and set up

- [x] Name: **Chairline** (by shdw.studios). Web checks on 25 Nov 2026 found no barber or queue software using it. Still do the free GOV.UK trade mark search (classes 9 and 42) before printing anything.
- [ ] Address: use a `chairline.` subdomain of a domain you keep (like chairline.shdw.studios) if its DNS is on Cloudflare (free, nothing to buy). Otherwise use the free workers.dev address for the demo. Decide before printing posters.
- [ ] New GitHub repo for Chairline. Keep it separate from the HQ repo.
- [ ] Cloudflare: use your existing account. Add the domain when ready.
- [ ] Twilio (or the cheaper UK provider Claude Code recommends): create the account at Phase 6, not before.
- [ ] Decide: the one-shop-per-area rule for Pro shops (yes or no).

## 2 and 4. Build (Claude Code)

- Use `docs/PROMPTS.md`, one prompt per phase.
- After **Phase 4** you have a demo: the guest flow, barber board and TV all running on the Concept shop. That's enough to start visits.
- After **Phase 7**, send `REVIEW.md` to Claude for review. Fix what it finds. Only then go live.

## 3. Shortlist (while building)

- [ ] 40 barbers from Google Maps and Instagram: nearby ones to visit, anywhere in the UK to DM (remote install by video call + posted print pack). Look for shops that take walk-ins (with or without a booking link), 2+ chairs, busy Saturdays, and a well-kept, premium look. Shops already on a booking app are fine: the pitch is walk-ins and bookings in one live line. Note which app they use.
- [ ] Add them all to HQ Outreach (name, address, owner's name if you know it, Instagram, notes).
- [ ] Rank the top 15. Those are your first visits.

## 5. Go live

- [ ] Deploy using the steps in REVIEW.md. Point the domain at it.
- [ ] Create the Concept shop on the live site. Print one counter card for demos.
- [ ] Get the privacy notice and the one-page service agreement checked by a professional (see the sign-off question in the Chairline doc).

## 6. Sign 5 founding shops

- Visit on quiet weekday mornings. Run the 2-minute demo: your phone shows the board, the owner joins on their own phone.
- Founding terms: free setup and the first month free, in return for written OK to name the shop and use a quote and photo.
- Collect: logo, barbers, services and times (and which barber does which), hours, which barbers take bookings, which phones or tablet run the board, and whether they want a screen. A TV is optional: an old phone or tablet stood up by the door works, and with no screen the poster does the job.
- If they're moving from another booking app: their upcoming bookings to copy over (staff can add them with Add booking), and when that app's contract or billing ends. Don't promise to import bookings automatically.
- Aim: 20 visits → 5 founding shops. That's a target, not a forecast.

## 7. Install and first Saturday

- Install checklist: see "Selling and installing, step by step" in the Chairline doc (before you go / in the shop).
- First Saturday: be on WhatsApp all day and drop in mid-morning.

## 8. Day-14 review

- Pull real numbers: guests who joined from home, bookings made, no-shows, texts used.
- Send the Stripe subscription link (Starter £29 or Pro £49).
- Ask for the quote and photo (with written consent) and 2 referrals.

## 9. Decision point (after 5 shops have had 14 days)

Go wide across the UK if:
- 3+ shops are still using it daily,
- guests are actually joining from their phones, and
- 2+ shops have moved to paid.

If not, find out why before visiting another shop.

## Costs to expect (confirm before paying)

- Domain: none needed if you use a subdomain of a domain you already own.
- Printing: counter cards, window posters and mirror cards per shop (get local quotes).
- Texts: pay-as-you-go per text, covered by each plan's allowance.
- Hosting: Cloudflare free tier for the build and demo, which covers about 7 busy shops. Switch to Workers Paid ($5/month) before the 5th live shop.
- Travel to shops.
