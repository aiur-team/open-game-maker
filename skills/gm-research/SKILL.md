---
name: gm-research
description: OGM's research skill, layered on research-spike. Load before scoping a new game, a new system or track, an editor ask bigger than a quick fix, a setting or map, or a redesign, and when an implementing agent must research its ticket before building. Adds how to find and study successful games in a genre, what to read in OGM first, how to record findings, and where the breakdown rules live.
---

# gm-research

Run `research-spike` (vendored at `../vendor/everdred/research-spike/SKILL.md`; for its build step load
[gm-build-order](../gm-build-order/SKILL.md), OGM's layer over the `build-order` it names). This skill adds only what
is specific to games and to OGM. If `ce-brainstorm` or `ce-plan` is not installed, do their steps inline: list facts and open questions, then write the plan with units, dependencies and risks.

## 1. Read what OGM already knows

Before any outside search:

- `gm prefs list`: the creator's standing preferences. Cite them by id; never re-ask one.
- The context docs of the game, packs and tools in play (gm-core, Context docs): what earlier tickets learned.
- The game's `docs/<slug>/decisions.json` and its approved designs. A decided item is an input, not a question.
- Existing work: search open **and** closed tickets in the game's repo and feature (`gh issue list --state all
  --search`). Extend approved related work; duplicate work is worse than a duplicate question.
- Owned assets: `gm packs` / `gm assets` (packs first, `gm-assets`), maps with `gm maps search --maps`
  (`gm-level-design`). Research is grounded in what the library and engine can really do.

## 2. Find the games that work in this genre

Never start from a list of titles you remember. Build the sample fresh each time and write down the date:

1. **Charts by genre tag.** Steam tag pages sorted by top sellers and by most reviews; SteamDB's tag and
   most-played charts; itch.io top-rated by tag; App Store and Google Play genre charts (the game's target device first);
   OpenCritic or Metacritic genre lists; this and last year's award nominees in the genre.
2. **Pick 8–12.** Mix long sellers, recent breakouts and one or two small games with unusually high review scores.
   Record for each: name, link, year, price, review count and score, platform.
3. **Mine player reviews.** Read the most helpful positive and negative reviews of each. Note what players praise
   and complain about in the system you are researching, in their words, with the count of reviews that say it.
4. **Study the screens.** For a screen or system: capture stills or video timestamps (gameplay videos, store
   trailers) of how each game does it. Lay them side by side before proposing anything.
5. **Ask the creator.** Show the shortlist with media and ask what they enjoy in each (`gm-design-review`,
   non-blocking, with your recommendation).

To name what a game does, and find others that do it: `gm skills search --kind mechanic <words>`.

References inform mechanics, feel, pacing and intent only. Never copy a game's assets, names, characters, levels or
iconic look; the build uses owned packs and original design.

## 3. Write it down where workers can read it

- Research docs: `games/<slug>/docs/research/<ticket>.md` (shape: `../vendor/everdred/research-spike/references/research-doc.md`);
  woven specs: `games/<slug>/docs/spec/<area>.md`. Media to `assets-local/research/<topic>/`, never only a scratchpad.
- Each claim says where it came from: a link, a review quote, a still, a file path. Label each item decided,
  proposed default, open or pending evidence.
- Every creator question goes to the decision inventory (`../gm-core/references/decision-inventory.md`) as a
  non-blocking question with media and a recommended default.

## 4. Break the work down

Load [gm-build-order](../gm-build-order/SKILL.md): it cuts, checks and files the tickets. What a whole new game adds
is in `gm-new-game`'s `references/planning.md` (systems as epics and aiur features, one lane
per stream, the convergent "<system> prototype", the fidelity ladder, flow diagram first, native blocked-by edges).
Ticket labels and the skills they load come from `../gm-core/references/roles.md`: tag every ticket `game:<slug>`,
`area:<name>`, the `role:*` hints you are sure of and its phase, and point to those tables instead of listing
skills. A ticket needs an area (`area:<name>`); a role (`role:<name>`) is the writer's hint. The implementer
decides: first, and again when the problem turns out to be another one, compare the hint with the problem, then
take, add or drop roles. Give it a `Context:` line (gm-core, Context docs). Never close a researched ticket.

## 5. Implementing agents research too

A worker that picks up a ticket loads this skill when the ticket is bigger than a quick fix: read the ticket's
research doc, look again at the references for its exact screen or system, post what it found and what it will build
to the ticket, then build. Before the PR, add what surprised it to the context docs it read.

## Other skills and tools
Every skill: gm-core's [Load when… index](../gm-core/SKILL.md#load-when) (`gm skills search <words>`); every tool: [Other tools](../gm-core/SKILL.md#other-tools). This skill uses `gm prefs list`, `gm packs`, `gm assets`, `gm maps search`.
