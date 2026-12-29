# New game: design to running build

The Executor's pipeline (Kevin, 2026-12-02; was the gm-new-game-create skill until 2026-12-08). It only fixes the order and the hand-offs; every rule lives in the skill a step names. A change to an existing game is one ticket (`gm-editor`) and never goes through this pipeline.

1. **Design conversation:** `gm-new-game`. It ends with the spec and the decision inventory (`../../gm-core/references/decision-inventory.md`).
2. **Deep research ticket,** filed as soon as the conversation ends. It is one `kind:research` ticket (`game:<slug>`, `role:game-design`, `priority:1`) that runs `gm-research` on the spec, with `anthropic-skills:deep-research` for outside sources. It covers:
   - the best-known games in the chosen genre, and games that match the spec's context (camera, player count, platform, session length, tone);
   - their core loops and the design patterns the genre relies on: progression, difficulty curve, controls, camera, world structure, feedback;
   - what to copy and what to avoid;
   - mechanics with numbers;
   - the design order: theme, then story, characters, enemies, locations, world;
   - library packs and maps (`gm assets search`, `gm maps search --maps`) and their gaps;
   - engine and netcode risks;
   - a recommended default for each open question.

   Where the output goes: `gm-research`, section 3. It blocks every implementation ticket except the flow diagram and the skeleton. A builder that gets stuck goes back to research with a research child ticket; it never guesses.
3. **Plan:** `gm-new-game` (`references/planning.md`). It sets the lanes for every context, systems as epics, features with icons, search-before-cut across related features, and ticket labels.
4. **Design loop:** every creator-facing ticket follows `gm-design-loop` (mock → prototype → implement; each step's skill and tool load from its `phase:*` label).
   - Assets: `gm-assets`, `gm-asset-variants`, `gm-sprite-forge`.
   - Motion: `gm-trailer` (title cards) and `video2dsprite`.
   - Settings: `gm-map-inspiration`.
   - Checks: `gm-verify`, and `gm-3d` (`reference-qa.md`) for 3D; every playable round: `gm-playtest`.
5. **One Build Order of all tickets:** `gm-build-order`. It covers the epic, the features and lanes, typed dependencies, waves, and the critical path to the first playable. Check it with `aiur build-orders <root>` and `gm plan check`.
6. **Workflows per lane:** if the running aiur has workflows (`aiur-main help | grep -i workflow`), attach each lane to its ladder workflow. Otherwise the `phase:*` and `model:*` labels carry the ladder.
7. **Run it:** `aiur-run`, with the OGM rules in `gm` (build queues, the review page and loop). Tell the creator in plain words what runs first and when the first playable will reach them.

**Done when:**
- the spec and the inventory are committed;
- the research ticket blocks implementation;
- the plan passes `gm plan check`;
- the Build Order is published and the queue is dispatching.

**Never write skills into a game.** Skills live only in core `skills/`; no template, init or PR copies `.claude/skills`
into a game folder: aiur maps them from core (Kevin, 2026-11-19).
