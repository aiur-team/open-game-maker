# Every mode: `gm qa playtest`

Open before a Play link, at each rung checkpoint from prototype on, and when a game CI run of it is red.

`gm qa playtest <game dir> --all-modes --seed 1` plays each mode in `gm.manifest.json` `modes[]` (its `tap` path from
the title) in the app shell at the four review sizes, with a seeded bot pressing the keys in `controlBindings`; with
none, it touches the on-screen controls of `inputs.controls` (`gameplay` set: stick pushes, a tap on the second stick
for `secondStickTap`, the buttons), and taps the board only when neither is declared. It plays `--seconds` (15) per
mode and size; `--url <build>` plays a hosted build in the signed-in app instead of `dist` (it needs a current session
from `ops/bin/ogm-qa-signin`). Stills, a clip per mode and `playtest.json` go to `<game>/shots/playtest/`. It fails a run on a load stall, a tap path it
cannot follow, a console error, a movement stick or every action control it never found on screen (each run lists what
it `played`), no board or more than one (`[data-gm-play-area]`, unless `playArea: false`; a game played through its
controls is checked only when it marks one), UI over the board, text a long press selects (put `user-select:none` and
`-webkit-touch-callout:none` on `html, body`), a missing
clip, and any `ok: false` from the game's `qa.invariants()`. A game with no `modes` or no invariants reports
`unchecked`, not pass: list its modes and return state rules (one board, pieces inside it, no
negative currency, a draft hand of distinct options; progression rules: `gm-progression`). Read `playtest.json` and
each mode's stills; replay a failure with the same `--seed` after the fix. Judging the output: `gm-playtest`.

- A mode in `gm.manifest.json`: `"modes": [{"id": "both", "label": "Both", "tap": "Play>Endless>Both>Play"}]`; `tap` is
  the exact on-screen text, separated by `>`.
- Invariants on the mounted instance, one entry per state rule:
  `qa: { invariants: () => [{ name: 'one piece per cell', ok, detail }] }`.

## Sound interruption and two devices

Both play a built game's first mode (`--mode <id>`: another) on a phone in the app, and write `shots/<check>.json`.

- `gm qa sound-resume <game dir>`: stops the app's sound during play, once with the page open, as a call does, and once
  with a trip to another app. After each, a tap in the game has to bring sound back within 2 s. A real call or Siri
  still needs a real iPhone.
- `gm qa two-devices <game dir>`: one account opens the game on a second device and plays there while the first is still
  on. The second has to save, the first may send no save over its lease, and neither may show "Save failed".

Exit 75 here: the game made no sound, or a device never tried to save.

## Old saves on a new build

Before publishing a build that changes `saveSchema`, load copies of real saves from every version that `migratesFrom` still
accepts: an early one, a late one, one from the middle of a run. Close the game during the upgrade and load again; load the same save twice. Each
time progress, currency and unlocks are all there (idea from `shipping` in ndragun92/gamedev-craft, MIT).
