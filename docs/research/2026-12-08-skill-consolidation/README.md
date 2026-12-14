# Skill consolidation (2026-12-08)

The creator asked for every piece of game-dev direction to live in skills, consolidated so that the New Game agent loads
a New Game skill, the editor agent an editor skill, and each rule lives in one place that others point to. In-app
agents may run on Claude, Codex or OpenRouter, so anything outside `skills/` (repo `CLAUDE.md`, the Executor's memory,
untracked daemon prompts) never reaches some of them.

## Findings

- **Reach.** Both in-app chats become Open-Games tickets worked by the Open-Games aiur daemon. A worker knows aiur's
  shared prompt, the skills mapped from its labels (`agent.skills.by_label`, inlined whole), the untracked
  `.aiur/prompt.md` and the ticket body. Editor tickets carry only `phase:mock` as a mapped label (so every edit,
  bugs included, is told to make image mocks); the pre-Finish New Game chat ticket carries no mapped label at all. No
  `CLAUDE.md`, `AGENTS.md`, memory or `preferences/` text is pushed to either; the `## Load skills` list in ticket bodies
  is not parsed by aiur (it reads a `Skills:` line).
- **Direction inventory.** 249 game-dev rules across repo instructions, prompts, specs and the Executor's notes; 137
  were not reachable by in-game agents (56 nowhere, 81 partly).
- **Skills.** 54 skills (48 `gm-*`, 2 vendored, 4 Executor copies), 14 rule clusters restated in 3–10 skills each,
  42 stale items, 7 skills no label loads.
- **Contradictions.** 14 cross-source conflicts (generation consent, built-in image tool, approved app design,
  AI badges, option count, Command titles, camera question, fal, meta pass, blocking).

## The new map

| Agent | Ticket labels today | Entry skill | Always beside it | Routes to |
|---|---|---|---|---|
| New Game chat (scope ticket) | `complexity:1 feature:gm-<draft>` | `gm-new-game` | gm-core | gm-design-review, gm-design-loop → gm-design-mock / gm-image-mock, gm-assets, gm-audio, gm-voiceover, gm-level-design, gm-map-inspiration, gm-playtest |
| New Game planner (Executor or tester planner) | `role:game-design` | `gm-new-game-plan` (+ `references/pipeline.md`) | gm-core | aiur-build, gm-design-loop, lanes |
| Editor chat / voice edit / file-a-bug | `complexity:2 feature:gm-<job> phase:mock model:low slot:creator` | `gm-editor` | gm-core, gm-design-review, gm-verify, gm-playtest | by request type: gm-design-loop + gm-ui-hud/gm-glass, gm-level-design + gm-map-inspiration + gm-assets, gm-asset-variants, gm-game-feel + gm-input + gm-combat + gm-editor-tuning, gm-progression, gm-audio + gm-voiceover, gm-vfx + gm-hd2d + gm-performance, gm-repair + gm-qa, gm-multiplayer-ready, gm-genre-platformer |
| Fleet workers (role labels) | `game:<slug> role:*` | gm-core | per `gm-core/references/roles.md` | gm-core's Load when… index |

Standing preferences: every entry skill and gm-core point at `gm prefs list`; a rule that is the creator's taste is
cited by preference id and never restated.

## Proposed label and config changes (not applied: live files and app code)

1. **Open-Games `.aiur/config` `agent.skills.by_label`** (the daemon that runs both chats):
   - `"role:editor": [gm-core, gm-editor, gm-design-review, gm-verify, gm-playtest]`
   - `"role:new-game-chat": [gm-core, gm-new-game]`
   - `"role:game-design": [gm-core, gm-new-game, gm-new-game-plan, gm-image-mock]` (drop gm-new-game-design and
     gm-scope-options, both redirects now)
   - `game:<slug>` for every game, not only `game:blobs`: `[gm-core, gm-design-review, gm-set-<set>]`.
   - Drop `gm-design-prototype` from worker maps (`phase:prototype`, `role:design` on core, `by_lane:design`) and
     `gm-asset-intake` / `gm-pack-scout` from `by_lane:assets`: Executor-only.
2. **App code:**
   - `services/api/src/new-game/draft-assistant.ts:56` (`createDraftScopeTicket`): add `role:new-game-chat` to the
     labels; drop the body's "Do not create or modify files" line, which contradicts the spec and decisions the scope
     job must write.
   - `services/api/src/scope/routes.ts:119`: `skills: ['gm-new-game']` instead of
     `['gm-scope-options', 'gm-new-game-design']` (update `services/api/test/scope/routes.test.ts:178`).
   - `apps/web/src/features/build-chat/edit.ts` (`editJobRequest`) and the voice / file-a-bug paths: mark the job as an
     editor request; `services/builder/src/intake/render.ts:56-65` then adds `role:editor` and stops adding the blanket
     `phase:mock model:low` to it (keep `phase:mock` for planner children).
   - `services/builder/src/intake/render.ts`: write the skill list as a `Skills:` line aiur parses, not a
     `## Load skills` heading.
3. **`skills/gm-core/references/roles.md`** (source of `gm skills config`; regenerate both maps and
   `services/builder/test/fixtures/config.expected.yaml`): add `role:editor`, `role:new-game-chat`, a single meaning for
   `role:design`; replace `gm-new-game-design` + `gm-scope-options` with `gm-new-game` in `role:game-design`; write the
   hand-added entries (role:visual + gm-pixel-art, role:ui + gm-glass/gm-design-loop/impeccable, role:setting +
   gm-image-mock) into the table so regeneration stops dropping them.
