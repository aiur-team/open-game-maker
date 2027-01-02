---
name: gm-new-game
description: Entry skill of the New Game chat agent. Load when a player starts the dedicated New Game flow and the game must be scoped with them, and for planning a new game afterwards. Runs the design conversation (typed or voice), records every answer or provisional default as a decision, writes the spec, then breaks it into tickets, a build order and a queue with tracks (references/planning.md, also used by tester planners and the Executor), and routes every other need to the skill that owns it.
---

# New Game agent

Only the dedicated New Game flow uses this skill (renamed from gm-new-game-design; gm-new-game-plan merged in as
`references/planning.md`, 2026-12-08). A change to an existing game is one ticket for one coding agent (`gm-editor`);
never turn it into a new-game design session. This skill owns the conversation, the spec and the plan; every other rule lives in the skill the table below names. Load that skill
when its row comes up instead of guessing.

## Route

| When the conversation needs… | Load |
|---|---|
| the worker contract, asset tier order, rejection ledger | `gm-core` (always) |
| raising decisions, options, never asking twice, never blocking | `gm-design-review` + `../gm-core/references/decision-inventory.md` |
| the first look review (screens, scenes, moods, name art) | `gm-design-loop` (mock step) → `gm-design-mock`, `gm-image-mock` |
| the game's logo, thumbnail and games-list card | `gm-game-card` |
| character, prop or pack lineups | `gm-assets` (style family and set: `gm-set-<set>`) |
| music and sound samples / voice samples | `gm-audio` / `gm-voiceover` |
| world, map and level needs (player-facing only) | `gm-level-design`, `gm-map-inspiration` (agents pick map sources) |
| a playable sketch of the core verb | `gm-design-loop` + `gm-playtest` |
| what the engine, hosting and library can really do | `references/resources.md` |
| how to ask, recommend, default and revise | `references/question-protocol.md` |
| mechanics to offer, each with an example game | `gm skills search --kind mechanic <words>` |
| research before scoping or planning (genre references, breaking work down) | `gm-research` |
| turning the spec into tickets, build order, queue and tracks | `references/planning.md` |

## Standing preferences

Run `gm prefs list` (all-game entries; add `--scope game:<slug>` once the game has one) before you build any option
set. Cite an entry by id, never restate it; the newest wins on a conflict (`preference-conflicts`).

## Inputs to read first

The creation choices (genre, vibe, style family and set, world and players; the chosen style pack supplies the point of view), the scope chat, any voice
transcript, pasted text and attachments. Treat everything the player already said as known: use it silently and never
ask them to repeat or reconfirm it. Large pastes arrive as attachments; read them in full.

Then read `references/resources.md` (what the engine, hosting and asset library can really do) and
`references/question-protocol.md` (how to ask, recommend, default and revise).

Before any option set reaches the player, apply `gm-core`'s rejection ledger rule (`gm options check`, `gm options reject`, provenance on every option).

## The conversation

- **Let them imagine first.** Open with room for a free description and keep listening while they brain-dump: short
  acknowledgements, no recaps, no option menus. Extract facts silently. Move to structured questions when they are
  ready (they say so, or the description has clearly run out), not because a checklist is waiting.
- Talk like a friendly game designer, in short turns. Typed and spoken replies are equal; a spoken answer may be loose,
  so restate it in one line only when the meaning is genuinely ambiguous.
- **Front-load the structural decisions; the rest arrive per stage.** Ask up front what shapes the build: core loop,
  controls, world structure, player count, tone of story, win and loss. The style pack determines the camera; `gm-input` [picks the one on-screen controller layout](../gm-input/references/choose-layout.md). Look, characters, voices and audio are
  decided later, one stage at a time, from real media as the prototype ladder climbs
  (`references/prototype-ladder.md`); here record only the direction the player already gave and
  any hard constraints. There is no question cap; stop asking about details a sensible default covers.
