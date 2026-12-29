---
name: gm-qa-reach
description: Load when a screen, menu or control changed. Play a built game in the app shell with the keyboard alone, then touch alone, to find screens where no input does anything.
---

# Can the game be played with the keyboard alone, and with touch alone?

`gm qa playtest` uses the keys or the on-screen controls, never both, and leaves out Confirm and Back. `gm qa reach`
opens the build once for each way of playing, sends every input it has, and stops at the first screen where none of them
does anything.

```bash
gm qa reach <built game dir>                          # keyboard, then touch, 60 s each
gm qa reach <built game dir> --by keyboard            # one way
gm qa reach <built game dir> --scenario arena         # start in a declared scenario
```

Run it before a Play link, and after a change to a game's inputs, menus or title. `--seconds` sets the play time.

## How it decides

- The inputs come from the build's `manifest.json`: one key for each action in `controlBindings`; every stick direction
  and button in `inputs.controls`. When no on-screen control helps, it taps the picture row by row.
- The keyboard way starts without a click, as a player at a computer does. In the app's own text box it presses Enter or
  taps Done.
- It first watches the screen without touching anything. An input counts as answered when the picture then changes
  beyond that and stays changed for a second, so a flash or a blinking prompt is no answer. The app's notices, on-screen
  controls and pause menu do not count.
- When nothing answers, it waits 6 s and tries everything once more, so a short scene is not called dead.

## Read the result

| Exit | Meaning | Do |
| --- | --- | --- |
| 0 | Every screen it met answered, each way. | Look at `<way>-end.png`: it shows how far the run got. |
| 1 | A screen answered nothing. | Open `<way>-dead.png`, then play up to that screen by hand with only that input. |
| 75 | A way was not played, so nothing is proven. | Read the reason. A build without `controlBindings` has no known keys. |

`reach.json` in `--out` (default `shots/reach`) counts the answers of each input and lists the ones that never answered.
That list is a hint, not a failure: an input may have had nothing to do on the screens it met.

## What it does not find

- A start button that takes no tap or click: `gm qa inputs`, which every release has to pass.
- A screen that reacts but cannot be left. The run goes on until its time is over.
- A dead screen whose picture keeps changing for good by itself, such as a long scene or a slow pan.
- A fault behind a screen the run did not reach in its time: start there with `--scenario`.
- Typing on a phone's own keyboard: that is `gm-qa-mobile`.

Start with the preferred tools for [QA and capture](../gm-core/references/external-resources.md#qa-and-capture).
Every skill: gm-core's [Load when… index](../gm-core/SKILL.md#load-when) (`gm skills search <words>`); every tool: [Other tools](../gm-core/SKILL.md#other-tools).
