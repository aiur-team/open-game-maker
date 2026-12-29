---
name: gm-qa
description: Use to QA a game build like a player before calling it done, after a publish, or when a creator says something "doesn't work on my phone" or "online is broken": boot it on phone and desktop, play journeys with real input, play every mode with the seeded bot, play a room across devices, open the published game from the owner's tile on iPhone WebKit, look, and report pass or fail per step.
---

# QA a hosted build

`gm-verify` checks a local build through test hooks. The qa commands play the **hosted** build the creator plays, with real
keyboard, mouse and touch input and no hooks, at `https://<games-host>:10000/g/<game>/<build>/`. Every command writes
into one run directory (`--out`, default `shots/qa`) so `gm qa look` sees the whole run.

## The run

1. `gm qa open --url <build>`: boots phone and desktop. Fails on a non-2xx page (a 502 from the games host), a console
   error, no WebGL, a blank frame, or no first
   frame before `--timeout`. Read `open-phone.png` and `open-desktop.png` before going on.
2. `gm qa drive --url <build> --journey games/<name>/qa/journeys/<j>.json`: plays one solo journey and records
   `journey.mp4` and `journey.gif`. A missing expect fails the journey and stops it there, with a `fail-<n>.png`; a
   console error while it plays fails it too.
3. `gm qa room --url <build> --journey <room>.json --clients 2 --storage-states <host-state>,<guest-state>`:
   provide one Playwright storage state per client, each signed in as a distinct authorized user; keep these files outside
   the repository. Seat 0 (desktop) creates the room, the others
   (phone, desktop, phone) join with what it read. Checks seats, the countdown within `countdownSpreadMs` on every
   client, seat 0's move seen by the others, and the last seat dropping and rejoining. Writes `room.png` (tiled) and
   `room.mp4` (stacked). `gm qa room --local` runs this game's local build through the seeded network simulator
   (four clients or `--clients 2-4`, `--link bad` adds latency, loss and a drop, `--seed <n>` picks its seed,
   `--start <name>` a team layout from the game's `qa/starts.json`, format in `gm-multiplayer-ready`) instead, and fails
   when the game shows no `playerIndex` avatar (still on its menu); it runs only from a core checkout, so a game instance uses `--url`. Run
   `gm build assets` first so the build's asset manifest names every asset.
4. `gm qa look`: writes `look/requests.json` (at most 6 images a request) from every expect that carries `look` and
   every rule in `design/feedback.json`. Open each request's images, answer each id in `look/answers.json` with
   `{"pass": true|false, "note": "..."}`, worst defect in the note. Never answer a still you did not open.
5. `gm qa look --report`: writes `qa-report.md`, pass or fail per step. Exit 0 only when every step passed and every
   look was answered yes; an unanswered look, a look whose still changed since it was answered, or a missing clip
   reports `unchecked` (exit 1), not pass.

The Executor runs all four against a game's newest build with
`ops/bin/ogm-qa <slug> --storage-states <host-state>,<guest-state>` on the host.

## Every mode: `gm qa playtest`

`gm qa playtest <game dir> --all-modes --seed 1` plays each mode in `gm.manifest.json` `modes[]` (its `tap` path from
the title) in the app shell at the four review sizes, with a seeded bot pressing the keys in `controlBindings`; with
none, it touches the on-screen controls of `inputs.controls` (`gameplay` set: stick pushes, a tap on the second stick
for `secondStickTap`, the buttons), and taps the board only when neither is declared. It plays `--seconds` (15) per
mode and size; `--url <build>` plays a hosted build instead of `dist`. It fails a run on a load stall, a tap path it
cannot follow, a console error, a movement stick or every action control it never found on screen (each run lists what
it `played`), no board or more than one (`[data-gm-play-area]`, unless `playArea: false`; a game played through its
controls is checked only when it marks one), text a long press selects, no `-webkit-touch-callout: none`, a missing
clip, and any `ok: false` from the game's `qa.invariants()`. A game with no `modes` or no invariants reports
`unchecked`, not pass: list its modes and return state rules from `qa.invariants()` (one board, pieces inside it, no
negative currency, a draft hand of distinct options; progression rules: `gm-progression`). Read `playtest.json` and
each mode's stills; replay a failure with the same `--seed` after the fix. When to run it in a round: `gm-playtest`.

## Sound interruption and two devices

Both play a built game's first mode (`--mode <id>`: another) on a phone in the app, and write `shots/<check>.json`.

- `gm qa sound-resume <game dir>`: stops the app's sound during play, once with the page open, as a call does, and once
  with a trip to another app. After each, a tap in the game has to bring sound back within 2 s. A real call or Siri
  still needs a real iPhone.
- `gm qa two-devices <game dir>`: one account opens the game on a second device and plays there while the first is still
  on. The second has to save, the first may send no save over its lease, and neither may show "Save failed".

Exit 0 passes and 1 fails. 75 proves nothing: the game made no sound, or a device never tried to save.

## The real path

"Working" means it boots on iPhone Safari (WebKit) through the signed-in app, as the owner and as a player
(Kevin, 2026-11-29); Chromium QA alone never counts. Automated checks open the tailnet preview (pre-prod staging,
same API and games host as prod), never the public Netlify app (Kevin 2026-12-14, #2999). After a publish, on the host:

- `gm qa health-check <game id> <build id> --role owner --device iphone --expect-build --out <dir>` opens the game
  from its real signed-in tile in iPhone WebKit with the owner's provisioned session
  (`~/.config/ogm/env/qa-health-owner.env`) and fails on HTTP errors, console errors or no ready frame. A failure
  across an API restart is `inconclusive-host` (exit 75), never a game failure: check again a minute later. Run
  `--role player` too for a game they can open. A private game needs Play access first.
- `gm qa play-check <game id> <build id> --out <dir>` plays the published build in the production app shell at phone
  portrait and landscape. Exit 75 is a host problem (the internal API stayed down through 2 s, 5 s and 15 s retries),
  never a game failure: play it again later.
- `gm qa load-bar --game <slug> --role <role> --out <dir>` opens the game in the signed-in app in phone-size WebKit,
  records every loading-bar value and a clip, and fails when the bar stands still for over 2 s and a third of the load.

All three are WebKit or Chromium on the host, not a physical phone: report iPhone Safari on a real device, and sound, as
unchecked until the creator or a device run confirms them.

To play a local `dist` in the real signed-in app shell, run from the game directory:
`gm qa drive --app https://<app>/play/<slug> --journey qa/journeys/<j>.json --viewport phone --out shots/qa`.
The command loads the reusable Playwright state from `~/.config/ogm/qa/storage.json` (or `--storage <path>`),
checks `/api/v1/me`, and substitutes the local build for the game's frame. It records the journey, console errors,
stills and clip as above. Text and selector steps target the game frame; coordinate taps and swipes use the whole phone
viewport, while pixel expectation regions are fractions of the game frame.
Use `--viewport phone-landscape` for landscape, or `tablet` and `tablet-landscape` for tablet sizes.
Review `journey-result.json` and the stills. An absent or expired session is a failure: on the host,
refresh it on the host with `ops/bin/ogm-qa-signin` (QA accounts have no other sign-in). The session file is a credential; keep it
private and outside the repository. This run does not test the deployed build or a physical phone.

A milestone gate (`qa/gate`) fails without a `gm look sheet` per approved screen for the build under test; capture
the signed-in app with `gm run --frame app` (storage state from `ops/bin/ogm-qa-signin` on the host).

## Old saves on a new build

Before publishing a build that changes `saveSchema`, load copies of real saves from every version that `migratesFrom` still
accepts: an early one, a late one, one from the middle of a run. Close the game during the upgrade and load again; load the same save twice. Each
time progress, currency and unlocks are all there (idea from `shipping` in ndragun92/gamedev-craft, MIT).

## Journeys

A journey is JSON in `games/<name>/qa/journeys/`. It follows a path of edges in the game's flow diagram
(`design/flow/flow.md`), and the journeys together cover every edge. Points and regions are viewport fractions, so one journey fits both
sizes. `{name}` is a value a `read` step saved; room journeys also have `{clients}` and `{seat}`.

A handheld solo journey sets `"profile": "miyoo-mini-flip"` or another input profile ID from
`packages/host/src/profiles/`. The profile sets the screen size and the available buttons and sticks. Use positional
button names such as `"east"`, `"up"`, and `"menu"` so a journey works with the device's printed labels. Press a
button in the first pad step after navigating to claim the fake controller on the host page.

| Step | Does |
| --- | --- |
| `{"do":"click","text":"Play"}` / `"selector"` | mouse click on visible text or a CSS selector |
| `{"do":"tap","text":"Play"}` / `"at":[0.5,0.8]` | touch tap on a phone, click on a desktop |
| `{"do":"press","key":"ArrowLeft","holdMs":80,"times":2}` | real key down and up |
| `{"do":"pad","buttons":[0],"axes":[-1,0],"holdMs":150}` | hold standard gamepad button indices and axes, then release; the first pad step needs a button to claim the controller; `holdMs` is at least 50 |
| `{"do":"swipe","from":[0.6,0.4],"to":[0.3,0.4],"ms":200}` | a CDP touch swipe |
| `{"do":"expect","text":"GO","pixels":"changed","region":[x,y,w,h],"timeoutMs":10000,"look":"..."}` | waits; fails when not met |
| `{"do":"read","as":"code","selector":".code"}` / `"url":true` | saves text or the page URL for later steps |
| `{"do":"goto","url":"{link}"}`, `{"do":"wait","ms":500}`, `{"do":"shot","name":"end"}` | navigate, pause, still |

`pixels: "changed"` compares against the frame before the latest input, so put it right after the input it checks;
`nonblank` fails a flat frame. Wait on text or pixels, never on a long `wait`. Give the first expect a long
`timeoutMs`: a hosted build loads its assets first. A `look` is a player-facing question about that moment ("Did the
piece land where the buttons sent it?"), answered from its still.

Journeys cover the session and meta loops too, not only menus. Where the game has them, one journey plays a run to
its first reward choice and picks with real input (`look`: "Did the pick apply without stopping play for long?"),
one waits through a wave into its breather, and one dies and retries (`look`: "Was it clear what killed you, and
were you playing again at once?"). A `goto` to the build URL plus `?scenario=<name>&seed=<n>` reaches a late moment;
a scenario keeps no saves, so the journey that proves an unlock survives a reload boots normally in the `--app` run.

Blobs' journeys (`solo-cpu`, `online-2p`, `phone-touch`, `laptop-keys`, `hud-clear`) are in `journeys/blobs/` beside
this skill: the examples to copy, and the set to keep in `games/blobs/qa/journeys/`. `laptop-keys` and `phone-touch`
exercise gm-input devices and `hud-clear` proves gm-ui-hud's clear corners (the lower control corners, the top-right
Menu-orb zone, and the top-left Back zone when the game enables Back). The gamepad is injected, not a physical device.
A local scenario in WebKit: `gm perf --frames --scenario <name> --browser webkit` (gm-performance).

## Before reporting

- Name the worst visible defect first, from the stills and the clip, not from the step list. Use gm-playtest's
  playtest-notes block, so hosted QA and the local playtest share one report format.
- For a full two-account match with crossed-state evidence and a side-by-side clip, use `gm-qa-multiplayer`. A room run proves rooms between browsers on one host. List WAN latency and a real phone as unchecked.
- `unchecked` in the report (no ffmpeg, an unanswered look) is not green: say what was not checked.
- After a publish that changes what the creator can do or see, the build's prototype review must be raised with
  this hosted build's play link and the run's clip, and its works and limitation lines must hold on the hosted
  build (`../gm-core/references/decision-inventory.md`). None raised is a fail line: raise it, or tell the Executor.

## Other skills and tools
This skill's tools, preferred first: [external-resources.md § QA and capture](../gm-core/references/external-resources.md#qa-and-capture).
Every skill: gm-core's [Load when… index](../gm-core/SKILL.md#load-when) (`gm skills search <words>`); every tool: [Other tools](../gm-core/SKILL.md#other-tools). This skill uses `gm build assets`, `gm look sheet`, `gm qa drive`, `gm qa editor`, `gm qa health-check`, `gm qa look`, `gm qa open`, `gm qa play-check`, `gm qa playtest`, `gm qa room`, `gm qa sound-resume`, `gm qa two-devices`, `gm run`.