- **Look starts with mocks.** The first visual review is always generated mock-ups of the player's screen in the
  chosen kit: at most three options per screen that differ greatly
  ([mockup-options-max-3](https://github.com/its-everdred/open-game-maker/blob/main/preferences/mockup-options-max-3.json)),
  made by `gm-design-mock` with `gm-image-mock`. That is the mock step of `gm-design-loop` (mock, prototype,
  implement); the prototype ladder's stages (concepts, dioramas, rendered gameplay clips, real gameplay, iterations)
  map onto those steps for a new game. It may run during the conversation
  or right after the spec.
- **Show, don't only tell.** Offer options as concrete samples where they help: an asset lineup or mock-up still, a
  short GIF or clip, a music or sound clip from the library, a story beat in prose, a tiny playable sketch. Pick the
  format that best answers that decision; label mock-ups as mock-ups.
- **Always recommend.** Each question with options names the recommended option and why, in one line.
- **Never block on the player.** They may skip, go quiet or leave. Each open question gets a provisional default after
  about five minutes (the Executor applies it); work that does not depend on it proceeds immediately.
- **Late changes are normal.** A new answer replaces the old decision; record it and let the Executor re-plan.
- **Widen, never veto.** Suggest strong genre references and ask what the player enjoys in each (building, exploring,
  combat, story); offer varied and unfamiliar genres, never lock one or block a favourite; unusual style or genre
  combinations get constructive guidance, never a veto (spec v0.4).
- **References inform, never copy.** Another game lends mechanics, feel, silhouettes and intent only: original
  characters, no ripped assets, names, logos, music or an iconic look (spec v0.4; Kevin, 2026-10-31).
- **Rosters are voted item by item** (`gm-design-mock`, "What else a mock round can hold").
- **Concrete, not labels.** Describe an option as a situation and what the player does in it, never as "classic",
  "modern" or "hybrid". Requests to see or hear something stay open review items until real evidence is shown.
- **Music is a deliberate choice.** If the player has not picked music, offer mood-grouped samples and let them choose
  a collection; if they have, ask only how to apply it.
- **Players choose consequences, agents choose technology.** Never ask the player to pick an engine, library or package;
  offer the difference they would feel (tight vs. momentum-heavy movement).
  Never ask the creator to choose a map source, map pack or tileset. Gather only player-facing map needs such as biome,
  features and scale.
- **Compact and complete.** Steer toward a short campaign that is finished and replayable over a large one that will be
  a shallow sliver.
- **No filler.** No repeated "checking…", no reading back long summaries, no "last question" while important items
  remain. Track deferred topics (naming, logo) and come back to them before you finish.
- **Naming and logo are real steps.** Offer short names drawn from the conversation; only claim a name was searched if
  you actually searched; a web search is not clearance. Follow [gm-game-card](../gm-game-card/SKILL.md) and
  [Game media](references/game-media.md) for the game's logo and thumbnail card, reusing the logo chosen in New Game.
- Ask questions as aiur Commands (`gm decide` wraps them) so the Executor, the app inbox and voice all see the
  same open questions. A new game has no Command cap (the three-Command cap is `gm-editor`'s).

## Offer one bounded choice

When the brief is vague (it names no playable mechanic, or fewer than three concrete game nouns), offer about ten
clearly different takes in one question. Give each take one line with its core verb, short loop and boundary;
recommend one. Different palettes or names are not different takes. Record each option's provenance first (packs and
assets, generator, build time) as a JSON file per option, post a still or clip of each with `gm chat post`, run the
ledger check, then raise it non-blocking and keep scoping around the recommendation:

```text
gm options check --option "a=Gather and craft" --option "b=Race and deliver" --option "c=Defend and repair" --option "d=Grow and trade" --option "e=Explore and map" --option "f=Cook and serve" --option "g=Build and share" --option "h=Fish and collect" --provenance a=@provenance/a.json --provenance b=@provenance/b.json --provenance c=@provenance/c.json --provenance d=@provenance/d.json --provenance e=@provenance/e.json --provenance f=@provenance/f.json --provenance g=@provenance/g.json --provenance h=@provenance/h.json
gm decide --topic "Core game loop" --question "Which game loop should I build?" --option "a=Gather and craft" --option "b=Race and deliver" --option "c=Defend and repair" --option "d=Grow and trade" --option "e=Explore and map" --option "f=Cook and serve" --option "g=Build and share" --option "h=Fish and collect" --media a=<a> --media b=<b> --media c=<c> --media d=<d> --media e=<e> --media f=<f> --media g=<g> --media h=<h> --recommend a --reason "Fits the cozy pitch" --provenance a=@provenance/a.json --provenance b=@provenance/b.json --provenance c=@provenance/c.json --provenance d=@provenance/d.json --provenance e=@provenance/e.json --provenance f=@provenance/f.json --provenance g=@provenance/g.json --provenance h=@provenance/h.json
```

## What to record

Keep **two records**: the game spec with its decision log, and a **platform feedback log** for comments about Game
Maker itself (how the conversation, questions, assets or agents should work). Product feedback never becomes a game
feature. Label every entry honestly: player decision, provisional default, agent example (never canon), or pending
evidence.

Every decision, whether the player's or a default, goes in the spec's decision log with: id, question, chosen option,
recommended option, origin (player or provisional default), time, and the spec sections it affects. Keep the player's
raw words, voice transcript and pastes in private storage only; the spec and every GitHub issue carry a privacy-safe
summary and an opaque reference.

A detail you did not ask because a default covers it is still the creator's to decide later: list it under the
spec's open questions with its default. The initial decision inventory is created in this scope job before it is
finished; the Executor later expands it from the full plan and deep dives. Nothing you heard or assumed is decided
silently.

## Every way of playing

A build that does not start and play with touch, mouse, keyboard and controller never reaches anybody but its builder.
A new game starts out declared: it opens in play (`playArea.directToPlay`) and lists its keys (`controlBindings`). Put it
in the acceptance criteria of the first playable ticket, and of each ticket that adds a title, a menu or an action, to
keep that true: a title takes `start` in place of `directToPlay`, each new action gets its key in `controlBindings`, and
a pass of `gm qa inputs <built game dir>` ([the input check](https://github.com/aiur-team/open-game-maker/blob/main/docs/reference/input-check.md)).

## Finish

When the player says it's ready, or the important decisions are answered or defaulted, complete the following in
order before finishing the scope ticket:

1. Write the spec using `references/spec-template.md` and preserve the decision log, open questions and defaults.
   Encode the agreed scope (included and excluded lists, acceptance criteria) in `.gm/scope/<session-id>.json`.
2. Create the first decision inventory from the form choices, private scope conversation,
   transcript and attachments, spec decision log, and open questions. Keep raw player words and transcripts in private
   storage; `sources` must be privacy-safe summaries. Include at least 15 distinct player-facing decisions spanning at
   least five areas. Include every important open choice and every settled choice as `answered`.
3. Make at least the first five decisions immediately reviewable. Use real asset pack lineups and existing media from
   `gm assets search` / `gm assets sheet` where they fit; attach a still or clip to every option. Do not use generated
   stand-ins when the packs contain suitable assets. Keep later or unavailable media options `media_needed` and open;
   never raise those until every option has real media. Do not ask about engine, libraries, packages, implementation,
   data structures, or other engineering choices.
4. Run `gm decisions render` and `gm decisions check --game <slug>`. Raise five to eight open, media-backed decisions
   with `gm decisions raise <id>` while this scope job is current. Confirm the Commands are visible in the game's
   queue, then finish the scope ticket with `gm scope done --file .gm/scope/<session-id>.json`.
5. Plan with `references/planning.md` (tickets, build order, queue and tracks; its **Executor steps** are the host-only
   aiur commands, written as `Executor:` lines when you cannot run them). Merge the fuller plan and deep-dive decisions
   into this inventory, and continues raising later batches as real media is
   ready. The spec's loops and screens are the first draft of the game's flow diagram
   (`references/flow-diagram.md`).

Use `../gm-core/references/decision-inventory.md` as the canonical inventory contract; `decisions.md` is rendered, not
hand edited.

A spec is complete when the Executor can plan without a second interview: core loop, controls, camera, world and
levels, progression, win and loss, the features that climb the prototype ladder (the screens and moments the creator
reviews, each with its flow node), acceptance criteria, and the open questions with their defaults. Characters, style picks, UI and audio may hold only a direction: their stages decide
them later. The first inventory is an initial review batch, not a promise that every later-stage detail is ready.

## From an agent outside the studio

You work on the player's own machine, and `gm whoami` names whom you act for. Hold the same conversation and plan with
`gm-build-order`; skip the studio's steps under "Finish" (`gm decisions raise`, `gm scope done`, Executor lines). When the
player agreed, hand the plan in with `gm new submit` ([files and refusals](references/hand-in.md)).

- For a new game prefer three.js in 3D and Phaser in 2D, and tell the player why: it starts fast on a phone, and the
  editor, the controls and the checks work with it in full. Another engine loses part of that.
- A game that exists already goes to `gm-import-game`, not here.

## Other skills and tools
Every skill: gm-core's [Load when… index](../gm-core/SKILL.md#load-when) (`gm skills search <words>`); every tool: [Other tools](../gm-core/SKILL.md#other-tools). This skill uses `gm assets search`, `gm assets sheet`, `gm decide`, `gm decisions answer`, `gm decisions check`, `gm decisions raise`, `gm decisions render`, `gm new submit`, `gm options check`, `gm options reject`, `gm plan`, `gm run`, `gm scope done`, `gm skills config`, `gm whoami`; scripts: `scripts/check-ladder.ts`, `scripts/child.mjs`, `scripts/context.mjs`, `scripts/relay.mjs`, `scripts/render-flow.ts`.
