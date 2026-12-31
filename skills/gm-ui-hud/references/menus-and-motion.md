# Menus and UI motion

Menu input (focus, keyboard, pad, touch) is gm-input's `createMenu`; this file is layout, flow and motion. The game's
approved kit and the picked mock decide the look; these are defaults when nothing approved says otherwise.

## Flow

- Model screens as a stack (title → play → won/lost), as `createMenu` does: the top screen takes input, Back pops it.
  The host's pause dialog sits above everything and is never part of the game's stack.
- One primary action per screen, the largest control, where the thumb rests: bottom centre in portrait, bottom right
  in landscape (outside the 140 × 200 control corner when gameplay controls show; on menus the game sets `'none'` or a
  menu set, so the corner is free). Mark it `data-gm-primary`.
- Every screen focuses a control on open; nothing selected means a pad player is stuck.
- Locked things say how to unlock them in a few words ("Clear stage 9"), not only a padlock.
- Won and lost screens give one way forward first (Retry, Next), then the rest. A reward moment may take the full
  screen, stamping its parts in one beat at a time, and any tap skips to the end state.
- A real in-run choice (pick one of three upgrades, a radial wheel) is a menu: it pauses or slows the run on purpose.
  A radial wheel slows the world (RDR2 and GTA V do; the slow-mo plus grey filter is the convention), selects by stick
  angle in equal sectors once the stick passes a magnitude threshold (start at 0.5, a tunable), keeps the last sector when the stick
  recentres, and confirms on release. Cap a wheel at 8 slots.

## Layout that survives another screen and another language

- Pin each part to the corner or edge it belongs to and set its origin to the same corner. Numbers from the middle break on
  the first other ratio.
- Resize moves things, never rebuilds them: focus, scroll position and typed text stay.
- Keep texts in one table, apart from the layout. The box fits the text, not the text the box: German is about 30 % longer
  than English. No button with a fixed width.
- Never build a sentence from pieces ("You have " + n + " lives"): the order and the plural differ. Format numbers and dates with `Intl`.
- Where the language runs from right to left, mirror the layout, but not clocks, media buttons or the game's picture.
- Test with every text 40 % longer and `textScale` at its highest: nothing cut, nothing overlapping.
- A marker over something in the world is held at the screen's edge with an arrow when that thing leaves the picture.

## Host Back

Open each menu with `createMenu` and it gets the host Back by itself. Pass `rootScreen: true` on the title and on a
choice that is part of live play (an upgrade draft), and `onBack` to go one level up; without it Back reloads to the
title. A screen drawn without `createMenu` uses `HostApi.back`. List screens no mode path passes through in the
manifest's `screens` (`{ id, tap }`) so the play check walks them. The game menu's Leave game is the host's.

## Motion timings

Pick four or five durations and reuse them; consistency reads as quality. Arrivals ease out, exits ease in and are
shorter; only solid objects (buttons, cards, stars) overshoot.

| Motion | Duration | Curve |
|---|---|---|
| Press down | 60–100 ms | ease-out, scale 0.94–0.96 |
| Release | 120–180 ms | back-out (overshoot ~1.5) |
| Toggle, tab | 120–200 ms | ease-out |
| Popup in / out | 200–300 ms / 120–180 ms | back-out from scale 0.8 / ease-in |
| Screen change | 250–400 ms | ease-in-out |
| List stagger | 30–60 ms apart, total under 600 ms | ease-out |
| Count-up, bar fill | 300–800 ms | ease-out; a ghost bar may trail a loss |
| Attention pulse | 1.2–1.8 s loop, scale 1 → 1.05 | ease-in-out; one per screen |
| Refusal shake | 250–350 ms, 6–10 px, 3–4 swings | decaying; with a reason in words |

Nothing that answers a tap may hold input for more than about 500 ms. Run UI motion on unscaled time so menus move
while the world is slowed. Under `reduceMotion`: no pulses, shakes or slides; fades of 150 ms at most, values change in
place. (Timings: ahmed1921/mobile-game-ui-skill `references/motion-and-vfx.md`, MIT, checked 2026-12-02; Material and
Apple motion guidance agree on the ranges.)

## Loading and handover

Declare `loading.landscape` and, when available, `loading.portrait` in `gm.manifest.json`. Put the PNGs in
`public/media/` and use `media/` paths in the manifest. Prefer 16:9 landscape and 9:16 portrait artwork.
Set `logoInArt: true` if the artwork includes the title. Missing or mismatched portrait artwork is centred over
a blurred fill without stretching. When providing portrait art, also declare `images.loading` with `per-ratio`
variants for phone portrait, phone landscape, tablet portrait, tablet landscape and desktop at their display ratios.
Keep the subject in the centre 70%, leave room for the centred shell logo and keep the bottom 20% clear for progress.
For asynchronous startup, set `runtime.hooks.ready = false` before work and `true` only after the first frame renders.
Run `gm check`.

Measure three moments, each from the tap on Play: something visible answers, the first control works, play can begin.
A single "loaded" time hides which one is slow.

- A load is stuck when nothing useful has arrived for a while, not when it has taken long. Every finished file starts that
  timer again.
- After "try again", ignore what the first attempt still delivers. Number the attempts and compare.
- After a retry or a restart there is one scene, one loop and one set of input handlers. Count them in a test.

## Placeholder to live

A poster, loading image or placeholder hands over to the live view with no cut, dim or freeze: render the live view
opaque underneath, fade only the top layer, match the framing exactly, and start audio at once (preference
`seamless-transitions`).

## Prompts and labels

Controller prompts are icons, never letters (gm-input). Button labels are one or two words; icon-only buttons keep
their words in `aria-label`. No tagline under the title, no helper sentence under a button.

## Under the editor's message bar

In the editor's Play a message bar lies over the bottom of the screen. A game that keeps everything a player reads or
presses inside `viewport.safe`, on every screen, menus too, puts `safe-area` in the manifest's `capabilities`: it then
fills the screen, and `safe.bottom` includes the bar, in Edit as in Play. Without it the game's frame ends above the bar.

Add it only when `OGM_TEST_GAME_BUILD=<dist> pnpm --filter @ogm/web e2e editor-message-bar.spec --project phone` passes on
the build. The test opens the first screen only, and cannot see buttons drawn on a canvas: look at the other screens, and
at its two pictures in `apps/web/test-results/`, for anything to press under the bar.

## Sources

- Layout and languages: ideas from `game-ui-ux` in gamedev-skills/awesome-gamedev-agent-skills@184b72be (Apache-2.0,
  Copyright 2026 Abhishek Barali; licence and list of changes in `vendor/gamedev/`).
- Loading: ideas from `loading` in ndragun92/gamedev-craft@3657dd66 (MIT, Copyright (c) 2026 Nemanja Dragun;
  [licence](../../gm-core/references/licenses/gamedev-craft.txt)).
