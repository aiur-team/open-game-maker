---
name: gm-image-mock
description: Load whenever you make an image mock (a scene, setting, mood or art-direction still, a logo lockup, thumbnail, character or aesthetic option; a game screen's still is inspiration only, its target is a code artboard) on a phase:mock ticket (gm-design-mock), a New Game look review, a restyle or a sprite clone round. How to write the art brief, pick rights-cleared pack references, call the mock broker (request-mock.py), make every image an aspect set, critique it with a vision look, and record its provenance.
---

# Image mocks

A creator judges a look fastest from a picture. An image mock is a generated frame built from the game's real pack
assets, for scenes, art direction and moods; a game screen's target is a code artboard (`gm-design-loop`, first
section). What the mock step delivers and how the
round is posted: `gm-design-mock` and `gm-design-review`. This skill is how each image is made.

## Rules that never bend

- **A UI screen is never an image mock:** its rungs run on its board ([design-port.md](../gm-core/references/design-port.md)).
- **Only the broker generates** (see "Generation" below for every generator).
- **Real pack references on every image** (creator, 2026-11-21: "the agent did not upload any pack assets so the images
  don't look anything like the actual in game assets"): 2+ `--ref` files under `assets-local/packs/` or
  `assets-local/sets/`, or, for a logo-derived screen, the game logo. The broker also refuses a pack whose rights lack
  `style-reference` (some vendor licences ban AI reference use). Contract and gotchas: `references/broker.md`.
- **The game's style and camera** (creator, 2026-11-21: "mocks should match the graphics style and isometric angle so
  they can be useful for copying in prototype phase with real engine assets"): exactly the camera the player sees in
  the game (never off-camera or wide shots); characters are the pack's high-res sprites, never small or invented ones.
  Logo-derived screens (title, loading, end, thumbnail) continue the logo's own style, viewpoint and motifs with the
  logo attached, with no dark vignette behind the logo; show the composite early. A thumbnail background follows the
  Thumbnail rule in `../gm-new-game/references/game-media.md` (calm middle, checked in code; logo as its own layer). A game's own camera and logo facts
  live in its `docs/<slug>/` decisions, not here.
- **Every image is an aspect set** (creator, 2026-11-20: "make all images work for all device sizes and aspect ratios
  include phones"): phone portrait first, then phone landscape, tablet and desktop. Never desktop alone, never crop
  through the subject, stretch or letterbox. Sizes, safe areas and the two fill methods: `references/aspect-sets.md`.
  Never scale non-uniformly: `../gm-ui-hud/references/image-distortion.md`.
- **Every image is marked AI-generated in its metadata and carries its record** (creator, 2026-11-21; never as a
  visible badge on app screens, preference `ai-asset-markers`, 2026-12-01): commit the broker's
  `<out>/<id>.json` beside the PNG (kind, model, cost, refs, prompt, time); the review page prints it under the image.
  Compare the masters and skip paid comparisons on their derivatives (preference `mock-bakeoff-size`). The Executor broker defaults to four paid comparisons per ticket per UTC day and skips derivative names in `--bakeoff auto`. See [the broker contract](references/broker.md) for `on`, `off` and receipt fields.
  When the comparison succeeds, show `<id>-nb3.png` beside the primary on the review card. Label each by model and US dollar cost (receipt `cost_usd`). A Codex image uses the API-equivalent estimate and its weekly window before/after (`codex_week_pct`, preference `image-model-and-bakeoff-cost`).
  A round that recreates or varies an existing asset shows the original beside every candidate.
- **A selected image enters a game with its provenance receipt** (`<out>/<id>.receipt.json`, core #3218): register it
  with `gm assets register --receipt`, or a derivative receipt after re-encoding ([broker contract](references/broker.md#provenance-receipts-adopting-a-mock-into-a-game)).
- Functional controls stay where they are (preference `preserve-functional-controls`).

## Generation

The one generation rule every skill links to (gm-asset-variants, gm-3d, gm-sprite-forge, the Sprite Forge tools).
- **Authorised, no ask** (Kevin, 2026-11-10): any installed generation skill may run without asking; mark every output
  AI-generated in its metadata. Installing a new generation tool still needs the creator's yes.
- **Images only through the broker** (`scripts/request-mock.py`), never a built-in image tool (`image_gen`,
  `imagegen`): it skips the reference and rights checks and is off for Codex workers (2026-11-21). Images are free
  through the signed-in Codex CLI. Mockups, logos and look options are generated painted images, never hand-coded SVG
  or code-drawn art (Kevin, 2026-11-13).
- **No keys, no spend, no fal for workers.** Never add or ask for a provider key (it counts as consent to spend). A
  paid or fal step (image-to-3D, TRELLIS) is an Executor host step: write `Executor:` in the workpad with the staged
  inputs; the Executor runs it from its ledger.
- **Paid packs leave the host only as broker references** whose rights include `style-reference`; no other cloud
  processing of pack files.

## Two lanes, set by the ticket label

- **`lane:creative`** (towns, settings and biomes, art direction, moods, logos and thumbnails): image generation for
  composition, lighting and beauty, from the scene's real pack assets
  (creator, 2026-11-20: "mocks do a MUCH better job with creativity, creating beautiful and aspirational directions").
  No lineup, in-engine render or empty field stands in for a mock.
- **`lane:clone`** (rebuilding or varying a pack's sprites): no imagination. Load `gm-sprite-forge` (timing and pixel
  standards: `gm-sprite-animation`), attach the originals, match pixel density, outline, shading and camera exactly. A clone "better" than the original is off-style.

## Make one image

1. **Read what is settled.** `gm context <ticket>` (approved work to extend), `gm design current --json` (the
   creator's latest design), the [decision inventory](../gm-core/references/decision-inventory.md), the feedback ledger `design/feedback.json` (never break or
   repeat a rejected rule; `gm options check` the set), the concept art and the last approved round. An approved design
   exists? Mock with it attached, never off-design (`gm-design-mock`).
2. **Write the art brief once per round** (`references/art-brief.md`): the ten axes (shape, silhouette, value, colour
   roles, edge, material, light, detail, camera, motion) in observable words, plus the moment the frame shows
   (`references/moments.md`). Never "beautiful", "epic", "satisfying", "AAA" or a living artist's name.
3. **Pick the references.** `gm assets search <words> --game <slug> --allowed --use style-reference --pov <camera>` for the scene's
   tiles, buildings, props and characters; look at `gm assets sheet <id...> --out lineup.png` before choosing. Attach
   2-4 refs that together cover ground, structure, character and palette (the broker sends at most 4 and refuses more).
4. **Write the prompt card** (`references/art-brief.md`, "Prompt card"): a fixed baseline block shared by every option
   in the round, then one delta block per option; name each reference by number and role ("Image 1: ground tiles,
   match their pixel density and palette").
5. **Generate** with an aspect the broker supports:

   ```sh
   python3 <this skill>/scripts/request-mock.py --prompt-file brief/a.txt --out review/mocks/<round> \
     --name a-phone-portrait --aspect 9:16 --game <slug> --ref assets-local/packs/<pack>/<tile>.png --ref assets-local/sets/<set>/<render>.png
   ```

   One image per option per view; regenerate only the ones that came out wrong. Edits change one thing: pass the
   approved image as a ref and say "change only X; keep everything else".
6. **Critique before anyone sees it** (`references/critique.md`): the grayscale value test, the silhouette test, the
   three-distance test, the drift list and the feedback ledger. A shell-only agent asks a vision model:
   `request-mock.py --kind look --ref <mock> --ref <pack ref or target> --prompt-file <questions>` writes
   `<out>/<name>-<id>.look.md` ending `VERDICT: pass|fail`; `gm look check --changed --phase mock` gates the PR on it.
   Wrong genre or camera, unreadable HUD, extra limbs or off-kit style: regenerate or drop it. Then `gm-verify`.
7. **Make the aspect set** for every option that survives (`references/aspect-sets.md`), phone portrait first.

## Before a mock becomes a build target

A painted mock can promise what the engine cannot draw. Before the picked mock becomes the next step's target:
1. **Feasibility list:** map every element (camera, board, pieces, background, HUD, characters, effects) to a pack card
   id or an engine feature, and mark what needs code (a shader, procedural geometry) or an engine change. Gaps go to the
   creator as an inventory decision with options, never silently swapped for primitives.
2. **Prefer a paintover of a real capture** when the screen already exists: a `gm shot` still passed as Image 1 with
   "keep the camera, layout and every asset; change only <the light, palette, HUD treatment>". It is closer to
   buildable than a pure prompt.
3. **Evidence matches the mock's moment:** same mode, board size and situation, same camera.
4. **The look check gates the push:** any `VERDICT: fail` or unanswered question on changed stills means no PR; a
   broker error is a blocker to report, never a pass.

## A target clip

When the creator wants the game to look like a video, the creator supplies the clip; never generate, download or ask
a model for one. Upstream's fal generation is not vendored. `python3 .claude/skills/vendor/video-to-game/scripts/study_video.py <clip> -o study/` writes frames, `sheet.jpg`,
a palette and the cuts: follow `.claude/skills/vendor/video-to-game/references/study-the-video.md` and write the
camera, hero, palette and light from named frames into each brief. Compare a build with
`python3 .claude/skills/vendor/video-to-game/scripts/side_by_side.py <clip> <shot.png> -o pairs/ --times <s>` and fix
one difference at a time (`.claude/skills/vendor/video-to-game/references/look-and-post.md`);
`python3 .claude/skills/vendor/video-to-game/scripts/best_window.py <take.mp4> --length 3` finds the liveliest seconds.

## Voice samples

Voice samples go through the same broker; how to make, cast and post them: `gm-voiceover`.

## Done when

- Every image has its broker record committed beside it, 2+ rights-cleared pack refs (or the logo), and a passing look.
- Every surviving option has its aspect set, phone portrait first, with no text under 16 px or outside the safe area.
- The brief, prompt card and feasibility list are in the round folder, so the prototype step can rebuild the mock.

## Other skills and tools
This skill's tools, preferred first: [external-resources.md § Character and item skins](../gm-core/references/external-resources.md#character-and-item-skins).
Every skill: gm-core's [Load when… index](../gm-core/SKILL.md#load-when) (`gm skills search <words>`); every tool: [Other tools](../gm-core/SKILL.md#other-tools). This skill uses `gm assets search`, `gm assets sheet`, `gm context`, `gm design current`, `gm look check`, `gm options check`, `gm shot`; scripts: `scripts/request-mock.py`.
