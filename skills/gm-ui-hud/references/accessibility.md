# Accessibility floors for game UI

The host owns most settings (volume per bus, text size, reduced motion, remapping); the game must honour them. These
floors are checkable numbers; `gm check images` enforces the image ones (16 px text, 12 px icons, 4.5:1 and 3:1
contrast, 5% safe margin) for declared image slots.

| Topic | Floor | Source |
|---|---|---|
| Text size | at least 16 CSS px on a phone after scaling; scale with `textScale` up to 200% without clipping or losing content | OGM rule; XAG 101 (26 px at 1080p console, 18 px PC, scale to 200%) |
| Text contrast | 4.5:1 for body text, 3:1 for large text and icons, against the worst background frame; a plate or blur behind text over moving scenes | WCAG 1.4.3 / 1.4.11, XAG 102 |
| Colour | never the only signal: pair with shape, icon, pattern or text (teams, damage kinds, rarity, ready states) | XAG 103, WCAG 1.4.1, Game Accessibility Guidelines basic |
| Targets the game draws | 64 px primary, 44 px secondary, 8 px apart; never hover-only | OGM rule; Apple HIG 44 pt, WCAG 2.5.8 (24 px AA) |
| Flashing | no more than 3 flashes per second; no large saturated-red flashes; hit flashes are on the struck sprite only, 1–5 frames | WCAG 2.3.1, XAG 118 |
| Captions | on before any speech; at most 2 lines of about 40 characters; name the speaker when it changes; solid backing plate | XAG 104 |
| Motion | `reduceMotion` removes shake, pulses, slides and parallax in the HUD; camera shake is gameplay's to drop | WCAG 2.3.3 |
| Holds and mashing | any `hold` button needs a tap-to-toggle option, offered as a `gameOptions` toggle; no button mashing as the only way | Game Accessibility Guidelines intermediate |
| Timing | messages stay until read aloud at about 150 words a minute, at least 2 s; nothing essential hides on a timer during play | Game Accessibility Guidelines |
| Focus | every screen usable with only a pad or only a keyboard, with a visible focus style (`[data-gm-focus]`) | XAG 112 |

Report which floors a change was checked against and how (a `gm check images` run, a contrast reading from the still,
a keyboard-only journey); an unmeasured floor is unchecked, not passed.
