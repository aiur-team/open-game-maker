---
name: gm-design-implement
description: Use on a ticket labelled phase:build or phase:polish, the last step of gm-design-loop, and whenever UI is implemented from exported Claude Design source. Build the approved prototype into the real game or app from its exported source, at every screen size, match the exported design detail for detail (gm look sheet and gm look check), playtest every playable round (gm-playtest), then run polish rounds on the live build until the creator approves.
---

# Implement (`phase:build` effort xhigh, then `phase:polish` effort high)

Follow `gm-design-loop` for every turn; this skill adds only what the implement step does. Every board port follows
[design-port.md](../gm-core/references/design-port.md).

- For core UI, the [source size gate](https://github.com/its-everdred/open-game-maker/blob/main/scripts/source-size.mjs) caps files at 500 lines, JS and TS functions at 100, and React components at 250.
- **Copy the board** ([design-port.md](../gm-core/references/design-port.md): `docs/design/ux-canvas/project/<Board>.dc.html` for app screens,
  `games/<slug>/design/<name>/` for games) and the shared component library, never a screenshot reconstruction. Adapt it to the production framework and
  existing contracts while keeping the approved design exactly. Reuse existing components and tokens (a game's library
  is `games/<slug>/design/ui-library.json`, which `gm context` prints for UI tickets); keep game-specific styles out of
  the app's design system. Keep the game gallery and its local dependencies in a dedicated gallery directory inside
  the game. It ships with the build and is accessible to anyone who can access the build; include only redistributable
  files and assets. Register gallery media in `assets.lock.json` and restore the locked files to their gallery paths
  before Vite runs. In standalone forks, remove the temporary copies when Vite finishes, even on failure. Keep media
  separate from HTML, CSS and scripts.
- **A component the export lacks** goes into the library first, in the same PR: add it with a gallery or preview entry
  in the export's own classes and tokens, then use it, and list it in the PR as "ahead of canvas" so the design source
  catches up. Never stop for a missing design tool or canvas access: build from the export you have.
- **Deliver:** the real thing in the game or app at every screen size (390x844, 844x390, 820x1180, 1180x820), carrying
  every approval note over. Earlier steps' throwaway code is replaced, not polished; approved assets on main win over
  anything baked into a mock.
- **Parity** (preference `approved-design-parity`: "i care about replicating even the smallest details"): render each
  exported artboard and capture the build at the same size and state, put them side by side with `gm look sheet`, and
  pass `gm design compare` on the full screen with a difference list ([design-port.md](../gm-core/references/design-port.md)); any visible deviation
  is a defect even when a score passes. Visual evidence supplements the exported source; it never replaces it.
- **Gameplay and scenes climb inside this step,** one round each, each judged against the previous approved output
  (`../gm-new-game/references/prototype-ladder.md`): the in-engine diorama from the kit (`references/scene-clone.md`), then
  rendered clips of its moments, then the playable slice behind a scenario, then `phase:polish` variants.
- **Playable rounds:** run `gm live-build` after each change, run the `gm-playtest` pass (every mode with
  `gm qa playtest <game> --all-modes`, the feel and frame checks, plus `gm verify scene` for scenes), commit,
  run `gm preview` on that commit, and post the round with its playtest notes (`gm-design-review`).
- **Never:** redesigning, dropping an approval note, re-asking for a build the creator already judged, or swapping a
  liked sprite or asset the creator did not ask to change (Kevin, 2026-12-05).
- **Polish (`phase:polish`):** rounds on the live build until the creator approves the last step; feel values are
  URL knobs offered as playable variants (`gm-playtest`, "Tuning and variants").

## Other skills and tools
This skill's tools, preferred first: [external-resources.md § UI design and app screens](../gm-core/references/external-resources.md#ui-design-and-app-screens).
Every skill: gm-core's [Load when… index](../gm-core/SKILL.md#load-when) (`gm skills search <words>`); every tool: [Other tools](../gm-core/SKILL.md#other-tools). This skill uses `gm design parity`, `gm live-build`, `gm look check`, `gm look sheet`, `gm qa playtest`, `gm verify scene`.
