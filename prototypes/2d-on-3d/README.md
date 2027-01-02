# One 2D level, built on both foundations

A new game starts as 2D by default. It is drawn by Phaser, a 2D engine. This proof draws the same starter level with the
parts of the 3D starter (three.js) instead, seen straight from the side, so that the default can be chosen from measured
facts (its-everdred/open-game-maker#5218). No existing game was changed.

**Recommendation: keep the 2D starter as the default for now.** In the editor the two work the same. What 2D games lack
there comes from our own editor and settings, not from the engine, so changing the engine would not bring it. The 3D foundation downloads
less and starts sooner, but our tools for moving characters drawn as pictures and for tile maps work with Phaser only.

**What the agent says to a maker:** "Your game is seen flat, from the side, and you can still add light and effects later; if you might want to turn
the camera around one day, tell me now, and I'll build it in 3D from the start."

![The same moment in both](captures/same-moment.png)

[A clip of 6 seconds](captures/side-by-side.mp4): left the 2D starter, right the 3D foundation, with the same pushes. In
180 pairs of frames at most 135 of 307,200 pixels differed.

## The comparison

Middle of 7 runs, each in a fresh browser, the two in turn. **The browser had no graphics card and drew in software, so no
time here is a phone's. The times only compare the two.**

| | 2D starter | Same level on the 3D foundation |
| --- | --- | --- |
| Download, packed (gzip) | 590 KB | **320 KB** |
| Until it can be played, slow 4G and a processor slowed 4 times | 4.9 s | **3.0 s** |
| Until it can be played, no slowdown | 0.39 s | 0.32 s |
| Time between frames, phone-size screen, slowed 4 times | 16.7 ms | 16.7 ms |
| Work per frame: game / drawing | 8.8 / 3.2 ms | 8.7 / 2.5 ms |
| Memory: game data / page / drawing | 11 / 130 / 77 MB | 9 / 125 / 72 MB |
| Blurred pixels of the test chart, phone | 78% | 0% |
| Chart pixels that flicker while the camera moves, phone | 36% | 0.4% |
| Same two, 2D starter shown at a whole-number size | 0% and 0.4% | |
| Height of the phone screen that is used | 100% | 82% (also 82% for the 2D starter at a whole-number size) |
| Editor: change settings, place, select, drag, copy, delete, undo, test enemies, play with keys | all work | all work |
| Editor: turn a platform | no | no |
| Editor: make a new, empty scene | no | no |
| Light, particles and effects | SDK tools for both | the same SDK tools |
| Falling and landing | `fall` of the SDK | the same file |
| Level data | `design/level.json` | the same file |
| Moving characters drawn as pictures, tile maps | SDK tools | none in the SDK yet |
| Turning the camera later | draw the game anew | change the camera, then give things depth |

### What the numbers mean

- **Sharpness is a setting, not an engine.** The 2D starter draws a small picture and lets the browser stretch it to fill
  the screen, which blurs it. Shown at a whole-number size it is as sharp as the proof. The price is a border: 2 times
  instead of 2.44 times on this phone. The chart is the hardest case, with black and white pixels side by side.
- **The last 0.4%** is one column of pixels: the browser keeps positions in steps of 1/64 pixel. Both have it.
- **Drawing at the size of the screen costs.** With `?fine` the proof draws four times as many pixels on the phone: 21 ms
  of game work per frame instead of 8.7, and 1 frame in 20 or more came late (33 ms). Without it the picture is the same.

![A piece of the test chart on the phone](captures/phone-close-up.png)

### What the editor needs

The editor does not know the engine. It reads the word `dimension` in the game's settings as "which way is up":

- The proof says `2d`, although three.js draws it, and everything works as in the 2D starter.
- Built with the word `3d`, a platform can be dragged sideways but **not up**: the editor then thinks of a floor seen from
  above.
- "New scene" needs the word `3d` (`canCreateScene` in `apps/web`), a Map category and a game that reads drawn places. The
  turn handle and the light choice are lines in the game's settings, with code in the game that obeys them.

So these features can come to 2D games without another engine.

### What the SDK lacks for a 2D game on three.js

- The `side` camera looks down at a slant of 4 degrees and always shows 16 units from top to bottom. The proof has its own camera.
- The free camera for people who watch an edit knows only views from above. In the proof the picture stays still.
- `editorProjection` and `editorRings` only know a flat floor. The proof answers the editor itself; the editor draws the rings.
- Nothing plays a sheet of character pictures or draws a tile map.

### A later camera change, and moving an existing game

![The same level, lit, with the camera turned by 35 degrees](captures/camera-turned.png)

This is the proof with `?turn=35`. The camera and light took about 15 lines, because the proof draws boxes. Flat pictures
would look like cardboard from there and need models.

For the starter, 236 of its 1,106 lines were replaced by 273 new ones. Rules, level, controls and editor answers stayed.
That is the best case: the starter keeps its rules apart from its drawing, and has no pictures, animation, tile map,
particles or text. A real game must redo each of those that Phaser draws, and more where rules live inside Phaser scenes. Move a game only when its maker wants to turn the camera.

## When to choose again

Make the 3D foundation the default when the SDK has a straight side camera, character pictures and tile maps for three.js,
and a level with real pictures has been measured on a real phone. Until then, two smaller steps help every 2D game: an
offer of the whole-number size in the 2D starter, and "New scene" for 2D games.

## Not measured

- A real phone, a graphics card, battery, and Safari.
- A level with real pictures, animation, many enemies or sound. The starter has only plain rectangles.
- Light, particles and painted scenery running in the proof. That row was read from the SDK's code.

## Run it

From the repository root, with Node 24, after `pnpm install` and `pnpm --filter @ogm/contracts --filter @gm/sdk build`:

```sh
pnpm --dir templates/game-2d exec vite --config ../../prototypes/2d-on-3d/vite.config.mjs --mode draft
```

Opened by itself it shows the level and stands still: the app around a game hands it the keys, as with the starters.
Add `?turn=35` for the other camera.

How each number was made, with `out` as any empty folder:

| Command | What it does |
| --- | --- |
| `node prototypes/2d-on-3d/measure/build.mjs out` | builds both games, and copies with the test chart |
| `node prototypes/2d-on-3d/measure/measure.mjs out` | download: every file the published build asks for. Load: until the game says it is ready. Sharp: 24 screenshots in a row while the camera moves, each laid over the one before. Frames: 6 seconds of walking |
| `node prototypes/2d-on-3d/measure/stills.mjs out` | the pictures and the clip (needs ffmpeg) |
| `OGM_PROOF_BUILDS=$PWD/out GM_VERIFY_SOFTWARE_GL=1 apps/web/node_modules/.bin/playwright test --config prototypes/2d-on-3d/measure/editor.config.ts` | does the same things in the real editor with each build; run `pnpm --filter @ogm/web prepare:browser` first |

All values, with the lowest and highest run: [measure/results.json](measure/results.json). A test in
`packages/gm-cli/test/proof-2d-on-3d.test.ts` checks that the proof builds and has the starter's level.
