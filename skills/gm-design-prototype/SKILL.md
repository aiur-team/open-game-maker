---
name: gm-design-prototype
description: Executor only (fleet workers have no Claude Design tool). Use on a ticket labelled phase:prototype, the second step of gm-design-loop, and whenever a UI or game design is made or changed in Claude Design. Build about ten variations of the approved mock on a Claude Design canvas, in context, and export the complete design source for the implement step.
---

# Prototype (`phase:prototype`, effort medium)

Follow `gm-design-loop` for every turn; this skill adds only what the prototype step does.

- **Tool:** always Claude on a Claude Design canvas (`model:claude`). Fleet workers have no Claude Design tool yet, so
  the Executor takes this step in its own session; a worker without the tool records that prerequisite, continues only
  independent work, and never substitutes a screenshot for the design. The app's design canvas mirrors prod screen for
  screen plus the unshipped designs: enumerate the screens from code, keep a coverage table, never skip a page
  (Kevin, 2026-12-02).
- **Deliver:** about ten variations of the approved mock in one round, in context: the real screen or scene rebuilt
  from the real assets and shared components, sound on its event, a playable greybox slice where it is gameplay. Vary a
  meaningful axis (palette, frame weight, density); show each phone-first still or clip beside the approved mock with
  its decision caption, all in one non-blocking Command. For UI, use the web-design skills mapped to the visual lane
  (Impeccable) together with the game's art direction.
- **What the canvas holds per kind of work** (the five ladder activities map onto the steps in
  `../gm-new-game/references/prototype-ladder.md`, "Steps and activities"):
  - a screen, HUD or menu: the real screen rebuilt from the approved design's components and tokens;
  - a scene or setting: the approved concept composed from the real kit sprites or renders, plus the feasibility list
    (each element mapped to card ids, a variant, or a named gap), so the in-engine diorama of `phase:build`
    (`gm-design-implement/references/scene-clone.md`) has nothing left to guess;
  - gameplay: a greybox slice that answers one question about the core verb (`gm-playtest`, "What each playable rung
    must prove"), with real input and sound on its events.
  The in-engine diorama, rendered clips and playable slices are `phase:build` rounds (`gm-design-implement`).
- **Verify before posting** (`gm-verify`): render each variation from the exported source at 390x844 and 844x390 at
  least, open every still yourself, and put each beside the approved mock. A greybox also gets the `gm-playtest`
  first-30-seconds read.
- **Never:** polishing, or drifting from the approved mock. Extend the approved design and its shared components and
  keep the existing product's approved layout and flow.
- **Export the source** before the step ends, and again after every later canvas change in the same turn, so the export
  always matches the newest revision (Kevin, 2026-11-29: "always export claude design updates to the prototype
  folder"). Put it in `prototypes/<name>/` in core or `games/<slug>/design/<name>/` in open-games, with the assets and
  licence notes needed to run it, and record the source artifact and revision. For a large artifact use `design-import`
  if available, else an authenticated Claude CLI session with the design MCP that writes the artifact straight to a
  workspace file (check type, size and SHA-256, then read it in bounded chunks). No secrets, restricted assets or
  download links; if the export or its rights are unavailable, record what is missing.
- **Click-through prototype** (Kevin, 2026-12-14: the app canvas is a full end-to-end flow that is ahead of prod; prod
  catches up to it): `docs/design/ux-canvas/prototype-map.md` names the one current board per screen, and
  `project/prototype-links.json` wires its hotspots. Every approved UI change updates both in the same step: point the
  screen at the new board, update incoming hotspots and redirects from replaced boards, and move those boards to the
  Archive page (change the board registry entry; never delete a file). Run
  `python3 docs/design/ux-canvas/tools/build-proto.py docs/design/ux-canvas/project` to rebuild the prototype layer.
  Register each new artboard in its own `docs/design/ux-canvas/boards/<id>.json` file, with its order rank in that
  file. Before publishing to Claude Design, assemble a temporary `canvas.json` using the `--export` command in
  `docs/design/ux-canvas/README.md`. Import an artifact-bridge export with `--import <path>`
  from outside `docs/design/ux-canvas/`; never commit the single-file canvas manifest. See `docs/design/ux-canvas/README.md` for
  the file shape and sync steps. CI checks the registry with `--check`.
  Serve `docs/design/ux-canvas` on `127.0.0.1:8765` and run
  `node docs/design/ux-canvas/tools/verify-proto.mjs http://127.0.0.1:8765 docs/design/ux-canvas/project <shots-dir>`
  with Playwright and Chromium installed, then publish the changed files to the canvas in patch mode. The prototype
  opens at `<canvas url>#play-Main`, any screen at `#play-<Board>`.
- **Record each review:** artifact and revision, reviewer, and the decision or outstanding feedback, carried forward on
  the same ticket (`gm-design-review`).

## Other skills and tools
This skill's tools, preferred first: [external-resources.md § UI design and app screens](../gm-core/references/external-resources.md#ui-design-and-app-screens).
Every skill: gm-core's [Load when… index](../gm-core/SKILL.md#load-when) (`gm skills search <words>`); every tool: [Other tools](../gm-core/SKILL.md#other-tools).
