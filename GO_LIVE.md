# Going live: the plain-English guide

You don't need a terminal for any of this. **You** do the clicks in websites. **Claude** runs the commands.

**One rule for the whole guide:** keys, passwords and tokens never go in a chat message or an email. They go in one of two places:
- Cloudflare's own settings page;
- the secure box Claude shows you in this chat. Claude can't see what you type there.

Allow about an hour in total. Twilio can take a day to check a new account, so do "Before you start" first.

---

## Before you start: two accounts (you)

1. **Cloudflare** (free), at dash.cloudflare.com.
   - The account SHDW uses is fine. Claude only ever creates or changes things named `chairline` and never touches anything else.
2. **Twilio** (pays for the texts), at twilio.com.
   - **Upgrade from the free trial by adding credit.** Trial accounts can't send texts from a shop's name.
   - Go to Messaging › Settings › **Geo permissions** and tick **United Kingdom**.
   - Make sure sending from a name (an "alphanumeric sender ID") is allowed for the UK. Twilio's UK guidelines page says how.

---

## Step 1: a Cloudflare key for Claude (you, 5 minutes)

1. In Cloudflare, click your profile icon (top right), then **My Profile › API Tokens › Create Token**.
2. Next to **Edit Cloudflare Workers**, click **Use template**.
3. Click the pencil next to the name and call it **Chairline**.
4. Under **Permissions**, click **+ Add more**. Choose **Account**, then **D1**, then **Edit**.
5. Set **Account Resources** to *Include › your account*. Set **Zone Resources** to *Include › Specific zone › shdw.studios*, so the key can't reach any of your other websites.
6. Click **Continue to summary**, then **Create Token**. Leave that page open: the token is shown only once.
7. **Check shdw.studios is in this Cloudflare account.** On the Cloudflare home page it should be listed under your websites (domains), marked **Active**.
   - If it's there: good. Chairline will live at **`chairline.shdw.studios`**.
   - If it isn't: **tell Claude before you change anything.** Moving a domain's settings to Cloudflare can break your SHDW site or email if a record is missed. Until it's sorted, Claude can use the free `chairline.<your-name>.workers.dev` address for testing, but don't print posters until the real address works.
8. Tell Claude: **"go live"**, plus the email or WhatsApp link salon owners should use to reach you.

## Step 2: Claude sets it up (Claude, about 10 minutes)

When you say "go live", Claude:

1. **Asks to make a "Chairline" environment.** Click **Allow**. This keeps the Cloudflare key away from your other projects, SHDW included.
2. **Shows a secure box for the Cloudflare key.** Paste the token from Step 1 there, not in the chat.
3. Checks that nothing called `chairline` already exists in Cloudflare.
4. Creates the database (`chairline-db`) in the EU, sets it up, sets the web address (`chairline.shdw.studios`: this adds one record named `chairline` to shdw.studios, and Claude asks you first) and your contact link (the email or WhatsApp salons use to reach you), and puts Chairline online.
5. Adds the **sign-in key** (`SESSION_SECRET`) straight into Cloudflare. Nobody sees it, Claude included.
6. Sends you your link: `https://<your address>/tcf`.

Texts stay in **practice mode** for now: nothing is sent until Step 4.

## Step 3: your admin login (you, 5 minutes)

1. Open the `/tcf` link. You'll see **Set up Chairline admin**.
2. Type your email and a password of 12 or more characters. Three or four random words work well.
   - **Save the password in your password manager.**
   - Click **Make my login**. The page makes two codes on your computer: nothing is sent anywhere.
3. Follow the steps on that page:
   1. Go to Cloudflare › **Workers & Pages** › **chairline** › **Settings** › **Variables and Secrets** › **Add**.
   2. For each code, choose **Type: Secret**, type its name exactly, and paste its value using the **Copy** button.
   3. Click **Deploy**.
4. Back on the page, click **I've clicked Deploy: check again**, then sign in.

You'll now see **Going live** at the top of Chairline admin. It's a checklist of what's done (✓) and what's left (•), and who does each one.

> **Always choose "Secret" in Cloudflare**, even for things that aren't really secret, like phone numbers. Anything saved as "Text" is wiped the next time Claude updates Chairline.

**Then add your business details (you, 2 minutes).** You're trading as a sole trader, so the law needs your name, an address and an email on the website. Chairline shows them on every salon's privacy page. Add these in the same place, each as **Secret**, then click **Deploy**:

| Name | What to type |
|---|---|
| `OPERATOR_NAME` | Your full legal name, like `Sam Example` |
| `OPERATOR_ADDRESS` | An address where post reaches you, on one line. A business address service is fine. |
| `OPERATOR_EMAIL` | The email salons and their clients can write to |

