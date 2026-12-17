---
name: gm-design-loop
description: Use for every creator request to make or change part of a game or the app (a scene, screen, HUD, menu, art, sound, gameplay or effect), routed here by `gm-new-game` or `gm-editor`, and on every ticket labelled phase:mock, phase:prototype, phase:build or phase:polish. The three-step wrapper: mock, prototype, implement; each step ends in a creator review round (gm-design-review), and approval loads the next step automatically.
---

# gm-design-loop

Game screens (HUD, menu, select, results and title layouts) start as code artboards made by the Executor on a Claude
Design canvas, exported to `games/<slug>/design/<screen>/` with real pack assets and named `data-part` elements.
Generated screen pictures are inspiration only and never become `decisions.json` targets without a code artboard;
image generation remains available for scenes, art direction and moods. Each approved screen in
`review/decisions.json` names its artboard page as `source` and the game scenario that shows the same state as
`scenario`; `gm design parity` compares the two.

The creator talks; the agent designs. A creator request climbs three steps on **one ticket**, each step reviewed by
the creator. This skill holds what every step shares; each step's own rules live in its skill, which the step's
`phase:*` label loads for you. When a round is due, what it shows, how to post it, why it never blocks and what each
verdict does live in `gm-design-review`, which every game ticket and every step loads.

| Step (label) | Effort | Skill | Tool | Delivers |
|---|---|---|---|---|
| Mock (`phase:mock`) | low | `gm-design-mock` | Claude Design artboards for screens; Codex image generation (`gm-image-mock`, the mock broker) for scenes and moods | Screen artboards or image mocks, rough sound takes, a clip or paper mock of the gameplay |
| Prototype (`phase:prototype`) | medium | `gm-design-prototype` | Claude on a Claude Design canvas | About ten variations of the approved mock in context: the UI, a kit composition with its feasibility list, a gameplay greybox; exported source |
| Implement (`phase:build`, then `phase:polish`) | xhigh, then high | `gm-design-implement` | The game or app code, from the exported source | The in-engine diorama, clips and playable slice, then the real thing at every screen size and polish rounds on the live build |

