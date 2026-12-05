# START HERE — setting up the Chairline build (for Shadow)

Chairline has its **own repo, its own Claude Code session and its own secrets**. It never shares any of them with SHDW, so both builds can run at the same time.

## 1. Make the repo (on desktop)
1. Go to github.com/new while logged into **Shdw156**.
2. Name: `chairline` · **Private** · tick **Add a README** · Create repository.
3. In the repo: **Add file → Upload files** → drag in everything inside this folder (`START_HERE.md`, `CLAUDE.md`, `README.md`, `docs`, `design`, `src`) → **Commit changes**.
   - Already uploaded an older kit? Upload these files over the top (same names replace the old ones) and commit. Use this kit (v4, with bookings) from Prompt 0.

## 2. Let Claude see it
1. Go to github.com/apps/claude/installations/new and choose **Shdw156**.
2. If it's set to **Only select repositories**, open **Configure** and add `chairline`, then save. (If the repo doesn't show up in Claude Code, this is almost always why.)

## 3. Give Chairline its own environment
At claude.ai/code, open the environment selector and **create a new environment called `Chairline`**. Chairline's secrets (like the Cloudflare token, later) go in here, never in SHDW's environment.

## 4. Start the session
1. claude.ai/code (or the Code tab in the Claude app) → repository selector below the input box → choose **`Shdw156/chairline` only**.
2. Environment: **Chairline**. Mode: **Accept edits**.
3. Paste **Prompt 0** from `docs/PROMPTS.md`.

## Rules while both builds run
- Check the repo name at the top before every paste. Chairline prompts go in the Chairline session only.
- One phase at a time. When a phase is done, either keep going in the **same** session, or press **Create PR** and **merge it on GitHub** before starting a new session. A new session starts from the main branch.
- Cloudflare: same account is fine, but Chairline gets its **own API token** (Workers + D1 only) and its own names (`chairline` Worker, `chairline-db` database).
- Both sessions share your plan's usage limits. If you hit them, pause the less urgent build.
- After Phase 0, send Claude the report before starting Phase 1.
