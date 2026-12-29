# Shipping gates, capture and the checklist

For a custom rigged machine, see `vendor/anymachine/SKILL.md` for overlap sweeps and GLB re-import checks.

## Shipping gates

1. Run `gm check`; fix every L0 failure. After building, run `gm check boot --dist dist` before marking the game ready; fix a blank frame or missing readiness at either viewport.
2. Build a separate test-mode build with `pnpm exec vite build --mode test --outDir .gm-test-dist`, then run `gm test --serve .gm-test-dist --ticks 3600`; fix every L1 failure. Keep the published `dist` intact for the boot check. `gm test` exits on its own; never wrap it in a wait; on a stall exit, read the diagnostic.
3. Fix the first new console error before investigating anything after it.
4. Run `gm options check` on any option set before it reaches the creator; a rejection in `design/feedback.json` blocks it.
5. Commit tracked visual changes, then run `gm run --verify-source --frames 0,2,5` (host frame's top bar, Pause and touch overlay at 390x844, 844x390, 820x1180 and 1180x820; `--viewport all` adds desktop) and make the sheet with `gm shot --sheet shots/`.
6. After your last `gm run`, look at every still you added:
   `python3 .claude/skills/gm-image-mock/scripts/request-mock.py --kind look --out looks --ref <still> --ref <target> --prompt-file <questions>`.
   Make each ticket screen's comparison with `gm look sheet <screen> --still <png>` and look at the sheet. After committing any tracked captured stills, run `gm look scope add <screen> --still <png>` for each ticket screen (repeat `--still` for its looked-at stills), commit `design/look-scope.json`, then run `gm look check --changed` plus `gm look score`/`gm look judge` on those screens. Inherited gaps do not block. If the look broker fails, report the gate as blocked, never as a pass.
7. Commit every file the PR links under `review/<ticket>/`; `gm look evidence --body <pr-body.md>` fails otherwise.
8. Run `gm qa playtest <game> --all-modes` after building and look at every mode's stills and clip: [every-mode](../gm-qa/references/every-mode.md). On a fail, fix the worst line, rebuild and rerun before shipping. Report each `unchecked:` line as unchecked.
9. Any scene with a map (a town, yard, village, biome, building): run `gm verify scene <game> <scene>` (a bare name reads `maps/<scene>.json`; add `--under <map.json>@dx,dy` for a surround drawn beneath, `--zoom` and `--center x,y` for the game's camera, `--mock <png>` for the approved mock, plus `--mock-character <px> --character-height <px>` to compare character size, `--frame <png>` (a render at the same camera) to check that the tagged `exit` and `landmark` pieces are lit, `--overlay <png>` to draw each finding on the map, numbered by rank; open it). It checks connected fence and wall runs, closed buildings with roof and door, overlap, facing, routes from the spawn, natural dressing, landmarks in view at twice the hero's height, and lit exits. Fix from the top of its ranked list; `--json` or `--out <base>` gives the same list as data. Exit 1 means a failing high finding (the report is still printed); exit 2 is bad usage. A failing high finding blocks shipping; one you cannot fix this round goes in `--allow <finding id>` (repeatable; prefer the finding id from the report, since a check name such as `connected-runs` waives that whole check) and in the review's known limitations. `facts/unmeasured-edge` (high) means those runs went unchecked: list it as unchecked, never as a pass.

A report budget whose status is `over` blocks the PR. Name the tier and measured value. List `unknown` under unchecked.
Frame cadence and hitches: `gm perf --frames --scenario stress` (gm-performance); its exit 3 is unchecked, not a pass.
Sound evidence: `gm run` records no audio; use `gm-audio` `references/verify-and-review.md` (a `gm trailer` capture).

## Look

- To inspect a local build in the real signed-in app with player input, use `gm qa drive --app https://<app>/play/<slug> --journey <journey.json> --viewport phone`. To exercise a controller, use `{"do":"pad","buttons":[0],"axes":[-1,0],"holdMs":150}`; the first pad step needs a button to claim it. See `gm-qa` for setup, step details and limitations.
- `gm qa open`, `gm qa drive`, `gm qa room` and `gm qa frame-check` resolve a configured games-host build URL through the signed-in app shell. Set `OGM_GAMES_ORIGIN` in `api.env` and the tailnet preview `OGM_WEB_PREVIEW_ORIGIN` in `web.env` (QA opens it, never the public Netlify app; #2999) and keep a current QA session in `qa.env` for solo checks. Hosted room checks require one `--storage-states` entry per distinct authorized player.
- For every layout change, mark the board element with `data-gm-play-area` and run `gm look shell` at all four viewports. Read its board fill and horizontal offset numbers; the default gate requires at least 0.90 fill and at most 0.05 offset. For a fixed-aspect board set `data-gm-play-area-aspect` to width divided by height; fill must then reach 90% of the largest rectangle of that aspect that fits. `gm check` builds and captures a fresh verification `dist`, then restores the previous `dist`; the package build script must invoke the game builder directly, not `gm build`. Prepare generated assets with the game's own asset-build settings first. Set `playArea.tap` in `gm.manifest.json` to the `>`-separated actions that enter play; optional `playArea.minFill` and `playArea.maxOffset` override the defaults. Declare reserved vertical control bands in CSS pixels on the board as `data-gm-control-top` and `data-gm-control-bottom` (safe-area insets are measured separately). Each captured screen reports the board separately: a clipped board or visible UI overlapping it fails before fill is reported. Mark intentional DOM overlays with `data-gm-overlay-allowed`; canvas UI can report its bounds through the SDK `reportUiSprites` API. `gm look shell` skips inactive title, menu, or editor screens when another screen in that viewport has an active board. The final tapped gameplay screen (or play screen when no taps are configured) must have an active board; otherwise `gm check` fails the gate. Games without a play area may set `playArea: false` to skip the board measurement, or `playArea: { "disabled": true, "tap": "Play>Start" }` to skip it while still capturing a journey; the image distortion gate still runs.
- Capture the touch phone and tablet stills, both orientations. Read every tile, name the worst defect first, and fix image distortion reported by `gm look shell` or `gm check` at every viewport.
- Motion: a timeline (a follow camera is drawn twice to settle its lag); small events: `--inputs`, closer `--frames`.
- After input: `gm look shell --dist <dist> --out <shots> --scenario <name> --input 'key:ArrowLeft,wait:200,key:Space,wait:600' --mp4`. Steps run once per viewport after the game is ready and any `--tap` menu journey. `tap:<x>:<y>` uses game-frame CSS coordinates; `wait:<ms>` waits. The play still (or ingame still after a menu journey) shows the resulting state, and the MP4 includes the sequence.
- Check the title, main play state, first action, HUD, and any changed scene or screen.
- Treat the sheet as the source of truth. Do not infer appearance from scene objects or source code.
- A model looks black, flat, or wrong? Open `.claude/skills/vendor/gamedev/threejs-materials-lighting/SKILL.md`.

## Binary visual checklist

Copy this into the PR and answer every line from the sheet:

```md
## Verify

- Blank frame? yes/no
- Missing texture or magenta surface? yes/no
- Clipping, z-fighting, or floating object? yes/no
- Text cut off or unreadable? yes/no
- HUD overlaps play on phone? yes/no
- Placeholder primitive or debug gizmo visible? yes/no
- Entity stuck, teleporting, or ice-skating? yes/no
- Animation and movement speed disagree? yes/no
- Worst visible defect: <one sentence>
- Evidence sheet: <committed path under review/<ticket>/>
- Unchecked: iPhone Safari, sound, <anything else not run>
```

The scoped visual gate, `gm check`, `gm test`, console errors, and budgets block shipping, not live prototype review. A playable build's prototype review, and what that must hold: `gm-design-review`.

Experiment tickets also post captures on the issue.

## Rules

- GPU Chromium is the default. Use SwiftShader only when the environment requires it and record that fact.
- Wait up to 10 minutes for a capture slot. If a capture process stays at 0% CPU for 10 minutes, kill it by PID and retry once. If GPU startup stalls, rerun with `GM_VERIFY_SOFTWARE_GL=1` and record the fallback.
- For app-shell touch stills without a QA account, use `gm look shell --dist <game/dist> --out <directory>`; use `--scenario <name>` to start in the slice under review (the same entry its review card plays; prefer it to a long `--tap` journey), `--tap 'Play>Endless'` for successive game actions, `--edit` for the editor, and `--mp4` for motion. The shell mocks sign-in and game APIs: report it as local, not production or Safari.
- Exit 3 means the total timeout expired. Stderr identifies the capture stage and viewport; the command publishes stills only after every requested view succeeds. A missing or inaccessible Chromium executable is reported by Playwright; it must be installed and executable in the worker sandbox. A missing `index.html` or `design/design.json` means the game needs a build first. Browser and game-resource errors appear on stderr. If the system temporary directory is unavailable, scratch files use the workspace and capture slots are shared within that workspace (`.gm-verify-runtime`).
- Never install software or add a paid visual judge to verify a game.

**Seeing your own output.** Numeric checks (luminance, colour counts, magenta) never prove a frame looks right. If you cannot view images yourself, run the `gm-image-mock` look request on each still beside its target mock and put its answers in the evidence; fix every defect it names and look again until it answers `VERDICT: pass`. Creator preferences are in `preferences/`; use `gm prefs list` for applicable entries and `gm prefs check` for conflicts.

For a review card Play link, run `gm qa review-play <exact-play-url> --storage-state <qa-state> --json`: WebKit at 390×844, 3× with touch is the gate. It fails a link whose game did not start its `scenario=`, and a snapshot link (`?build=<id>&snapshot=<id>`, the link "Share this moment" and bug reports carry) that did not land at its moment; `scenarioUnchecked` (a build that declares no scenarios) goes on the card as a limitation. A missing or failed WebKit result is not a pass; Chromium is supplemental. The reported DOM image bytes estimate excludes canvas, CSS images and GPU textures.

Snapshot links that include unpublished editor changes require draft access to the game, which includes QA accounts. Verify with the account that will use the card.

Pixel-art canvases: `gm look shell` reports the device-pixel scale at each captured screen, including 390×844 at DPR 3, tablet and desktop. A fractional scale fails the capture; use `fitIntegerPixels` and redraw at its reported scale. A canvas absent from the capture is unchecked.