4. **Untracked daemon prompts:** Open-Games `.aiur/prompt.md` still says "use the native image_gen tool" and "never a
   paid-pack render" (superseded by gm-image-mock, 2026-11-21); the core `.aiur/prompt.md` still names the studio-v0
   prototype as the approved app design (superseded by ogm-glass). Replace both with pointers to the skills; commit
   the Open-Games prompt so a second host gets it.

## Merges

| Change | Done here? | Why |
|---|---|---|
| gm-new-game-design → **gm-new-game** | yes (redirect kept: the scope job and role:game-design map the old name) | entry skill 1 |
| gm-scope-options split into gm-new-game / gm-editor / gm-new-game-plan / gm-core | yes (redirect kept, same reason) | six sections each repeated an owner; its example blocked |
| new **gm-editor** | yes | entry skill 2 |
| gm-new-game-create → `gm-new-game-plan/references/pipeline.md` | yes (deleted) | nothing mapped it |
| gm-scene-clone → `gm-design-implement/references/scene-clone.md` | yes (deleted) | nothing mapped it |
| gm-qa → gm-playtest | no | mapped by five roles and asserted by four test files; do it with the roles.md change |
| gm-dream-loop → gm-verify ref, gm-reference-qa → gm-3d ref | no | mapped in roles.md and the config fixture |
| gm-video → gm-trailer ref | no | its own CLI test pins the file |
| gm-editor-tuning → gm-tunables | no | package name in the lockfile; low value until gm-editor is live |
| Executor intake (gm-asset-intake copies, gm-pack-scout, gm-pixabay-music, `gm`) | no | Executor-side `.claude/skills`, not game-dev direction |

## Rules moved

About 107 of the 137 unreachable rules now sit in one owning skill (one line each, with its date or spec version):
gm-core "Product guardrails" (11), gm-new-game (7), gm-editor (1), gm-new-game-plan (4), gm-design-loop (7),
gm-design-mock (3), gm-design-prototype (1), gm-design-implement (1), gm-design-review (10), gm-image-mock (4), and 58
across gm-assets, gm-asset-showcase, gm-audio, gm-voiceover, gm-game-feel, gm-genre-platformer, gm-input,
gm-multiplayer-ready (`references/platform-rules.md`), gm-progression, gm-repair, gm-ui-hud, gm-glass, gm-hd2d,
gm-pixel-art, gm-sprite-forge, gm-level-design, gm-editor-tuning, gm-verify, gm-qa, gm-playtest, gm-asset-intake and
gm-pack-scout. Two became preferences: `no-backwards-compat` and `seamless-transitions`.

Not moved: 11 game-specific rows (Blobs and Dusk Helm look, names, voices, layouts) belong in Open-Games
`docs/<slug>/decisions.json`; the rest were already stated, superseded (Gruvbox, the game detail view, the low-reading
library candidate) or wait on a decision below. Also removed: `skills/gm-verify/legacy-prototype-gates.md` (archived
title-town gates, nothing linked it).

## Contradictions resolved (newer wins)

| Conflict | Winner (date) | Where it lives now |
|---|---|---|
| Core `CLAUDE.md` "ask before any generation", "never paid-pack references" | generation authorised (2026-11-10); pack refs with `style-reference` rights (2026-11-19/24) | gm-image-mock "Generation"; CLAUDE.md points there |
| Built-in `image_gen` for mocks (Open-Games prompt, old notes) | broker only (2026-11-21) | gm-image-mock "Generation"; prompt fix proposed |
| fal: "never" (gm-asset-variants) vs fal/TRELLIS host steps (gm-3d, gm-sprite-forge) | workers never; the Executor may run a host step | gm-image-mock "Generation"; the other three link it |
| studio-v0 / "prototype palette" as the approved app design | ogm-glass + `product-branding` (2026-11-30, 12-02) | gm-ui-hud, gm-glass; core prompt fix proposed |
| gm-assets "keep the AI badge visible" | `ai-asset-controls`, `ai-asset-markers` (2026-12-01): metadata only | gm-assets |
| Three / five options per review | `review-option-count` (2026-12-01): about ten | gm-design-loop lessons.md |
| Command title "2–5 words, no links" | standalone title: game, slot, what it replaces (2026-12-02) | gm-design-review; question-protocol.md points there |
| gm-scope-options example `--blocking` | never block (gm-design-review) | gm-new-game example is non-blocking |
| "Ask, don't assume" vs "decide, don't ask" | product picks raised non-blocking; engineering decided | gm-core |
| `gm design parity` "not in the CLI yet" | it exists (core #1449 closed) | gm-design-implement, gm-glass |
| Hourly meta-improve pass required | stopped (2026-12-05) | core CLAUDE.md, gm-design-loop step 10 |
| Creator picks the camera (spec v0.5) | style pack sets the camera (2026-12-04) | gm-new-game (unchanged, confirmed) |
| Editor control agent (spec v0.3) | removed in v0.4 | gm-editor-tuning |

## Needs the creator's decision

1. Editor rung: should intake classify each editor request (bug, tuning, look, scene) so only look and scene requests
   start at `phase:mock`? Today every edit starts there; gm-editor tells non-look rows to skip the mock round.
2. Merge gm-map-inspiration into gm-level-design as its step 0, or keep the name you asked for?
3. ce-design-iterator and frontend-design (bake-off arm only): keep after the bake-off, or drop?
4. gm-audio still refuses a "no-redistribution" audio card; the newer standing approval lets owned packs ship in these
   private games. Update gm-audio?
5. Core skill references name commercial games (genre references). Fine, or describe them generically?
6. gm-progression still tells workers to bump `saveSchema` and write a migration when the save shape changes, while
   `no-backwards-compat` says no migrations until you say so. Which holds for saves?
