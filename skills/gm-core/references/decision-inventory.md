# Decision inventory and prototype review

Deciding is the creator's fun; hunting for what to decide is not (Kevin, 2026-11-20: "agents should think of the
questions and decisions so the user doesn't have to"). Agents list every product decision a game holds, put each one
in front of the creator with media, and build the recommendation meanwhile. A decision made silently in a ticket is a
defect, and so is a playable build the creator was never shown.

## The inventory

One per game: `games/<slug>/docs/decisions.json` (an array) and its `decisions.md`, rendered from it in the same
commit. The instance root's `docs/<slug>/decisions.json` is part of the same inventory. Every gate and search (`gm design
parity`, `gm check`, `gm decide`, `gm context`, `gm work search`, `gm plan check`, the PR review check and `gm publish`
review filtering) reads both by one rule: every game-local entry counts, then each root entry whose `id` the game-local
file lacks. Never copy an entry across to satisfy a gate. The `gm decisions` commands read and write one file, the
game-local one if it exists, else the root one. A games PR may only touch `games/<slug>/**`, so a games PR writes the
game-local file. The `.md` is
grouped by area, one row per decision, including its rationale, sources and answer date.
Never edit the `.md` by hand. `gm decisions render` warns with the ID of each invalid entry and renders the valid
entries; fix the warnings before relying on the page as a complete inventory.

| Field | Holds |
|---|---|
| `id` | Stable, `<area>-<short-name>` (`enemies-first-biome`). Never reused or renumbered. |
| `area` | `enemies`, `town`, `classes`, `combat`, `inventory-ui`, `loot`, `upgrades-progression`, `world-biomes`, `bosses`, `hud-controls`, `audio`, `story-townsfolk`, `meta-run-structure`, `look`. Add areas the genre needs (a puzzle game: `pieces`, `modes`, `scoring`). |
| `kind`, `play_link` | For gameplay, rules, feel or controls, set `kind` and the published HTTPS build URL in `play_link`; gameplay options also need a `playable` scenario query. |
| `question` | What the creator decides, in player words, a few words long. |
| `why` | What it changes in play, one line. |
| `options[]` | `{label, media}` or `{label, media_needed}`: `media` names the still, clip, audio or playable; audio must be a workspace file so it can be checked before raising. `media_needed` says what to make before it can be asked. |
| `recommendation` | The option label the agent would ship, and why in one line. |
| `sources[]` | Where it came from: a New Game form field, a privacy-safe summary of the conversation (never the raw words), a ticket, a doc path. |
| `ticket` | The ticket that builds it; `null` until one exists. |
| `phase` | The approval rung represented by a `review/decisions.json` screen target or answered ticket decision: `mock`, `prototype`, `build`, or `polish`. Creative prototype PRs require `mock` or later; build PRs require `prototype` or later. |
| `status` | `open` (not yet asked) → `asked` (a Command is raised) → `answered` (the creator picked) or `defaulted` (the recommendation stands after silence; a later answer still wins). |
| `answer`, `answered_at` | The picked label plus any note; ISO time or a historical date. `null` until then. |
| `answer_source` | For a chat, ticket or voice answer: the link to the creator's message; `answer` holds his words. |
| `reuse` | Optional, once a round is approved: `{paths, generator?, notes?}`, the files and folders it left to build on, the script that made them, and how to extend them. `gm context` points later tickets at them. |
| `parity_exception` | Optional, only on an `answered` entry whose `answer` holds the creator's own words: `{screen, parts?, regions?, quote}`. `gm design parity` blanks those `data-part` boxes, or `{size: "390x844", x, y, w, h}` regions, on both sides before scoring and prints the id and quote; part positions still must match. `quote` must appear in `answer`, so an agent cannot excuse a gap on its own say. Example: Blobs versus-play keeps the game's blobs and faces in `board-p1`, `board-p2` and `next`. |

```json
{ "id": "enemies-first-biome", "area": "enemies", "question": "Which enemies in the first biome?",
  "why": "Sets the first ten minutes of combat", "options": [
    { "label": "Goblins and wolves", "media": "review/enemies/lineup-a.png" },
    { "label": "Skeletons and bats", "media_needed": "lineup of the pack's undead sprites" } ],
  "recommendation": "Goblins and wolves: the pack has full walk and attack sheets for both",
  "sources": ["form: genre", "conversation: wants a forest opening", "ticket #14", "docs/spec/enemies.md"],
  "ticket": 14, "status": "open", "answer": null, "answered_at": null }
```

What belongs in it:

- **Anything a player would notice and a creator would enjoy choosing:** which enemies, town buildings, classes,
  loot and treasure, upgrades, inventory and HUD layouts, bosses, biomes, music, townsfolk, run structure, rules.
- **Fine-grained.** One entry per thing judged by itself: "which three enemies", "what the chest drops", "the
  inventory grid", never "combat design". A new game holds dozens.
- **Product only.** Nothing about engines, libraries, file layout, tooling, budgets or CI.
- **Real assets first.** When the packs already hold candidates (enemies, buildings, items, tracks), the options are
  a lineup of those real assets (`gm assets search`, `gm assets sheet`), never a generated mock of them.
- **Always a recommendation,** so work never waits.

Other records stay what they are: `design/decisions.json` (the Commands `gm decide` has asked), `review/decisions.json`
(approved look targets), `design/feedback.json` (rejections) and the spec's decision log (what the design conversation
settled; each settled item enters the inventory as `answered`).

In `review/decisions.json`, set a screen's `target` to `null` while its approved artwork is pending. List retired
target paths relative to the game root in the top-level `retired_targets` array, for example
`{"screens":{"play":{"target":null}},"retired_targets":["design/old-play.png"]}`. Retired paths cannot be
used as screen targets or passed to `gm look sheet --target`.

## Host-owned screens

A game never decides these: no inventory entry, Command, mock or `review/decisions.json` screen for them. The OGM host
draws them for every game (`gm-ui-hud`; host menu design: core #2155).

- pause
- settings
- save
- bug report
- leave

The look commands and `gm decisions check` refuse a `review/decisions.json` that lists one.

## Who writes it

1. **Planning.** For a new game the Executor writes the inventory from the form, the conversation and every ticket's
   spec before queueing tickets (`gm-new-game`, `references/planning.md`). For a feature on an existing game, whoever scopes it adds the
   feature's decisions first (`gm-scope-options`). Each ticket body lists its ids under `## Creator decisions`.
2. **Building.** At the start of a ticket, raise each of its `open` decisions (`gm decisions raise <id>`) as a
   non-blocking Command with media on every option, set it `asked`, build the recommendation, and continue. A decision
   you discover while building goes into the inventory first, then is raised the same way. What the options show and
   how the round is posted: `gm-design-review`.
3. **Answers.** The worker that receives the answer writes `answered`, `answer` and `answered_at` in its next PR, and
   `reuse` when the answer approves work later tickets should extend (`--reuse`, `--generator`, `--reuse-note`). The
   Executor writes `defaulted` when it applies a provisional default.
4. **Chat answers.** When the creator settles a decision in a game chat, a ticket conversation or a voice reply
   (#2151, 2026-12-07: an answer left in the transcript was asked again), record it at once:
   `gm decisions answer <id> [<option>] --quote "<his words>" --source <link to the message> [--at <time said>]`. It
   writes `answer` (his words, verbatim), `answer_source` and `answered_at`, from `open`, `asked` or `defaulted`; an
   `answered` entry is refused. Quote only what the creator wrote or said, never a paraphrase or an inferred pick. A
   chat answer with no inventory entry yet gets its entry added first (as in planning, with `sources` naming the
   message), then the command above; run `gm decisions check` after the edit.
5. **Repeated requests.** A creator request for something already ticketed (`gm work search <topic>`) is added as a
   comment on that ticket, quoting the request with its source; never file a second ticket.

## Answered is final

Kevin, 2026-12-06: "we have a big duplicate work problem" (a music round re-asked Goblin Cellar's dungeon music after
he had picked Cluster B and Silencia). Before raising any creator Command, read the game's inventory (resolved as
above) and the ticket's relay comments. An `answered` entry is never asked again unless the creator ticked Re-review.
`gm decide --decision <id>` and `gm decisions raise` refuse an answered id or the exact same question (`gm decide
--revisit` is for Re-review only), and `gm decide` warns when its topic matches an answered entry's area; a reworded
question is caught only by its id, so always pass `--decision`. The same question is also refused when the creator
answered it in the app (a Command in `design/decisions.json` with an answered `.gm/inbox/commands/<id>.json`) or the
relay recorded his pick on the ticket (an `## Answered decision` comment); the refusal quotes the answer and its source. A proof or rerun round shows the kept
picks as fixed and asks only about new options, saying so in the question.

## Raise a player-facing choice

List product decisions in `docs/<slug>/decisions.json` and name the decision IDs under `## Creator decisions` on the
ticket. Use `gm decide` with a two- to five-word `--topic`, `--media`, `--audio` or `--playable` with `--preview`, and
`--recommend` with `--reason`. Related questions share a topic. Pass `--decision <id>` to check the inventory for prior
answers, and reserve `--revisit` for decisions reopened by the creator. Raise the choice without blocking the build.
Decide engineering and operations yourself or tell the Executor. Follow
[gm-design-review](../../gm-design-review/SKILL.md) to post the round and handle the verdict.

## Approved state and media

Add these records to the game's decision inventory as answered entries with Kevin's exact approval and its permalink
in `answer_source`. Each record names the full commit SHA in `head`. Register approvals from the creator's verdict
or a verbatim relay of it. Record partial approval at the item level.

Capture the reference from the reviewed build with `gm check approved-state --capture-reference <capture.json>
--out <dir>`. The capture JSON supplies `screen`, `scenario`, `viewport`, and optional `seed` and `settle_ms`. Keep the
PNG and optional clip in the private blob store and record their content hashes. Record one approval with
`gm decisions answer <id> --quote <exact-words> --source <permalink> --at <timestamp> --approval <record.json>`.
When Kevin approves an item with a short verdict, the review relay can identify exactly what he judged. Start the
comment with `Kevin` and identify the review card, then quote the verdict in a line such as
`` - Approved `battle-hud` at `<head>` (`combo-meter`, `p2-violet`): "this works" ``. Use the media kind and its
published path for a media item, and `Replace` for an explicit new request to replace the prior approval.

- `approved_state` records `screen`, `head`, a content-addressed `still`, optional `clip`, `scenario`, `viewport`,
  optional `settle_ms`, and `elements` with an `id` and `x`, `y`, `w`, `h` pixel bounds per approved item. Set `paths`
  to the game source paths that affect the screen, including shared styles or assets it depends on. Choose an observed,
  repeatable capture moment and scope the regions to elements Kevin approved.
- `approved_media` records `kind` (`trailer`, `logo` or `image`), `head`, the path in the built game and its SHA-256.
  Preserve the original at a Git-tracked `source` path or in the content-addressed media store. Record Kevin's express
  request and approval for a replacement. Keep the original's path and digest in the inventory so it can be restored.
  For a published image, set `slot` to `thumbnail`, `loading-landscape` or `loading-portrait` so the check can also
  verify the game's published reference. For an in-game image, the check protects its bytes at the recorded path.

Append a new decision with `replaces` naming the previous decision when Kevin authorizes and approves a change. The
previous entry and media remain available. On later work use `gm check approved-state` with the game build, the approved
media and the trusted comparison base. Attach the check's approved-versus-current still to the next card. Motion,
sound and whether the change answers the actual request still need a person to inspect the evidence.

## Prototype review

Every playable build that changes what the creator can do or see reaches them as a prototype review; its format,
Play link rules and the needs-changes paths are in `gm-design-review`.