Each step uses the best tool for its job (Kevin, 2026-12-02: "mocking should always use the codex image generation
tool, prototyping should always use claude + claude design"), except that a game screen's mock is a code artboard
(#2060, above). No step is skipped: a prototype needs the creator's
approved mock, an implementation needs the approved prototype. Every `lane:creative` ticket (towns, settings, UI
screens, HUD, menus, title, loading and end screens, logos, thumbnails) starts at `phase:mock`. Lessons and evidence:
`references/lessons.md`. How the five ladder stages sit inside these steps:
`../gm-new-game/references/prototype-ladder.md` ("Steps and activities"). Every skill, with when to load it, is in
gm-core's one index ([Load when…](../gm-core/SKILL.md#load-when)); your labels inlined some, open the rest as you need them.

OGM app UI (any step) is built from the UI library (`docs/design/ui-library.md`, catalogue `/admin/ui`); a missing
component is added to the library with its catalogue entry in the same PR, and CI's UI library gate fails inline styles.

For core UI, the [source size gate](https://github.com/its-everdred/open-game-maker/blob/main/scripts/source-size.mjs) caps files at 500 lines, JS and TS functions at 100, and React components at 250.

## The system moves the steps
- **Approval advances the step.** When the creator approves a round, the review relay (`tools/review-page/src/phase.ts`)
  and the API's advance command (`services/api/src/commands/advance.ts`) swap `phase:*` and `model:<effort>` to the next
  step on this ticket and rework it. The next turn loads the next step's skill. Never change those labels yourself,
  never ask for more effort, and never pretend to have more.
- **`gm check` enforces each step** on the PR: a mock may not change game source and needs request-mock records; a
  prototype or build must carry the approved step forward.
- After the last step is approved, the close gate allows the close.

## Every turn
1. **Restate** the ask in one line, plus what is already known: the creator's taste and past decisions, the game's
   style, what must not change (preference `preserve-functional-controls`). **Change only what was asked:** a request
   about one element touches only that element; say what stays fixed, diff untargeted elements against prod and revert
   anything unrequested (Kevin, 2026-11-18).
2. **Search related work first.** Run `gm work search <feature or topic>` and read the Aiur overlap review on the
   ticket: decisions, open and recent tickets and PRs, branches, merged code, tools, pipelines and approved assets.
   Record a verdict in the workpad: **build** (and why this is new ground), **extend** the named module or PR, or
   **fold into #<ticket>**. Never start a parallel implementation of an existing capability; if streams overlap, name
   one owner and move the rest there. Before handing off a PR, save the search's `--json` and pass it to `gm check
   --body <pr-body> --work-bundle <file> --pr <number>`; name what this work extends in `## Related work`; then run
   `gm work pr-check --body <pr-body> --base origin/main --pr <number>`, the check CI runs first: it also needs the
   `Closes`/`Refs` ticket link and the overlap-review note's target named (in the core repo, use the command in AGENTS.md).
3. **Raise decisions** on the first turn: the ticket's `open` inventory decisions, non-blocking (`gm-design-review`).
4. **Assets first** (`gm-assets`): search the packs and tools (`gm assets search <words>` returns both), render a
   lineup, pick from it, and name what the search found or that nothing fit. Missing? Fetch a free pack or clone
   a variant (`gm-asset-variants`). Building a model procedurally is the last resort, and you say so. For every
   environment apply [natural environments](https://github.com/its-everdred/open-game-maker/blob/main/preferences/natural-environments.json)
   and `gm-map-inspiration`.
5. **Start from the last approved output:** the approved round's sha and media, never your own last trial. Score against
   the creator's real target (his concept crop or the approved media) with `gm-verify`'s measured feature inventory and
   matching-concept loop; include the score JSON and side-by-side in ready posts. A fix list quotes only features
   visible in the creator's own concept, and the comparison's concept panel is his file. When tuning stalls, change the
   structure (how the shape is built), not the parameters (Kevin, 2026-11-10).
6. **Use Kevin's words** from the latest verdict and link the source. On the existing card, pair each request with the
   response and the media that demonstrates it. Carry unresolved notes forward (`gm-design-review`, "What a round
   shows").
7. **Show the thing itself:** about ten options (at most three in a mock round), each with its own media and caption,
   one option set per screen (`gm-design-review`, "What a round shows").
8. **Verify by looking** (`gm-verify`) before anything is sent: stills at 390x844, 844x390, 820x1180 and 1180x820, a
   timeline of the motion, a look at every frame you cite. Never post estimates, fixture tests or a still that stopped
   short of the screen. Every playable round also runs the `gm-playtest` pass.
9. **Post one round, then end the turn** in human-review, and ship each round that beats prod
   (`gm-design-review`, "Post a round"). Engineering choices are yours; only what a player would notice goes to the
   creator.
   Gameplay, rules, feel and controls reviews need a published play link: build the recommendation first and raise the
   review once it is playable. See [Kevin's preference](https://github.com/its-everdred/open-game-maker/blob/main/preferences/playable-gameplay-reviews.json).
10. **Persist what was decided:** record what the approved round leaves to build on (`gm decisions answer <id> <label>
    --reuse <path> --generator <script>`) and keep `games/<game>/design/MEDIA.md` current. A direction change retires
    the old targets in the game's `decisions.json` and holds the old-look tickets in the same hour.

## Protect an approved game round

Record Kevin's approval in the game decision inventory with the [approved state and media fields](../gm-core/references/decision-inventory.md#approved-state-and-media).
Use the same scenario and viewport for the new still. Run `gm check approved-state` against the built game and fix any
lost approved element before the PR is ready. Attach the comparison from the check to the existing review card.
For a requested change to a locked element, cite Kevin's new direction and append the superseding approval with its
own head and evidence. Keep the earlier record so the original can be recovered.

## Game screens: replicate the design source
Kevin 2026-12-05: "prototype is still often far uglier than mocks" (Blobs versus board and select).
- A game screen (HUD, menu, select, results) is built from its code source: `source` in `games/<slug>/review/decisions.json`
  or the `Design:` line's `games/<slug>/design/<screen>/`. Copy it component by component (`data-part` boxes, borders, radii,
  glows, colours, type); sizes and positions come from the artboard, never from the game's own layout maths.
- No source for the screen? Don't improvise one: say so in the workpad and hand back for the Executor's design pass (`role:design`).
- Every round's first media is one sheet at 390x844: approved mock (if any) | design render | live WebKit capture of the
  published build, scored live vs design by `gm design parity --game <slug> --screen <id> --build <id>`. Fix every visible
  difference before the round; a round without the sheet is incomplete. Raise it with
  `gm command request --parity <parity.json>`: parity advises and never blocks a merge or a round; the card shows any
  measured differences.

## Building motion (any step)
- Attacks, hits and reactions: `gm-combat` ("Animation and timing").
- Pace from distance (a walk ~3.5 m/s, a sprint ~10+), never a fixed slot; route paths along open streets and keep
  characters on top of rubble and fliers above landmarks for the whole path.
- Every moving thing runs on its own loop with a capture mode (time set from outside) so recordings are exact.
- Sharing a ShaderMaterial's live uniforms: `{ ...mat.uniforms, own: {...} }`; `clone()` copies them frozen.
- Show as you go: post a still or short clip at each visible milestone and fold notes in at the next step.

## Other skills and tools
Every skill: gm-core's [Load when… index](../gm-core/SKILL.md#load-when) (`gm skills search <words>`); every tool: [Other tools](../gm-core/SKILL.md#other-tools). This skill uses `gm check`, `gm work`.
