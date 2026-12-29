# Journeys

Open when a flow has to be played with real input: `gm qa drive` for one player, `gm qa room` for several.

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

Blobs' journeys (`solo-cpu`, `online-2p`, `phone-touch`, `laptop-keys`, `hud-clear`) are in `../journeys/blobs/`: the
examples to copy, and the set to keep in `games/blobs/qa/journeys/`. `laptop-keys` and `phone-touch` exercise gm-input devices and `hud-clear` proves gm-ui-hud's clear corners (the lower control corners, the top-right
Menu-orb zone, and the top-left Back zone when the game enables Back). The gamepad is injected, not a physical device.
A local scenario in WebKit: `gm perf --frames --scenario <name> --browser webkit` (gm-performance).

## What the runs check

- `gm qa open` fails on a non-2xx page (a 502 from the games host), a console error, no WebGL, a blank frame, or no
  first frame before `--timeout`.
- `gm qa drive`: a missing expect fails the journey and stops it there, with a `fail-<n>.png`; a console error while it
  plays fails it too.
- `gm qa room` takes one Playwright storage state per client, each signed in as a distinct authorized user; keep these
  files outside the repository. Seat 0 (desktop) creates the room, the others (phone, desktop, phone) join with what it
  read. It checks seats, the countdown within `countdownSpreadMs` on every client, seat 0's move seen by the others, and
  the last seat dropping and rejoining. It writes `room.png` (tiled) and `room.mp4` (stacked).
- `gm qa room --local` runs this game's local build through the seeded network simulator instead (four clients or
  `--clients 2-4`, `--link bad` adds latency, loss and a drop, `--seed <n>` picks its seed, `--start <name>` a team
  layout from the game's `qa/starts.json`, format in `gm-multiplayer-ready`). It fails when the game shows no
  `playerIndex` avatar (still on its menu). It runs only from a core checkout, so a game instance uses `--url`. Run
  `gm build assets` first so the build's asset manifest names every asset.
