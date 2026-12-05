# Chairline — Design System v1

The look: a private members' ticket. Quiet, confident, expensive. No gradients, no emoji, no bouncy animation, no rounded "app" pills on guest screens. Thin lines and big type do the work.

Visual reference: the design canvas (link in README) and the files in `design/`.

## Fonts (Google Fonts)

```
https://fonts.googleapis.com/css2?family=Instrument+Serif:ital@0;1&family=Geist:wght@400;500;600&family=Geist+Mono:wght@400;500&display=swap
```

| Role | Font | Use |
|---|---|---|
| Display | Instrument Serif 400 (and italic) | Headlines, guest names on board/TV, shop name, big position number |
| UI | Geist 400/500/600 | Body text, buttons, form fields |
| Data | Geist Mono 400/500 | Times, timers, counts, labels in caps (`LIVE · 7 WAITING`), ticket number |

Scale (px): 11 mono labels · 13–15 body · 16 inputs (never smaller — stops iOS zoom) · 20–34 headings · 46–76 page headlines · 128 ticket position.
Mono labels: uppercase, letter-spacing 0.08em.

## Colour tokens

| Token | Hex | Use |
|---|---|---|
| ink | `#0B0B0C` | Dark background (guest join, ticket page, board, TV, settings) |
| surface | `#141416` | Sheets, selected cards, inputs |
| surface-2 | `#1A1A1D` | Message preview, avatars |
| line | `#26262A` | Borders on dark |
| line-soft | `#1E1E21` | Row dividers |
| text | `#EDEBE6` | Primary text on dark; primary button fill |
| text-2 | `#A9A6A0` | Secondary text on dark |
| muted | `#8E8B85` | Labels on dark |
| bone | `#F1EEE7` | Ticket card, "Your turn" page, TV QR panel, print |
| bone-ink | `#121210` | Text on bone |
| bone-muted | `#6E685E` | Labels on bone |
| bone-line | `#D9D3C7` / dashed `#CFC8BA` | Lines on bone |
| accent (house colour) | default `#C9A96E` on dark, `#7D5F2C` on bone | Progress, "First free" wait, highlights. **Per shop**: owner picks it. |
| ok | `#7FC79A` | Live dot, FREE |
| warn | `#E2C48A` on `#2A2418` | PAUSED, TEXTED chips |
| danger-soft | `#E9A99E` | Leave / give up, errors |

Contrast: all text ≥ 4.5:1 against its background. Check custom house colours; if a shop's colour fails on ink, darken/lighten automatically for text use.

## Components

- **Primary button**: height 52–56, radius 12, fill `text` on dark (ink text) or `bone-ink` on bone, Geist 600 15–16px.
- **Secondary button**: same size, transparent, 1px border (`text` or `#34343A`), Geist 500.
- **Text button**: underline offset 4px, muted colour (for "I can't make it", "Give it up").
- **Barber card** (join): 108px tall, radius 12, border `line`; selected = border `text` + surface fill + avatar inverted.
- **Service row**: 48px, radio 18px (selected = 6px ring), divider `line-soft`.
- **Ticket**: bone card radius 18, perforation = dashed line with two ink half-circles cut into the edges, stub with three mono-labelled fields.
- **Progress**: 4px segments, gap 4, filled = accent.
- **Chips**: 24px, radius 12, mono 10.5px caps.
- **Bottom sheet**: surface, top radius 22, grab handle 36×4, dim backdrop `rgba(5,5,6,.66)`.
- **Toast**: bone/text fill, ink text, radius 12, 52px; optional Undo button (ink). Auto-hide 2.6 s (4 s with Undo).
- **Chair card** (board): 176px, radius 14; in chair = surface fill; free = green-tinted border `#3A4A3F`; break = faint border.
- **Join switch** (Join the line / Book a time): two equal halves, 48px, radius 12, 1px `line` border; selected half = surface fill + `text` border; mono 11px sub-line under each ("≈ 20 MIN" / "PICK A TIME").
- **Day strip** (booking): horizontal scroll, cells 56×64, radius 10; mono weekday on top, serif date number below; selected = `text` fill with ink text; closed = 35% opacity, not tappable.
- **Time grid** (booking): 3 columns on phone, cells 48px, radius 10, Geist Mono 15px ("3:40"); selected = `text` fill; group labels Morning / Afternoon / Evening as mono caps.
- **Booked card**: same family as the ticket (bone, perforation, stub), but the big number is the time in Instrument Serif (`3:40` + small mono `PM`) instead of the position.
- **Booked row** (board strip): 52px, time in Geist Mono 15px at the left, a 3px accent rule down the left edge to mark it as a booking.
- **Pairing code** (TV): Geist Mono 500, about 140px on a 1080p screen, letter-spacing 0.12em, split 3 + 3 with a gap; bone panel; a thin progress line under it counts down the 10 minutes.
- Touch targets ≥ 44×44 everywhere. Inputs 48–50px, radius 10.

## Motion

Only functional: 150–200 ms fades for sheets/toasts, progress segments fill with a 300 ms ease. No bounces, no confetti. Respect `prefers-reduced-motion`.

## Voice

Short, calm, a little formal. "Take your place." "Book a time." "Head back now." "It's your turn." Never exclamation marks. Never "Oops".
