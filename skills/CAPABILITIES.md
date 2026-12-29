# Skill capabilities

Run `gm skills route "<ask>"` to suggest the area and up to three roles from the wording of the work. The installed skill pack defines
the match terms and the full mandatory game skill sets. [Machine-readable routes](gm-core/references/capabilities.json),
[ticket role table](gm-core/references/roles.md).

## UI and visual work

| Ask | Filing labels | Main skills and why | Evidence |
| --- | --- | --- | --- |
| OGM app screen or component | `build-lane:web`, `role:ui` | `gm-glass` applies the approved artboards, shared components and tokens. Its workflow uses `impeccable` for critique. | Approved design and library policy. [UI library](../docs/design/ui-library.md), [gm-glass](gm-glass/SKILL.md) |
| Game HUD, menu or on-screen control | `role:ui` | `gm-ui-hud` handles layout, safe areas and control placement. `gm-design-loop` carries the approved mock through to the game. `impeccable` critiques the result. | Current game default after a missed UI route. [open-games #1182](https://github.com/its-everdred/open-games/issues/1182) |
| Game screen from approved source | `role:ui`, `role:design` | Add `gm-design-implement` for export and component reuse, with same-size comparisons of the approved source and build. | Current game default. The comparison with `ce-design-iterator` and `frontend-design` is awaiting complete, comparable runs. [Bake-off #2061](../docs/meta/game-ui-bakeoff.md) |
| Game look, palette or visual polish | `role:visual` | `gm-dream-loop` checks fidelity to the target, `gm-pixel-art` handles pixel finish and `impeccable` reviews screens. | Three Blobs cases inform the fidelity check. [Parity evaluation](../docs/meta/concept-parity-evaluation.md) |
| Concept art or screen mock | `role:concept` | `gm-design-mock` runs the round and `gm-image-mock` makes mock images with real pack references. | Earlier tool and image-model comparisons are partial. [open-games #119](https://github.com/its-everdred/open-games/issues/119) |
| Landing page | Manual skill selection | `landing-page-design` is a candidate for structure and conversion copy where installed. `impeccable` can critique the result. | Candidate pairing awaiting a bake-off and a portable filing route. [Skill inventory](../docs/meta/skills/inventory.md) |

## Other game work

| Ask | Filing label | Main skills and why |
| --- | --- | --- |
| Sprite sheet or cycle | `role:sprite` | `gm-sprite-animation` handles frames and timing. `gm-pixel-art` and `gm-asset-variants` handle finish and variants. |
| Model, rig or 3D scene | `role:3d` | `gm-3d` builds the scene or asset and its page `reference-qa.md` checks it against the reference. |
| Layout, map or environment | `role:setting` | `gm-map-inspiration` finds existing layouts. `gm-level-design` and `gm-assets` use them to build the setting. |
| Sound, music or voice | `role:audio` | `gm-audio` handles sound and mix. `gm-voiceover` handles speech. |
| Effects, shaders or frame rate | `role:vfx` | `gm-vfx` handles effects and `gm-performance` checks their cost. |
| Attacks, enemies or hit feel | `role:combat` | `gm-combat` defines combat behavior and `gm-game-feel` tunes the feedback. |
| Rules or movement | `role:gameplay` | `gm-input` handles input and `gm-game-feel` handles response and feedback. |
| Controls, controller or remapping | `role:controls` | `gm-controls` picks one controller layout for a new game, `gm-input` declares the actions and `gamedev-craft-controls` covers focus loss, holds and conflicts. |
| Pacing, upgrades or onboarding | `role:progression` | `gm-progression` defines the progression and `gm-editor-tuning` exposes the values to test. |
| Rooms, shared state or netcode | `role:multiplayer` | `gm-multiplayer-ready` covers multiplayer integration and `gm-qa` (page `two-accounts.md`) proves a played match. |
| Playtests and regression checks | `role:qa` | `gm-qa` covers journeys and `gm-playtest` exercises playable modes. |
| Packs, adapters or variants | `role:assets` | `gm-pack-adapter` covers imports and `gm-asset-variants` adapts assets. |
| New game scope, flow or plan | `role:game-design` | `gm-new-game` covers the game plan and `gm-research` checks references. |

When a competing skill changes, rerun the same ask with the same inputs, scripted score and side-by-side review. Record
the result and skill revisions. Update the machine-readable route and role mapping together when the evidence changes
the default. [Comparison evidence](../docs/meta/capability-matrix.md).
