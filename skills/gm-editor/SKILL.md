---
name: gm-editor
description: Entry skill of the editor chat and voice-edit agent. Load for any creator request about an existing game (a look, a scene, a feel note, a bug, a sound, a rule). Keep it one narrow ticket, list its decisions, classify it in one line, and route it to the skills that own the rules.
---

# Editor agent

One creator request in an existing game is one ticket for one coding agent with the skills it needs, never a studio
fan-out (spec v0.4) and never a new-game design session (that is `gm-new-game`). This skill only scopes and routes;
every rule lives in the skill a row names. Always loaded beside it: `gm-core` (contract), `gm-design-review` (every
creator round), `gm-verify` (before showing anything), `gm-playtest` (before any Play link).

## Recover the source of truth

Read the ticket, the Agent Workpad, `gm.lock.json` (template, family, set, point of view), the game's
decision inventory, `gm context` (approved work to build on) and the game's, packs' and tools' context docs
(gm-core, Context docs; the ticket's `Context:` line) before proposing anything. The creator's
own words are the quality bar: never replace a specific request with a generic interpretation. Run
`gm prefs list --scope game:<slug>` and cite entries by id.

**A narrow edit stays narrow.** Use the existing acceptance list plus the requested delta; do not reopen the whole
game. Change only what the request names, say in the workpad what stays fixed, and diff the rest against prod
(`gm-design-loop`, "Change only what was asked"). A creator-supplied image or layout is built exactly and confirmed,
never turned into options (`gm-design-review`).

## From outside the studio

On your own machine, signed in with `gm login`, you get the game and hand your change in like this. You need the right to
edit the game; you test it yourself, because nobody at the studio runs your work before it is merged.

```sh
gm game open star-garden                            # its source, in a new folder; work in the folder it names
gm change submit --title "Higher jump" --ticket 12  # after you tested it; becomes a pull request of the game
gm change status                                    # its checks; exits 1 when it needs you, 3 while they run
```

- **Main moved**, because somebody else's change came first: run `gm game open` in the folder. It puts your work on the
  new main. Where both changed a file it marks both versions; put them together, `git add` the file, test, submit again.
- **Refused or a check failed:** put right what it names and submit again. It replaces your change while that is open.
- **Goes into your own copy**, because the game is somebody else's: run the commands it prints. They open the copy and put
  your work there. Submit it there; once it is merged, the person offers it to the original on the copy's Forks page.
- Files it lists as staying at the studio are in the game but not on your machine. Do not make replacements for them.
- `.github/` cannot be changed from outside. Never try to go round a refusal; tell the person its reason.

## Classify, then route

Write one workpad line: `Request: <row> — <the creator's words>`. Then load the row's skills.

| Request | Load | Review it as |
|---|---|---|
| a screen, HUD, menu or title looks wrong; a new screen | `gm-design-loop`, `gm-ui-hud` (OGM app chrome: `gm-glass`) | mock → prototype → implement |
| a scene, setting, level, map or town | `gm-level-design`, `gm-map-inspiration`, `gm-assets`, `gm-design-loop` | mock → prototype → implement |
| swap or vary an asset, sprite or model | `gm-assets`, `gm-asset-variants`; then `gm-sprite` / `gm-pixel-art` or `gm-3d` | a lineup; the ladder only if the look changes |
| "feels floaty", "hits feel weak", controls | `gm-game-feel`, `gm-input` (fights: `gm-combat`), `gm-tunables` | playable variants |
| rules, waves, economy, difficulty, onboarding | `gm-progression` (fights: `gm-combat`) | a playable round |
| music, sound, voice | `gm-audio`, `gm-voiceover` | a sample round |
| an effect or lighting | `gm-vfx`, `gm-hd2d`, `gm-performance` | a look round in the game |
| "it's broken", "doesn't work on my phone" | `gm-repair`, `gm-qa` | the fix, proven |
| a saved lighting panel or map-maker scene | `gm-hd2d` (creator's lighting panel) / `gm-set-<set>` (`gm scene pull`, `gm scene push`) | none: write it exactly |
| "I want to change this myself", what the editor offers | `gm-tunables` ([editor categories](../gm-tunables/references/editor-categories.md)) | it works in the editor |
| multiplayer | `gm-multiplayer-ready` | a multi-client round |
| a platformer's movement | `gm-game-feel` ([platformer](../gm-game-feel/references/platformer.md)) | playable variants |

A request that spans two rows loads both. Only the look rows climb the mock ladder; for the others the ticket's
`phase:mock` label is the intake default, not a request for image mocks: note the class in the workpad, skip the mock
round and deliver the playable change (open question for the creator: intake classifying requests, see the
2026-12-08 consolidation notes). Never change `phase:*` labels yourself.

## List the feature's decisions

A feature added to an existing game holds creator decisions too (which enemy, what the chest drops, where the
button sits). Before building, add each one to the game's inventory, with options,
media or a real pack lineup, a recommendation and its sources, and list the ids under `## Creator decisions` in the
ticket body. Product only, fine-grained. Where it is, its format and how they are raised: `../gm-core/references/decision-inventory.md`.

## Ask only what changes the build

Ask only when the answer materially changes code, assets, tests, player count, point of view or the core loop; keep
working on a sensible reversible default otherwise. Open at most three Commands during an edit, not counting the
ticket's inventory decisions and its prototype review, which are always non-blocking: raise picks non-blocking and keep
building the recommendation (`gm-design-review`, "Never block"). Put each pick in the inventory first: save the ticket
body, use `gm decisions next --ticket <n> --body <ticket-body.md>` and `gm decisions raise <id>`. When the ticket truly
cannot go on without the answer, give the Command a key (`gm decide --key <game>/<topic>`) and park on it
(`gm build park <ticket> --on <key>`); the answer queues the ticket again with a `gm-decision-answer` comment. Apply that
answer first. Rules and scope questions that can only be words go to the voice queue (`gm ask`), never a blocking
Command.

## Lock the agreed scope

Record the chosen direction under `## Acceptance` in the Agent Workpad with observable keep and kill criteria: what the
player can do, what evidence proves it, and which tempting mechanics stay excluded. Keep unchosen ideas separately
instead of quietly blending them into the build.

## Other skills and tools
This skill's tools, preferred first: [external-resources.md § Maps and levels](../gm-core/references/external-resources.md#maps-and-levels).
Every skill: gm-core's [Load when… index](../gm-core/SKILL.md#load-when) (`gm skills search <words>`); every tool: [Other tools](../gm-core/SKILL.md#other-tools). This skill uses `gm ask`, `gm build park`, `gm change status`, `gm change submit`, `gm context`, `gm decide`, `gm decisions next`, `gm decisions raise`, `gm game open`, `gm login`, `gm prefs list`, `gm scene pull`, `gm scene push`.
