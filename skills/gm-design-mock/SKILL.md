---
name: gm-design-mock
description: Use on a ticket labelled phase:mock, the first step of gm-design-loop, and for the first look review of a New Game. Make screen code artboards or scene image mocks from real pack assets, rough sound takes, and a paper or playable sketch of gameplay; check them and post one review round.
---

# Mock (`phase:mock`, effort low)

A UI mock starts from the existing board and commits any new board ([design-port.md](../gm-core/references/design-port.md), Mock rung).
Game screens are code artboards and a screen image is inspiration only (`gm-design-loop`, first section); image mocks
are for scenes, art direction and moods. The Executor makes the artboards on its Claude Design canvas: a worker writes
`Executor:` in the workpad with the screens it needs and continues the scene and sound options. When a screen already has an image mock, start its artboard from
`gm design spec <image> --out <dir>` (measured parts, palette and type sizes) and compare its render with the image
(`gm look score`) before the design pass.

Follow `gm-design-loop` for every turn; this skill adds only what the mock step does. How each image is made (broker,
references, art brief, aspect sets, critique): `gm-image-mock`. For a game's logo and thumbnail card, load
[gm-game-card](../gm-game-card/SKILL.md). How the round is posted and answered:
`gm-design-review`.

## The step

1. **Start from what is approved.** `gm context <ticket>` and `gm design current --json`. When an approved design or
   earlier approved round exists, every mock attaches it and extends it; an off-design mock is a defect (creator,
   2026-11-27, core #1485). When it covers the screen (for the OGM app: `prototypes/ui/`, then the canvas boards ([design-port.md](../gm-core/references/design-port.md)); for a
   game: its approved UI and decisions), pick one path and name it in the workpad:
   [approved-design-first](https://github.com/its-everdred/open-game-maker/blob/main/preferences/approved-design-first.json)
   - **skip the mock:** build the prototype from the existing components and post it as a play link plus stills
     (`gm-design-prototype`);
   - **mock on the design:** keep this step, with the design's artboards and component stills as references. A ticket
     labelled `design:<name>` (OGM app UI tickets carry `design:ogm-glass`) fails `gm check` when an image mock has no
     ref under a `<name>/` folder.
   Read `games/<slug>/design/art-direction.md` when it exists; it is the game's style card.
2. **List the screens and decisions** the ticket covers: one option set per screen
   ([review-one-pick-per-screen](https://github.com/its-everdred/open-game-maker/blob/main/preferences/review-one-pick-per-screen.json)),
   each an inventory decision in `docs/<slug>/decisions.json` (`gm-editor`, "List the feature's decisions"). A
   redesigned screen starts from research into how 8–12 other games solve that screen (Kevin, 2026-11-15). A mock of
   an existing app screen reproduces the real screen from its code (that screen only, at phone and desktop size) and
   shows the change as a delta on top (Kevin, 2026-11-13).
3. **Write the art brief** (`gm-image-mock`, `references/art-brief.md`) and pick the moment each option shows
   (`references/moments.md` there).
4. **Make at most three options per screen** as code artboards for game screens, or image mocks for scenes and moods
   ([mockup-options-max-3](https://github.com/its-everdred/open-game-maker/blob/main/preferences/mockup-options-max-3.json), Kevin 2026-12-09: "3 max for mockups"; raise them with `--phase mock`, which refuses a fourth), each a
   different axis: never tints of one scene. Generate phone portrait first; make the full aspect set only for options
   that pass the critique.
5. **Critique and verify** each artboard and image (`gm-image-mock` "Critique" for images, then `gm-verify`) and run the gates below.
6. **Post one round** (`gm-design-review`, "Post a round"), recommendation first, each option captioned with the axis it
   explores, labelled as a mock-up. End the turn in human-review; build nothing on the pick.
7. **On approval**, write or extend `games/<slug>/design/art-direction.md` from the approved option: its brief, prompt
   card, refs and feasibility list (`gm-image-mock`, "Before a mock becomes a build target"), and record the answer
   with `gm decisions answer <id> <label> --reuse <round folder>`. The system then moves the ticket to
   `phase:prototype`.

## What else a mock round can hold

- **Rosters are voted item by item.** For characters or any set the game ships several of, ask how many the game starts
  with, then offer twice that many (and never fewer than about ten), each its own card with a name and a one-line
  personality, pushed past the kit's default look (colours, props, expression, pose). Never pre-bundled collections.
- **Supporting pictures** when the review needs them: block sets, frames and palettes. Screen pictures are inspiration;
  the screen target is always a code artboard.
- **Sound** is a rough take from the library, never a description: `gm-audio` (music and effects), `gm-voiceover` and
  `gm-image-mock` "Voice samples" (voices).
- **Gameplay** is a paper mock (an annotated still sequence of one moment) or a playable greybox slice; how it feels is
  never a still (`gm-image-mock` `references/moments.md`, "What a still cannot show").

## Never

Production code or game source changes, hand-coded SVG logos, generic stand-ins, a lineup or empty field in place of
a mock, an in-engine render offered as a mock, an option without media, a built-in image tool. Screen artboards are design source, not game implementation.

## Gates before the PR

- `gm check --lane creative --phase mock`: no game source changed (`games/<slug>/src`, `src/`), and every committed
  image has its request-mock record with 2+ pack/set refs, or the game logo alone for a title, loading, end or thumbnail
  screen.
  On a `design:<name>` ticket each image record also needs a ref under a `<name>/` folder.
- `gm look check --changed --phase mock`: every changed still has a passing look answer.
- Each screen artboard names every panel, button and text in `data-part`, uses real pack assets, and its
  `review/decisions.json` entry gives `source` (the artboard page) and `scenario` once it is approved.
- `gm options check` on each option set against the feedback ledger.
- `gm check images` when the round adds or changes an image slot in `gm.manifest.json`.

## Other skills and tools
This skill's tools, preferred first: [external-resources.md § UI design and app screens](../gm-core/references/external-resources.md#ui-design-and-app-screens).
Every skill: gm-core's [Load when… index](../gm-core/SKILL.md#load-when) (`gm skills search <words>`); every tool: [Other tools](../gm-core/SKILL.md#other-tools). This skill uses `gm check`, `gm design spec`, `gm check images`, `gm context`, `gm decisions answer`, `gm design current`, `gm look check`, `gm options check`.