"Trading as shdw.studios" is already set. The **Who provides Chairline** row in the checklist turns ✓ once all three are in. They're never put in the code.

## Step 4: connect Twilio (you 5 minutes, then Claude)

All of these go in the same place as Step 3: chairline › Settings › Variables and Secrets › Add › **Secret**.

| Name | What to paste | Where to find it |
|---|---|---|
| `TWILIO_ACCOUNT_SID` | Starts with AC | Twilio console home page, under Account Info |
| `TWILIO_AUTH_TOKEN` | 32 letters and numbers | Next to the SID: click **Show**, then copy |
| `TEST_PHONE_ALLOWLIST` | Your mobile, like `+447700900123` (several: commas between) | The demo shop only ever texts these |
| `TWILIO_MESSAGING_SERVICE_SID` | Optional. Starts with MG | A Twilio Messaging Service holding a backup sender (like "Chairline"), used only if a network refuses a shop's name |

1. Click **Deploy**, then reload Chairline admin. The Twilio rows turn ✓.
   - If a row says **!**, the value doesn't look right. Copy it again from Twilio.
2. Tell Claude: **"Twilio's in, switch texts on."** Claude turns real texts on and updates Chairline.

## Step 5: test with a demo shop (you, about 20 minutes)

1. **Create the demo shop.**
   - In Chairline admin, click **New shop**. Choose **Nail salon** as the type of business, and tick **Concept (demo) shop**.
   - Write down the owner password and board PIN. They're shown once.
2. **Set it up.** Sign in at `/admin` as that owner, then set the name, the name on texts, hours, nail techs and services.
   - The words clients see ("nail tech", "desk") are under **Identity**. Change them there if a salon calls them something else.
3. **Test the walk-in text.**
   - On your iPhone, open the shop's guest link (`/s/<link name>`) and join the line.
   - When you're 1st or 2nd, the **"nearly up"** text arrives.
4. **Test the booking text.** Book a time less than an hour ahead. The **reminder** arrives straight away.
5. **Check Chairline.** The board shows TEXTED and REMINDED, and Chairline admin shows 2 texts used.
6. **Check Twilio.**
   - Go to **Monitor › Logs › Messaging** and open one text. Its status should reach **Delivered**.
   - If you see a **403** there, or **NOT DELIVERED** next to the shop in Chairline admin, tell Claude before any real shop goes live.
7. **Set up the screens.**
   - Open the **Board** link (from when you created the shop) on a tablet or phone and enter the PIN.
   - If the salon has a screen (a TV, a tablet or an old phone), open `/tv` on it and pair it from the board's **Screens**. No screen is fine: the poster does the same job.

## Step 6: the first real shop (you)

1. Get the privacy notice (`/s/<shop>/privacy`) checked by someone qualified.
2. Create the shop, or click **Make live** on a concept shop. Only live shops text real guests.
3. Print the poster and desk cards: `/admin` › **Board & print** › **Poster and cards**, or **Print** next to the shop in Chairline admin. Print on A4 at 100%.
4. For the first days, keep an eye on **NOT DELIVERED** in Chairline admin. Send Claude anything that looks wrong.

---

## When a salon leaves

1. Get any upcoming bookings they want off the board first.
2. In Chairline admin, click **Delete** next to the salon and type its link name to confirm.
3. Everything of that salon goes at once: its page, board, TV, owner login, and its clients' details. Nothing of any other salon is touched, and it can't be undone.

The salon agreement promises this within 30 days of the agreement ending.

## If something goes wrong

- **"Not set up yet" after you clicked Deploy.**
  - Wait a minute and check again.
  - Check that the names are spelled exactly, capitals and underscores included.
- **Forgot your Chairline admin password.**
  1. In Cloudflare, delete the `TCF_ADMIN_PASSWORD_HASH` secret and click **Deploy**.
  2. Open `/tcf`. The setup page comes back, so make a new one.
- **Want to change your Chairline admin password.** In Chairline admin, click **Change my password** and follow the steps.
- **A shop owner forgot their password.** In Chairline admin, click **Reset owner** next to the shop.
- **An update broke something.** Tell Claude **"roll back"**. The previous version comes back in seconds.

## Optional extras (any time)

- **Request chart in Chairline admin.** It shows how close you are to Cloudflare's free daily limit. Ask Claude: it needs a second, read-only Cloudflare key, entered in the secure box.
- **The address.** Chairline lives at `chairline.shdw.studios`. Claude adds it as a Worker "custom domain": that creates one record named `chairline` in shdw.studios and changes nothing else there. If you ever change the address, reprint the posters.
- **Contact link.** This is where owners reach you, like your WhatsApp link (`https://wa.me/44…`). Tell Claude the link; it isn't secret.

*For Claude: the exact commands are in `REVIEW.md` §5.*
