# Chairline — Claude Code Kit

Everything Claude Code needs to build Chairline v1, plus the plan to sell it.

## What's in here

| File | What it is | Who it's for |
|---|---|---|
| `START_HERE.md` | Repo, GitHub access, separate environment, first session | You — read first |
| `CLAUDE.md` | The rules Claude Code follows on every run (incl. "Chairline only") | Claude Code (it reads this automatically) |
| `docs/BUILD_SPEC.md` | Exactly what to build: screens, behaviour, data, texts, security, phases | Claude Code |
| `docs/DESIGN_SYSTEM.md` | Fonts, colours, components, voice | Claude Code |
| `design/*.dc.html` | The approved screen designs (source files) | Claude Code, as reference |
| `src/queue/` | The line engine (walk-ins + bookings), already built, with 43 passing tests | Claude Code |
| `docs/PROMPTS.md` | The 8 prompts to paste, one phase at a time | You |
| `docs/LAUNCH_PLAN.md` | The full plan, from name check to day-14 reviews | You |
| `docs/ROADMAP.md` | Parked ideas: deposits, Chairline Screens and ads | You |

Live links:
- Design canvas (press Play on boards 1 and 5): https://claude.ai/artifact/JhpeEjhiSoZPcBKRLmH7dC
- Research, pricing, sales and install playbook: https://claude.ai/artifact/J7gYHzeJ7G6enqZM3Ywx6v

## What's new in v4 (30 Nov 2026)

- **Bookings and walk-ins in one line.** Guests join the line or book a time with a barber. Bookings hold their time; walk-ins fit around them. Spec: `docs/BUILD_SPEC.md` §3.3, §3.4, §7.8.
- **TV pairing by code.** The TV opens `/tv`, shows a 6-character code, and staff type it on the board. Spec §5.1.
- **Services per barber**, the **First free** switch, and booking settings for owners. Spec §6.
- The engine now has **43 passing tests**, bookings included. New designs: `design/Book.dc.html`, `Booked.dc.html`, `Pair.dc.html`; updated Join, Board, TV and Admin.

## How to use it

1. Create a new GitHub repo called `chairline`. Leave it empty.
2. Unzip this kit and put **all of it** in the repo: `CLAUDE.md` at the top level, plus the `docs/` and `design/` folders.
3. Open the repo in Claude Code.
4. Paste **Prompt 0** from `docs/PROMPTS.md`. Answer anything it asks for, such as accounts or names.
5. When a phase is finished, try it, then paste the next prompt. One phase at a time.
6. After Prompt 7, bring `REVIEW.md` back to Claude for review **before** anything goes live.

## Note on the design files

The `design/*.dc.html` files come from the design canvas and need the canvas to run. Opened on their own they won't display properly. Claude Code reads them for layout, wording and behaviour. To see them working, use the canvas link above.
