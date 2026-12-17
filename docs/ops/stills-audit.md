# Stills and capture audit (#1598)

Kevin, 2026-11-29: audit which captures are needed, and which evidence the review, QA and progress views reuse, before
removing host stills. Worker stills and recordings are the single evidence; an independent capture stays only when it
verifies something the worker's capture can't. State as of core main `d1c84c4a2`, 2026-12-11.

## Who captures

| Capture | Runs on | Made by | Feeds | Verdict |
|---|---|---|---|---|
| `gm look shell` (local dist in the real app shell, mocked sign-in; play, `--tap` in-game, menu, `--edit`, `--scenario`, `--mp4`, five sizes, play-area and image-distortion gates) | worker workspace, capture slot | worker | review round media, PR `## Prototype review`, `gm look score` | **Keep: the one pre-merge capture.** |
| `gm run` / `gm test` / `gm verify` stills (game alone, no shell) | worker workspace | worker | the worker's own checks | Keep (game-only checks, not review evidence). |
| `gm publish` prototype playtest (`gm qa playtest` on a draft-access URL) | host, at publish | og-publish | the build's review media (clip, still fallback) | Keep: it records the build that was actually published. |
| Post-deploy play check (`ops/bin/ogm-qa-review-hook` via `executor/qa-hook-once.sh`, WebKit, prod) | host, after deploy | host | `HS_ATTENTION qa-game-play failed` | Keep: real-path check (prod, Safari engine, signed-in) that no worker capture can make. |
| Host stills (`host-steps.sh` answering `Executor: shell stills …`, via `executor/shell-local/run.sh`) | host, serial loop | host | round stills in `assets-local/review/<slug>/<n>-auto/` | **Off** since 2026-12-03 (`HS_STILLS` unset; asks answered "host stills off"). Redundant with `gm look shell`. Remove. |
| Hand stills (`executor/shell-local/run.sh` with `GAME=`/`DIST=`) | host | Executor and lanes | "look before announcing" checks, review cards in `assets-local/review/pr-looks/` | Keep until `gm look shell` covers the gaps below; then retire. |

## Who reads the evidence

- **Review page / review relay:** reads card folders in `assets-local/review/pr-looks/*` (card.json + stills/clip), staged by
  whoever made the change. It never captures; it holds cards without a clickable Play link.
- **In-app review rounds and worker progress** (`services/api/src/review-rounds`, `worker-progress/detail.ts`): read the
  media the worker attached to its aiur Commands and round, copied once into the blob store. No capture of their own.
- **Bug reports** (`services/api/src/reports/owner-captures.ts`, `capture-delivery.ts`): the stills a reporter attaches
  from the play menu. Separate purpose; keep.
- **Build review media**: the publish playtest clip above.

So every consumer reads worker-made or publish-made evidence. Nothing reads host stills any more.

## Gaps before `shell-local/run.sh` can go

`gm look shell` covers play, in-game taps, menu, edit mode, scenarios, MP4 and all review sizes. What only `run.sh` does:

1. **Published build by game id** (no dist): mints an operator grant and frames the live build from games-host. Lanes use
   it to look at what is on prod. Workers don't need it; for the host, prod checks belong to the post-deploy play check.
2. **App screens before the game** (`HOME_SHOTS`: games list, library) and **the bug composer** (`BUG=1`). Neither is
   asked for by any worker today; add a flag to `gm look shell` only when a ticket needs it.
3. **Blobs mode fan-out** (Blobs, Blocks, Both from one ask) lives in generic `host-steps.sh`. Blobs' default journey is
   already in `games/blobs/gm.manifest.json` (`playArea.tap`); a worker captures other modes with `--tap`. Delete the
   fan-out with the host stills block.

## Executor cutover

The [cutover](../../ops/patches/og-retire-stills.md) patches the host loop and both live worker prompts, installs capped
Codex capture placement, and records the three-round verification. For fresh stills of a specific scene in a serving
build, use the signed-in `gm qa drive` journey described in the [UX canvas](../design/ux-canvas/README.md).
