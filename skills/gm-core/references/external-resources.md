# External resources

The one list of external repos, tools, libraries and services OGM has found, trialled, uses or turned down (Kevin
2026-12-14: "first look at the tools that we have through the skills that we have, and then second, check that resource
list for anything else that might be useful"). Check it unasked, after `gm skills search <words>`, before building
anything from scratch, and say in the workpad what you checked (preference `resources-before-scratch`).

- **Status:** **in-use** (a skill, script or game runs it) · **available** (licence fits; adopt it on a ticket) ·
  **reference-only** (study or copy the technique, don't ship the code: AGPL/GPL, source-available, or the wrong
  engine) · **punted** (Kevin or a review deferred it) · **rejected** (with why; don't re-propose without new facts).
- **Kevin's ranking** (2026-12-15: "end in a bake off so we can prioritize, deprioritize and include feedback"):
  **preferred** (Kevin liked it in a bake-off; reach for it first where it passed the shipping gates) · **in-bake-off**
  (candidate for the linked trial) · **deprioritized** (Kevin disliked it; try other eligible tools first).
  For normal work, try preferred, in-use, available, then deprioritized tools. Try in-bake-off candidates within
  the linked trial. The current control remains the default while the trial is open.
  Record each reviewed arm's Like as **preferred** or Dislike as **deprioritized**, with
  `feedback: "<his words>" (<date>, card <key>)` and the arm's metrics row from `gm bakeoff table`
  ([gm-bake-off](../../gm-bake-off/SKILL.md)) on its catalog line. Update the matching routing row with the winner.
  If no arm wins, keep the control first and record the feedback and result.
- **Before adopting:** recheck licence and activity on the repo; a new dependency under 1,000 stars needs the exception
  named in the PR (AGENTS.md). No account, purchase or provider key without the Executor (spend and licence rules hold).
  `?` means the licence was not recorded.
- **Adding one:** edit [resources.json](resources.json), never the lists below, then run `node scripts/resources-page.mjs`.
  Besides link, what it does, licence, status and date, a tool we can use needs its roles and the words a game maker
  would say; `gm skills search <words>` and the text an agent starts with find it by those.
- Asset packs (sprites, models, sounds) are not listed here: search them with `gm assets search` and `gm packs`.

## Game Maker tool locations

- **Packs and catalogue** use `gm assets search`, `gm packs`, `gm maps search` and
  `<app-host>/catalogue?kind=<kind>&q=<words>`.
- **Generation** uses gm-image-mock's broker (`scripts/request-mock.py`) for every generated image,
  gm-sprite-forge and its agent-sprite-forge skills (`generate2dsprite`, `codeart2d`) for sprites,
  gm-voiceover for voice and gm-trailer for video.
- **Verification and review** use `gm check`, `gm test`, `gm run`, `gm shot`, `gm look`, `gm verify`, `gm qa`,
  `gm perf`, `gm trailer`, `gm live-build` and `gm review post`.
- **Skill scripts** live under `skills/<skill>/scripts/`. The references under `vendor/` include `threejs`, `phaser`,
  `gamedev` and `impeccable/impeccable`. Use the [role list](roles.md) to find the relevant one.
- **Host-only work** includes PC studio renders, local CI, publishing and blob registration. Add an `Executor:`
  entry to the workpad and list the staged files.

## By skill

Each area names its skills and its tools in reach-for order; the full line (licence, status, date) is in the sections
below. Paid or credit-spending tools **need Kevin's OK**. Generated output is flagged AI-generated in its metadata, and
pack files reach image generation only as mock references, from packs whose rights include `style-reference`.

Animation repo verdicts come from [Ethan's thread](https://x.com/ethanm876/status/2132726287588548924), with truncated
repo paths cross-checked against [the same list with full links](https://teapaw.org/Hartdrawss/status/2131758675211468849).
The Blobs HUD trial is [#3135](https://github.com/its-everdred/open-game-maker/issues/3135) and waits for Kevin's arm selection.

### UI design and app screens

- **Skills:** gm-design-mock, gm-design-prototype, gm-design-implement, gm-glass, `vendor/impeccable`.
- **Reach for:** the approved Glass design and shared UI components. Use the approved Claude Design export where the task names one. Use impeccable for critique, Lucide / Tabler, Fontsource or Morphicons for parts, and CSS / Web Animations for approved motion. If Motion wins #3135, consider it for React layout, gesture and shared-element transitions.
- **Cost and rights:** CSS and the local critique tools need no paid service. Check per-font licences. Claude Design is a hosted Executor step. Recraft needs Kevin's OK.

### In-game UI and HUD skins

- **Skills:** gm-ui-hud, gm-game-feel, gm-vfx, gm-input, gm-glass.
- **Reach for:** the game's approved HUD and pack assets. Use CSS / Web Animations for DOM motion, `gm-phaser/references/tweens.md` for engine-owned effects, and Effekseer or pixelfx for bursts. Use game-icons.net, Departure Mono or capsule-club-ui for compatible parts. In #3135, compare the native control with anime.js for DOM timelines and SVG motion, Motion for springs, and optional Two.js for vector bursts.
- **Visual reference:** use GameFeelings clips as links when studying feedback techniques. Show a creator what a feel word means with the live animations of the Game Dev Cheat Sheet (gm-game-feel). In #3183, Kevin selected one escalating inked COMBO! stamp with a persistent progress bar.
- **Cost and rights:** the bake-off libraries run locally under MIT. Game-icons.net uses CC BY 3.0 or CC0 per icon, Departure Mono uses SIL OFL 1.1, and pack assets keep their source rights.

### VFX

- **Skills:** gm-vfx, gm-game-feel, gm-performance.
- **Reach for:** pixelfx for pixel art and Effekseer for authored effects, both through `@gm/sdk`. For ready-made pixel sheets, search the packs nerijs-pvfx-foundry, untiedgames-super-pixel-effects-gigapack-free and ansimuz-explosion-pack-1; for 2D particle textures, kenney-particle-pack, kenney-smoke-particles and kenney-explosion-pack; for low-poly effect models, synty-polygon-particle-fx. The full lines are in [VFX](#vfx-10).
- **Cost and rights:** all free and local. The Super Pixel Effects pack needs a credit. The free tier of bdragon1727-1050-rpg-effects-free is non-commercial only.

### Character and item skins

- **Skills:** gm-assets, gm-asset-variants, gm-image-mock, gm-pixel-art, gm-sprite, gm-sprite-forge, gm-3d.
- **Reach for:** `gm assets search` to find the pack original. For locked GLB models, use `gm assets variant` to recolour or attach props and Blender for refits. For 2D palettes, follow gm-asset-variants' copy-and-recolour path, using xprite-phase or Spectral.js where they fit. Use Universal LPC for layered gear and the gm-image-mock broker for an authorised mock.
- **Cost and rights:** local tools are free to run. The existing Codex broker covers approved mock generation. Record each LPC layer's licence and keep pack derivatives under their source rights. Only approved `style-reference` assets may enter the mock broker.

### Sprites and animation

- **Skills:** gm-sprite, gm-sprite-forge, gm-pixel-art; Sprite Forge's generate2dsprite, codeart2d.
- **Reach for:** pack sprites first. Use the Blender 8-direction render rig when starting from a 3D model, then Mesh2Motion for rigs, rembg / BiRefNet for cut-outs, or sprite-stacking for layered depth. Pick licensed clips such as Quaternius or the pack's own animations. Use Lottie Web as reference when working with existing rights-cleared Lottie JSON.
- **Cost and rights:** the local render path requires no paid service. 100STYLE requires CC BY attribution. Mixamo is hosted and allows project use with limits on clip redistribution and ML training. Only upload meshes we own. fal spends credits, and paid Spine or Cascadeur licences need Kevin's OK.

### Maps and levels

- **Skills:** gm-level-design, gm-map-inspiration, gm-hd2d, gm-editor.
- **Reach for:** `gm maps search --maps` before designing. Use Tiled JSON for authored layouts, then Wave Function Collapse, simplex-noise or rot.js for procedural fill. Consider Konva for an editor canvas with draggable, transformable objects and app-defined snapping. For private VTT map tagging, use Qwen3-VL-2B-Instruct locally, with CLIP ViT-L/14 as the quick, labelled fallback.
- **Cost and rights:** all free and local; CC3+ is owned (layouts are inspiration, not shipped files).

### Audio

- **Skills:** gm-audio, gm-voiceover; the host pixabay-music skill.
- **Reach for:** library tracks (`gm assets search`), analysed with beat_this, Essentia, CLAP and PyMusicLooper. Use ZzFX or jsfxr for SFX, Tone.js or BeepBox for code-composed music, and FluidSynth with GeneralUser GS or VSCO-2 / VCSL for MIDI renders. Use Freesound for single effects. For voices, follow gm-voiceover's local Chatterbox draft path or its authorised media-broker path for creator casting.
- **Cost and rights:** check the licence of each sound, SoundFont and library track. Freesound licences vary per sound, so check usage rights and attribute where required. Voice references need consent or a synthetic preset. ElevenLabs is a paid API and needs Kevin's OK for new voices or uses.

### Video and trailers

- **Skills:** gm-trailer, gm-asset-showcase.
- **Reach for:** HyperFrames with ffmpeg for scripted compositions, gm-trailer's assembly scripts for gameplay cuts, and Unreal / Unity / Blender on the PC render studio for pack trailers. Use motion-skills or animate for beat timing and CCapture.js for canvas frame capture. Remotion, Motion Canvas and Manim are references for composition techniques.
- **Cost and rights:** HyperFrames and ffmpeg render locally with rights-cleared inputs. Check the terms of the footage, music, fonts and pack assets. Remotion is source-available under eligibility-based terms. Grok video uses a paid provider and needs Kevin's OK.

### 3D to 2D

- **Skills:** gm-3d, gm-sprite-forge, gm-hd2d.
- **Reach for:** a pack model through the Blender render rig (headless, `ogm-heavy.slice`), or the PC studio for Unity and Unreal; three.js for runtime 3D; glTF Transform / gltfpack to optimise; TripoSR or Stable Fast 3D for local image-to-3D.
- **Cost and rights:** Blender is GPL software. Pack inputs and rendered derivatives keep their source rights. Check model terms for local image-to-3D. Hosted fal routes spend credits and belong to the authorised Executor route in gm-sprite-forge. Keep pack files local.

### QA and capture

- **Skills:** gm-verify, gm-qa, gm-playtest, gm-3d, gm-performance.
- **Reach for:** Playwright through `gm qa drive` for a solo journey, `gm qa reach` for keyboard-only and touch-only input checks, or `gm qa multiplayer` for two accounts. Use `gm look shell --mp4` for local gameplay capture, pixelmatch and LPIPS for look diffs, axe-core for accessibility and web-vitals for performance. Use ffmpeg for review MP4s and gifenc for standalone share GIFs.
- **Cost and rights:** all free and local.

<!-- Generated from resources.json by `node scripts/resources-page.mjs`: edit that file. -->

## Pixel art & sprites (37)

- [Codex image generation (image_gen.imagegen)](https://openai.com/codex) — Free signed-in image generation for mocks via broker · ? · **in-use** · 2026-11-13 · used by gm-image-mock
- [BiRefNet](https://github.com/ZhengPeng7/BiRefNet) — Background removal segmentation model (used via rembg) · MIT · **available** · 2026-10-21
- [jscanify](https://github.com/puffinsoft/jscanify) — In-browser paper detection and crop for drawing photos · MIT · **available** · 2026-10-21
- OpenCV.js — Computer vision in the browser (jscanify dependency) · ? · **available** · 2026-10-21
- [rembg](https://github.com/danielgatis/rembg) — Server-side background removal: paper drawing photo to sprite · MIT · **available** · 2026-10-21
- U2-Net / IS-Net models — Background removal models used by rembg · Apache-2.0 · **available** · 2026-10-21
- [Universal LPC Spritesheet Character Generator](https://github.com/LiberatedPixelCup/Universal-LPC-Spritesheet-Character-Generator) — Layered 2D RPG character spritesheet generator · per-image CC0/CC-BY/CC-BY-SA/GPL · **available** · 2026-10-24 · used by gm packs sync lpc
- [Aseprite](https://github.com/aseprite/aseprite) — Pixel art editor and animator · EULA (source-available) · **reference-only** · 2026-10-21
- [aseprite-mcp-rust](https://github.com/asugan/aseprite-mcp-rust) — MCP server so agents draw, animate and export pixel art through Aseprite (144 tools, one Rust binary); needs an Aseprite install · no licence file · **reference-only** · 2026-12-16 · Kevin 12-16: tagged for pixel art
- [FoozleCC render_8_direction_sprites](https://github.com/FoozleCC/blender_scripts/blob/main/render_8_direction_sprites) — Blender script rendering 8-direction sprite sheets · ? · **reference-only** · 2026-11-19
- [Godot Pixel Renderer](https://github.com/bukkbeek/GodotPixelRenderer) — Godot 3D-to-pixel sprite renderer · ? · **reference-only** · 2026-11-19
- [hitherdither](https://github.com/hbldh/hitherdither) — Python dithering library · ? · **reference-only** · 2026-11-19
- [libimagequant](https://github.com/ImageOptim/libimagequant) — Palette quantisation library · ? · **reference-only** · 2026-11-19
- [Lospec Blender toolkit](https://lospec.com/blender-toolkit) — Blender toolkit for 3D pixel art · ? · **reference-only** · 2026-11-19
- [PixelOE](https://github.com/KohakuBlueleaf/PixelOE) — Image to pixel-art downscaling · ? · **reference-only** · 2026-11-19
- [ProPixelizer](https://propixelizer.github.io/docs/usage/tips) — 3D-to-pixel shader with stepped animation · ? · **reference-only** · 2026-11-23
- [Sprite Sheet Generator padding guide](https://spritesheetgenerator.online/guides/sprite-sheet-packing-padding) — Atlas padding, extrude and nearest-filter guidance · ? · **reference-only** · 2026-12-02 · used by gm-sprite
- [unfake.js](https://github.com/jenissimo/unfake.js) — Cleans AI fake pixel art to true grid · ? · **reference-only** · 2026-11-19
- FLUX.1 [schnell] — Self-hosted open image model · Apache-2.0 · **punted** · 2026-10-21
- FLUX.2 [klein] 4B — Self-hosted open image model, fits ~8 GB VRAM · Apache-2.0 · **punted** · 2026-10-21
- [OpenAI gpt-image](https://developers.openai.com/api/docs/guides/image-generation) — Paid 2D sprite/background generation; transparent PNG, reference edits · ? · **punted** · 2026-10-21
- [Pixel Plays](https://github.com/amirmushichge/pixel-plays) — Isometric pixel dioramas: dither, hue-shifted ramps, edge lines; pixel-finish recipe · MIT code, music not MIT · **punted** · 2026-11-26
- [PixelLab](https://www.pixellab.ai/pixellab-api) — 2D pixel sprite generation and animation API · commercial OK · **punted** · 2026-10-21 · used by core #1282
- [SpriteCook snow & ice guide](https://www.spritecook.ai/blog/2d-pixel-art-snow-and-ice) — Per-pixel snow/ice technique; SpriteCook itself is a paid AI generator · guide (no tool) · **punted** · 2026-11-26
- @imgly/background-removal-js — In-browser background removal · AGPL-3.0 · **rejected (AGPL, inactive since 2025-07)** · 2026-10-21
- [aseprite-mcp](https://github.com/diivi/aseprite-mcp) — MCP server driving Aseprite · MIT · **rejected (below star bar, paid app)** · 2026-10-21
- BRIA RMBG 1.4/2.0 — Background removal model · CC BY-NC · **rejected (non-commercial)** · 2026-10-21
- FLUX.1 [dev] / FLUX.2 klein 9B — Self-hosted open image models · non-commercial · **rejected (non-commercial licence)** · 2026-10-21
- God Mode — AI 2D game art generator · ? · **rejected (vendor evidence only; concept only)** · 2026-11-23
- [Google Gemini image/music (Nano Banana, Imagen, Lyria)](https://ai.google.dev/gemini-api/terms) — Google image and music generation APIs · ? · **rejected (under-18 terms; out until written OK)** · 2026-10-21
- imgly background-removal — In-browser background removal · AGPL · **rejected (AGPL)** · 2026-10-21
- Ludo.ai — AI 2D game art generator · ? · **rejected (vendor evidence only; concept only)** · 2026-11-23
- [PixelOver](https://pixelover.io/) — Paid 3D/2D to pixel-art converter · paid · **rejected (paid, no spending)** · 2026-11-19
- [Retro Diffusion](https://www.retrodiffusion.ai/) — AI pixel-art generator · ? · **rejected (48 px default too small; shape drift)** · 2026-10-21
- Scenario — AI 2D game art generator · ? · **rejected (vendor evidence only; concept only)** · 2026-11-23
- SDXL + pixel LoRA + ControlNet (local) — Local diffusion pixel sprite generation · OpenRAIL++ · **rejected (weak consistency, CPU too slow)** · 2026-11-19
- [Stability image API (Core/Ultra)](https://docs.stability.ai/pricing) — Paid image generation API · ? · **rejected (trains on inputs by default, no advantage over OpenAI)** · 2026-10-21

## 3D & render (59)

- [Blender](https://www.blender.org) — Headless 3D render rig for sprite rebuilds · GPL · **in-use** · 2026-11-19 · used by gm-sprite-forge, gm-3d
- [fal.ai (TRELLIS image-to-3D)](https://fal.ai) — Hosted generation API; TRELLIS image-to-3D ~$0.02/model · ? · **in-use** · 2026-11-20 · used by gm-sprite-forge
- [glTF Transform](https://github.com/donmccurdy/glTF-Transform) — glTF optimize/compress/resize CLI and API · MIT · **in-use** · 2026-10-21 · used by gm-pack-import, gm build assets
- [meshoptimizer / gltfpack](https://github.com/zeux/meshoptimizer) — Mesh compression and glTF packing; meshopt decoder · MIT · **in-use** · 2026-10-21
- [recast-navigation-js](https://github.com/isaac-mason/recast-navigation-js) — 3D navmesh for three.js · MIT · **in-use** · 2026-10-24 · used by packages/sdk
- [Rodin Gen-2.5 fast (Hyper3D)](https://fal.ai/models/fal-ai/hyper3d/rodin) — Image-to-3D; routed for foliage and props · ? · **in-use** · 2026-11-20 · used by gm-sprite-forge
- [three.js](https://github.com/mrdoob/three.js) — 3D web engine; wrapped by @gm/sdk/three, code-built low-poly props · MIT · **in-use** · 2026-10-21 · used by gm-3d
- [TRELLIS (fal)](https://fal.ai/models/fal-ai/trellis) — Image-to-3D; routed for characters (v1 multi) and trees (v2) · ? · **in-use** · 2026-11-20 · used by gm-sprite-forge
- [TRELLIS / TRELLIS.2](https://github.com/microsoft/TRELLIS.2) — Image-to-3D mesh generation (HF Space or fal) · MIT · **in-use** · 2026-11-19
- [Unity (batch renders)](https://unity.com) — Headless pack stills/turntables on PC render studio · ? · **in-use** · 2026-10-21 · used by gm-3d
- [3dviz-pro-max](https://github.com/viettranx/3dviz-pro-max) — Idea to Three.js or Blender scene; render-studio setup · MIT · **available** · 2026-12-14
- [ambientCG API](https://docs.ambientcg.com/api/v2/) — CC0 PBR materials and HDRIs API · CC0 · **available** · 2026-10-24
- [building-configurator-threejs](https://github.com/achrefelouafi/building-configurator-threejs) — Block geometry to detailed building in real time (Three.js); editor-mode idea · MIT · **available** · 2026-11-26
- [detect-gpu](https://github.com/pmndrs/detect-gpu) — GPU tier detection from renderer string · MIT · **available** · 2026-10-31
- [Elastic Clothing Fit](https://github.com/VRC-Staples/Elastic-Clothing-Fit) — Blender add-on refitting outfits to other bodies · GPL-3 · **available** · 2026-11-24
- [Hunyuan3D](https://github.com/Tencent-Hunyuan/Hunyuan3D-2.1/blob/main/LICENSE) — Image-to-3D mesh generation (v2 via fal) · Tencent licence; excludes EU/UK/KR · **available** · 2026-11-19
- [Hunyuan3D (fal)](https://fal.ai/models/fal-ai/hunyuan3d/v2/multi-view) — Image-to-3D candidate arm in bake-off · ? · **available** · 2026-11-20 · used by gm-sprite-forge
- [Idol Max turbo (fal)](https://fal.ai/models/speridlabs/idol/max/turbo) — Image-to-3D with rigged character output · ? · **available** · 2026-11-20 · used by gm-sprite-forge
- [KTX-Software / Basis Universal](https://github.com/KhronosGroup/KTX-Software/) — KTX2/Basis GPU texture compression · Apache-2.0 · **available** · 2026-10-31
- [MCP for Blender (ahujasid)](https://github.com/ahujasid/mcp-for-blender) — MCP server letting agents build Blender models · MIT · **available** · 2026-10-21
- [MPFB2 (MakeHuman for Blender)](https://extensions.blender.org/add-ons/mpfb/) — MakeHuman bodies and CC0 clothing in Blender · ? · **available** · 2026-11-24
- [Robust Weight Transfer](https://github.com/sentfromspacevr/robust-weight-transfer) — Blender skin weight transfer fixing armpit/crotch · GPL-3 · **available** · 2026-11-24
- [sand3d](https://github.com/Sandflow-ai/sand3d) — Props written as short Python programs over Blender, exported as GLB with named joints; only when no pack has the prop; needs Python 3.11 or 3.13 and 1 GB, then a compression pass · Apache-2.0 · **available** · 2026-11-06 · tried in #546 (`docs/research/sand3d-props.md`)
- [SAM 3D Objects / Body (fal)](https://fal.ai/models/fal-ai/sam-3/3d-objects) — Cheapest image-to-3D and human body fit candidate · ? · **available** · 2026-11-20 · used by gm-sprite-forge
- [SPAR3D](https://github.com/Stability-AI/stable-point-aware-3d) — Stability point-aware image-to-3D · ? · **available** · 2026-11-19
- [Stable Fast 3D](https://github.com/Stability-AI/stable-fast-3d) — CPU image-to-3D mesh · Stability community licence · **available** · 2026-11-19
- [TerminalSkills blender-scripting](https://github.com/TerminalSkills/skills) — Headless Blender 5.x CLI scripting skill · Apache-2.0 · **available** · 2026-10-24 · used by gm-pack-import
- [Tripo (fal)](https://fal.ai/models/tripo3d/h3.1/multiview-to-3d) — Image-to-3D; AnyKit's hard-surface pick · ? · **available** · 2026-11-20 · used by gm-sprite-forge
- [TripoSR](https://github.com/VAST-AI-Research/TripoSR) — CPU image-to-3D mesh · MIT · **available** · 2026-11-19
- [camera-controls](https://github.com/yomotsu/camera-controls) — Smooth three.js camera: damped orbit, dolly, follow, fit to box, collision · MIT · **available** · 2026-12-31
- [EZ-Tree](https://github.com/dgreenheck/ez-tree) — Procedural three.js trees with seed, presets and GLB export; pack trees first, its bark and leaf textures look realistic beside low-poly packs · MIT · **available** · 2026-12-31
- [CozyClay](https://github.com/HaD0Yun/CozyClay) — Browser scene blockout, posing, camera planning · AGPL-3.0 · **reference-only** · 2026-12-14
- [Draco](https://github.com/google/draco) — Mesh compression; slower decode than meshopt · Apache-2.0 · **reference-only** · 2026-10-31
- [glTF Tutorials (Khronos skins)](https://github.com/KhronosGroup/glTF-Tutorials) — glTF skinning tutorial · ? · **reference-only** · 2026-12-02 · used by gm-3d
- [holokat/game-assets](https://github.com/holokat/game-assets) — Procedural Three.js armor generator, 168 GLB variants · MIT (project-authored) · **reference-only** · 2026-11-26
- [Paprika3D Mixamo retarget guide](https://paprika3d.com/docs/guides/threejs-retarget-mixamo-animation) — Guide to retarget Mixamo clips in three.js · ? · **reference-only** · 2026-12-02 · used by gm-3d
- [Poly Haven API](https://github.com/Poly-Haven/Public-API) — CC0 models/textures/HDRIs API · CC0 assets (API terms conflict) · **reference-only** · 2026-10-24
- [ryzomblend](https://sourceforge.net/projects/ryzomblend/) — Blender conversion tools for Ryzom MMO art · ? · **reference-only** · 2026-11-26
- [Lume](https://github.com/lume/lume) — GPU 3D HTML custom elements on three.js · MIT · **reference-only** · 2026-12-15 · ethanm876 thread (three.js and @gm/sdk/three cover it)
- [Spark](https://github.com/sparkjsdev/spark) — Gaussian splat renderer for three.js, real captured places; measure on a phone before any use · MIT · **reference-only** · 2026-12-31
- [Blender MCP (ahujasid)](https://github.com/ahujasid/blender-mcp) — LLM-driven Blender modelling over MCP, sandbox only · MIT · **punted** · 2026-10-21 · used by gm-pack-import, gm-kitbash-3d
- [Blender official MCP server](https://www.blender.org/lab/mcp-server/) — Blender's own MCP server; runs LLM code unguarded · ? · **punted** · 2026-10-21
- [Jiggle Physics (Blender add-on)](https://github.com/naelstrof/blender-jiggle-physics) — Bone jiggle physics for robes, capes, hair · GPL-3.0 · **punted** · 2026-11-24
- [Outfit Refit](https://superhivemarket.com/products/outfit-refit) — Outfit refit reading Mixamo/MakeHuman bones, $19 · paid · **punted** · 2026-11-24
- [RadFit](https://superhivemarket.com/products/radfit--fit-any-outfit-to-any-body) — Fits outfits across bodies and rigs, $15 · paid · **punted** · 2026-11-24
- Rodin / Hyper3D — Paid image-to-3D with smart low-poly · ? · **punted** · 2026-10-21
- [SkyboxMaker](https://skyboxmaker.com) — Procedural WebGL skybox editor; free 2K, paid 8K/HDR · outputs free commercial · **punted** · 2026-11-26
- Stability SF3D / SPAR3D — Self-hostable or API image-to-3D with remesh · Stability Community License · **punted** · 2026-10-21
- [Blender Agent MCP (PoBruno)](https://github.com/PoBruno/mcp-blender-agent) — Blender MCP server, 216 tool schemas · MIT · **rejected (more tokens and traps than headless script)** · 2026-11-24
- [CLI-Anything cli-anything-blender](https://github.com/HKUDS/CLI-Anything) — pip REPL generating bpy from JSON scene format · Apache-2.0 · **rejected (needless abstraction, no glTF)** · 2026-10-24
- [godogen_assets](https://github.com/htdt/godogen_assets) — Local GPU asset-gen tools (images, 3D, rig, audio, TTS) · none · **rejected (no licence; needs NVIDIA GPU)** · 2026-10-24
- Hunyuan3D 2.1 — Self-hosted image-to-3D model · Tencent Hunyuan licence · **rejected (unlicensed in EU, UK, South Korea)** · 2026-10-21
- [Master Character Creator (Soft Kitty)](https://www.fab.com/listings/ff618db0-2120-4d84-af3a-9bb5bb0d7006) — Unity modular character/armor customization toolkit · Fab (AI use Yes) · **rejected (Kevin passed 11-26)** · 2026-11-26
- [Meshy](https://docs.meshy.ai/en/api/pricing) — Hosted text/image-to-3D · commercial API · **rejected (trains on non-Enterprise inputs)** · 2026-10-21
- [Plating Generator](https://blendermarket.com/products/plating-generator) — Blender sci-fi hull plating generator · paid · **rejected (sci-fi plating, not armour)** · 2026-11-24
- [Simply Cloth](https://superhivemarket.com/products/simply-cloth) — Blender cloth draping, $36 · paid · **rejected (over budget)** · 2026-11-24
- TRELLIS.2 — Self-hosted image-to-3D model · MIT code; nvdiffrast non-commercial · **rejected (GLB export needs non-commercial nvdiffrast)** · 2026-10-21
- [Tripo](https://www.tripo3d.ai) — Paid text/image-to-3D API and CLI · ? · **rejected (paid API)** · 2026-10-21
- [VibeCAD gltf-transform skill](https://github.com/rawwerks/VibeCAD) — Thin gltf-transform CLI skill, CAD oriented · MIT · **rejected (thin; write our own)** · 2026-10-24

## VFX (11)

- [aura-clash-ui](https://github.com/finktheartist/aura-clash-ui) — Anime WebGL2 fire/beam-clash UI shader, vendored into Blobs · MIT · **in-use** · 2026-12-01 · used by Blobs (attack bar fire)
- [Effekseer for WebGL](https://github.com/effekseer/EffekseerForWebGL) — Particle effect runtime behind @gm/sdk/vfx (1.80.8, vendored) · MIT · **in-use** · 2026-11-24 · used by gm-vfx, Dusk Helm (arena), Goblin Cellar (fire)
- [Effekseer](https://github.com/effekseer/Effekseer) — Particle effect editor with headless CLI export · MIT; sample textures CC0 · **in-use** · 2026-11-24 · used by gm-vfx (`scripts/effekseer.sh`)
- [pixelfx](https://github.com/patch-gg/pixelfx) — Pixel VFX generator with agent CLI · MIT · **in-use** · 2026-10-30 · used by third_party/pixelfx, gm-vfx, Blobs (match sparks)
- [Sprite Fusion pixel-art VFX](https://www.spritefusion.com/pixel-art-vfx) — Open-source pixel VFX sim adapted inside pixelfx · MIT · **in-use** · 2026-10-30 · used by gm-vfx
- [00GameDevs VFX Library](https://github.com/00vchannel/00GameDevs-VFX-Library) — 100 procedural three.js effects (explosions, beams, vortices, swords), no textures or models, copy-in modules · MIT · **available** · ranking **in-bake-off** · 2026-12-22 · used by open-games #2122
- [pmndrs postprocessing](https://github.com/pmndrs/postprocessing) — three.js postprocessing effects library · Zlib · **available** · 2026-10-24 · used by gm-vfx
- [xprite-phase](https://github.com/rhinoc/xprite-phase) — Crisp per-pixel weather/weathering, palette-preserving relight (npm @xprite/phase) · MIT · **available** · 2026-11-29
- [GameFeelings](https://www.gamefeelings.net/) — Tagged gameplay and HUD clips. Link the references; keep footage out of builds, captures and training · proprietary · **reference-only** · 2026-12-16 · gm-game-feel, gm-ui-hud, #3183 · [Hatsumei Robo Battle](https://www.gamefeelings.net/clip/4280d8a4da4a19ba8f12) · feedback: "i like the direction of the COMBO! but its still flat and we should stick to a single design. you can have different numbers of combo make the style grow more intense but it should still be cohesive. also don’t hide until combo complete" (2026-12-16, card pr-look-core-3183-arms)
- [Pixel Composer](https://github.com/Ttanasart-pt/Pixel-Composer) — Node-based pixel-art VFX/animation tool; technique reference (153 gallery effects) · MIT source, paid binaries · **reference-only** · 2026-11-26 · used by Open-Games #1044
- [WebGL Fluid Simulation](https://github.com/PavelDoGreat/WebGL-Fluid-Simulation) — Real-time 2D fluid in WebGL, smoke and ink technique; no changes since 2024 · MIT · **reference-only** · 2026-12-31

## Shaders (7)

- [glsl-studies](https://github.com/gokayfem/glsl-studies) — 307 WebGL2 GLSL studies (cloth, fur, terrain, optics) with previews · MIT · **available** · 2026-11-29
- [LutLight2D](https://github.com/NullTale/LutLight2D) — Unity 2D lighting snapped to a palette LUT; technique ports to a Phaser shader · MIT · **reference-only** · 2026-12-01 · used by Dusk Helm (on hold)
- [matcap (hughsk)](https://github.com/hughsk/matcap) — GLSL matcap lookup for stylized surfaces like goo · MIT · **reference-only** · 2026-11-10 · used by gm-3d
- [MiniMax shader-dev](https://github.com/MiniMax-AI/skills) — ShaderToy-style GLSL technique library skill · MIT · **reference-only** · 2026-10-24 · used by gm-vfx
- [threejs-psx-shader](https://github.com/lferreira457/threejs-psx-shader) — PSX-style retro shader for three.js · MIT · **reference-only** · 2026-10-21
- [webgpu-claude-skill](https://github.com/dgreenheck/webgpu-claude-skill) — WebGPU three.js TSL skill: post, toon, compute · none · **reference-only** · 2026-10-24 · used by gm-vfx
- [LYGIA](https://github.com/patriciogonzalezvivo/lygia) — Large GLSL/WGSL shader function library (water, lighting, noise) · Prosperity 3.0, noncommercial only; study, don't ship · **reference-only** · 2026-12-31

## Physics (4)

- [Rapier](https://github.com/dimforge/rapier) — Physics engine for 3D bodies that push, stack or tumble, and KayKit collider recipes · Apache-2.0 · **in-use** · 2026-10-21 · used by gm-genre-*, packages/sdk, gm-new-game
- [planck.js](https://github.com/piqnt/planck.js) — 2D Box2D physics with serializer · MIT · **available** · 2026-10-21
- [matter-js](https://github.com/liabru/matter-js) — 2D physics, no serializer · MIT · **reference-only** · 2026-10-21
- [r3f-skills](https://github.com/EnzeD/r3f-skills) — React Three Fiber skills; Rapier physics pitfall list · none · **reference-only** · 2026-10-24 · used by gm-genre-*

## Audio, music & voice (63)

- [beat_this](https://github.com/CPJKU/beat_this) — Beat and downbeat tracker · MIT · **in-use** · 2026-10-27 · used by scripts/audio/analyze.py
- [BeepBox](https://github.com/johnnesky/beepbox) — Chiptune music sequencer · MIT · **in-use** · 2026-10-21
- [Chromaprint / pyacoustid](https://pypi.org/project/pyacoustid/) — Audio fingerprinting for duplicate matching · LGPL / MIT · **in-use** · 2026-10-27 · used by scripts/audio
- [ElevenLabs](https://elevenlabs.io/use-policy) — TTS voice provider (V1); Music/SFX APIs held out of V1 · commercial API · **in-use** · 2026-10-21 · used by aiur voice_converse, gm-voiceover
- [Essentia](https://essentia.upf.edu) — Audio DSP: key, tempo, loudness extraction · AGPL-3.0 (TF models NC) · **in-use** · 2026-10-27 · used by scripts/audio/analyze.py
- [LAION-CLAP (clap-htsat-unfused)](https://huggingface.co/laion/clap-htsat-unfused) — Audio-text embeddings; zero-shot mood/game-fit tagging · Apache-2.0 · **in-use** · 2026-10-27 · used by scripts/audio/build_audio_cards.py
- [PyMusicLooper](https://github.com/arkrow/PyMusicLooper) — Finds seamless loop points in music · MIT · **in-use** · 2026-10-27 · used by scripts/audio
- [Tone.js](https://github.com/Tonejs/Tone.js) — Web audio synthesis and music · MIT · **in-use** · 2026-10-21 · used by gm-music-compose, packages/sdk
- [ZzFX](https://github.com/KilledByAPixel/ZzFX) — Tiny parametric SFX generator · MIT · **in-use** · 2026-10-21 · used by gm-audio, packages/sdk
- [FluidSynth / sfizz](https://www.fluidsynth.org) — Soundfont/SFZ MIDI renderers · LGPL-2.1 / BSD-2 · **available** · 2026-10-26
- [Freesound API](https://freesound.org/docs/api/) — CC sound effects search API · per sound CC0/CC-BY · **available** · 2026-10-24
- [GeneralUser GS](https://schristiancollins.com/generaluser.php) — General MIDI soundfont for rendering MIDI · free commercial · **available** · 2026-10-27
- [jsfxr](https://github.com/chr15m/jsfxr) — Retro SFX generator · Unlicense · **available** · 2026-10-21 · used by gm-audio
- [librosa](https://github.com/librosa/librosa) — Python audio analysis; novelty sections, beats · ISC · **available** · 2026-10-27
- [MSAF](https://github.com/urinieto/msaf) — Music structure/section segmentation · MIT · **available** · 2026-10-27
- [music21 / pretty_midi](https://github.com/cuthbertLab/music21) — Python MIDI composition libraries · BSD-3 / MIT · **available** · 2026-10-26
- [OpenAI TTS/STT/Realtime](https://developers.openai.com/api/docs/guides/speech-to-text) — gpt-4o-mini-tts, gpt-live-transcribe, Realtime voice · commercial API · **available** · 2026-10-21 · used by aiur voice_converse
- [Rubber Band](https://breakfastquay.com/rubberband/) — Offline time-stretch/pitch-shift CLI · GPL-2.0 (commercial avail.) · **available** · 2026-10-26
- [Signalsmith Stretch](https://github.com/Signalsmith-Audio/signalsmith-stretch) — Time-stretch/pitch-shift with WASM build · MIT · **available** · 2026-10-27
- [Tonal](https://github.com/tonaljs/tonal) — Music theory library for code-composed music · MIT · **available** · 2026-10-21
- [VCSL](https://github.com/sgossner/VCSL) — Versilian community sample library · CC0 · **available** · 2026-10-21
- [VSCO-2 CE](https://github.com/sgossner/VSCO-2-CE) — Orchestral sample library for MIDI rendering · CC0 · **available** · 2026-10-27
- [AWS Polly](https://aws.amazon.com/polly/) — TTS with speech marks · commercial API · **reference-only** · 2026-10-21
- [Azure Speech (neural TTS/STT)](https://github.com/microsoft/cognitive-services-speech-sdk-js) — TTS with word boundary events; real-time STT · MIT SDK · **reference-only** · 2026-10-21
- Parakeet — NVIDIA STT model, GPU for speed · CC-BY-4.0 · **reference-only** · 2026-10-21
- [Pipecat](https://github.com/pipecat-ai/pipecat) — Voice agent orchestration framework · BSD-2-Clause · **reference-only** · 2026-10-21
- [Piper](https://github.com/OHF-Voice/piper1-gpl) — Local TTS, no timestamps · GPL-3.0 (per-voice) · **reference-only** · 2026-10-21
- [ui-sound-design-skill](https://github.com/dannyjpwilliams/ui-sound-design-skill) — UI sound synthesis with adjective-to-parameter vocabulary bridge · MIT · **reference-only** · 2026-10-24 · used by gm-audio
- [WhisperX](https://github.com/m-bain/whisperX) — Forced word alignment for any audio · BSD-2 · **reference-only** · 2026-10-21
- [ACE-Step 1.5](https://github.com/ace-step/ACE-Step-1.5) — Self-hosted full-song music generation, under 4 GB VRAM · MIT · **punted** · 2026-10-21
- [basic-pitch](https://github.com/spotify/basic-pitch) — Audio-to-MIDI transcription · Apache-2.0 · **punted** · 2026-10-27
- [Demucs v4](https://github.com/facebookresearch/demucs) — Music stem separation · MIT · **punted** · 2026-10-27
- [faster-whisper](https://github.com/SYSTRAN/faster-whisper) — CPU int8 Whisper STT, batch · MIT · **punted** · 2026-10-21
- [Kokoro-82M / Kokoro-FastAPI](https://github.com/hexgrad/kokoro) — Self-hosted CPU TTS with word timestamps · Apache-2.0 · **punted** · 2026-10-21
- [Moonshine v2](https://github.com/usefulsensors/moonshine) — Streaming CPU STT with JS/WASM build · MIT · **punted** · 2026-10-21
- Stable Audio 2.5 API — Paid generated ambience and foley clips · ? · **punted** · 2026-10-21
- [Stable Audio Open](https://huggingface.co/stabilityai/stable-audio-open-1.0) — Open audio generation model · Stability Community License · **punted** · 2026-10-21
- [VoxCPM](https://github.com/OpenBMB/VoxCPM) — Local TTS and character voices, needs GPU · Apache-2.0 · **punted** · 2026-10-21
- [aeneas](https://github.com/readbeyond/aeneas) — Forced text-audio alignment · AGPL-3.0 · **rejected (AGPL)** · 2026-10-21
- audio.cpp — AI music generator · ? · **rejected (Tone.js and BeepBox cover music)** · 2026-10-21
- [Cartesia Sonic](https://cartesia.ai) — Low-latency TTS with word/phoneme timing · commercial API · **rejected (stores/trains by default)** · 2026-10-21
- CrispASR — Desktop speech-to-text app · ? · **rejected (not a browser component)** · 2026-10-21
- [Deepgram](https://deepgram.com) — STT API · commercial API · **rejected (may use content to improve)** · 2026-10-21
- [Essentia TF genre/mood models](https://essentia.upf.edu/models.html) — Pretrained genre/mood/instrument classifiers · non-commercial · **rejected (NC weights, weak scores)** · 2026-10-27
- [Gemini Live](https://ai.google.dev) — Speech-to-speech API · commercial API · **rejected (barred under 18)** · 2026-10-21
- Handy — Desktop speech-to-text app · ? · **rejected (not a browser component)** · 2026-10-21
- [Howler.js](https://github.com/goldfire/howler.js) — Simple web audio playback · MIT · **rejected (unneeded if Tone owns audio)** · 2026-10-21
- [LAION larger_clap_music](https://huggingface.co/laion/larger_clap_music) — Music CLAP checkpoint · Apache-2.0 · **rejected (near-uniform scores under transformers)** · 2026-10-27
- Lyria — Google paid music generation · ? · **rejected (paid, no free tier)** · 2026-10-24
- MiDashengLM-7B — Audio-language model tested vs CLAP · Apache-2.0 · **rejected (CLAP won 4/4 blind tests)** · 2026-10-27
- MuQ, MERT, Skey, madmom models, Music Flamingo, MusicGen, YuE2 — Music analysis/generation models with non-commercial weights · non-commercial · **rejected (non-commercial weights)** · 2026-10-27
- MusicGen — Meta music generation model · CC-BY-NC 4.0 weights · **rejected (non-commercial weights)** · 2026-10-21
- [OmniVoice](https://github.com/k2-fsa/OmniVoice) — TTS model · Apache-2.0 · **rejected (non-commercial weights)** · 2026-10-21
- OpenWhispr — Desktop speech-to-text app · ? · **rejected (not a browser component)** · 2026-10-21
- [Qwen3-Omni-30B-A3B-Instruct](https://huggingface.co/Qwen/Qwen3-Omni-30B-A3B-Instruct) — Local audio-language model for track captions · Apache-2.0 · **rejected (replaced by MiDashengLM then CLAP)** · 2026-10-27
- [Skill-MCP-Claude audio-playback](https://github.com/Bbeierle12/Skill-MCP-Claude) — Tone.js audio skill using deprecated Transport · MIT · **rejected (deprecated Tone API)** · 2026-10-24
- [smplr](https://github.com/danigb/smplr) — Sampled instruments; fetches unlicensed samples · MIT code (samples mixed/GPL) · **rejected (sample licences unclear)** · 2026-10-21
- Strudel — Live-coding music library · AGPL · **rejected (AGPL)** · 2026-10-21
- Suno — AI song generation service · ? · **rejected (no API, personal-use terms)** · 2026-10-21
- [tonejs-skill](https://github.com/plyght/tonejs-skill) — Tone.js skill using deprecated Transport API · none · **rejected (deprecated API, wrong version)** · 2026-10-24
- [Udio](https://www.udio.com/terms-of-service) — AI song generation service · ? · **rejected (no download, personal non-commercial only)** · 2026-10-21
- [VoxCPM2](https://huggingface.co/openbmb/VoxCPM2) — 2B GPU TTS model · Apache-2.0 · **rejected (needs GPU)** · 2026-10-21
- YuE2 Studio — AI music generator · ? · **rejected (Tone.js and BeepBox cover music)** · 2026-10-21

## UI & design (34)

- [anthropic frontend-design](https://github.com/anthropics/claude-plugins-official) — Anti-AI-default front-end design guidance · Apache-2.0 · **reference-only** · 2026-10-24 · gm-ui-hud's new-look.md
- Claude Design — Anthropic design canvas for UX passes · ? · **in-use** · 2026-12-12
- [CSS animations / Web Animations API](https://developer.mozilla.org/en-US/docs/Web/API/Web_Animations_API) — Browser-native DOM motion and the Blobs control in #3135 · built into browsers, no dependency · **in-use** · 2026-12-15
- [game-icons.net](https://github.com/game-icons/icons) — 4,000+ SVG game icons · CC-BY-3.0 (some CC0) · **in-use** · 2026-10-24 · used by gm packs sync game-icons
- [Norigin Spatial Navigation](https://github.com/NoriginMedia/Norigin-Spatial-Navigation) — Gamepad/D-pad spatial focus navigation · MIT · **in-use** · 2026-10-21
- [Motion](https://github.com/motiondivision/motion) — React and vanilla JS springs, layout and gesture transitions (v15) · MIT core; paid Motion+ is separate · **in-bake-off** · 2026-12-15 · ethanm876 thread, #3135
- [two.js](https://github.com/jonobr1/two.js) — Renderer-agnostic 2D vector drawing (SVG, canvas, WebGL); HUD bursts, code-drawn sprites · MIT · **in-bake-off** · 2026-12-15 · ethanm876 thread; #3135
- [capsule-club-ui](https://github.com/finktheartist/capsule-club-ui) — Cel-shaded gacha/prize-reveal Web Components, 50 stickers, 78 foley sounds · MIT · **available** · 2026-12-07
- Excalidraw — Hand-drawn style whiteboard/drawing component · ? · **available** · 2026-10-21
- [Lucide / Tabler Icons](https://lucide.dev) — UI icon sets for editor and HUD · ISC / MIT · **available** · 2026-10-24
- [Microsoft Fluent Emoji](https://github.com/microsoft/fluentui-emoji) — 3D and flat emoji art · MIT · **available** · 2026-10-24
- [Morphicons](https://github.com/guillermolg00/morphicons) — Spring-physics icon morphs; controller/button icon changes · MIT · **available** · 2026-12-14
- [nipplejs](https://github.com/yoannmoinet/nipplejs) — Virtual touch joystick · MIT · **available** · 2026-10-21
- [OpenUI (thesysdev)](https://github.com/thesysdev/openui) — Agent-generated React UI · MIT · **available** · 2026-10-21
- [perfect-freehand](https://github.com/steveruizok/perfect-freehand) — Freehand stroke drawing library for V2 drawing tool · MIT · **available** · 2026-10-21
- [simple-keyboard](https://github.com/hodgef/simple-keyboard) — On-screen keyboard with custom layouts · MIT · **available** · 2026-10-21
- [Tabler Icons](https://github.com/tabler/tabler-icons) — Plain solid UI icon set · MIT · **available** · 2026-10-21
- [Tweakpane](https://github.com/cocopon/tweakpane) — Live parameter tweak panel · MIT · **available** · 2026-10-21
- [Inspora](https://www.inspora.design/) — Gallery of interface designs to look at for a mood board; no right to reuse its pictures · no reuse licence · **reference-only** · 2026-11-11
- [lil-gui](https://github.com/georgealways/lil-gui) — Live tuning GUI panel · MIT · **reference-only** · 2026-10-21 · used by gm-tunables
- [materia-ui](https://www.materia-ui.com/) — Retro JRPG window UI for React 19 (45 components, menu sounds); generic style only · ? (recheck) · **reference-only** · 2026-12-08
- rexUI (Phaser plugin) — Phaser UI plugin; thin-plugin prior art · ? · **reference-only** · 2026-11-01
- [open-pencil](https://github.com/open-pencil/open-pencil) — Figma-like AI UI design editor, web app, dev-time mockups · MIT · **punted** · 2026-10-21
- [Recraft](https://www.recraft.ai/docs/api-reference/pricing) — Paid raster and SVG vector generation for flat UI/icons · ? · **punted** · 2026-10-21
- [bbc/lrud](https://github.com/bbc/lrud) — Left-right-up-down navigation · Apache-2.0 · **rejected (archived)** · 2026-10-21
- [FigmaToCode](https://github.com/bernaferrari/FigmaToCode) — Figma to code · GPL · **rejected (GPL and no Figma use)** · 2026-12-14
- [gamecontroller.js / joypad.js](https://github.com/alvaromontoro/gamecontroller.js) — Gamepad API wrappers · MIT · **rejected (stale; raw Gamepad API suffices)** · 2026-10-21
- [js-spatial-navigation](https://github.com/luke-chang/js-spatial-navigation) — Spatial navigation library · MPL-2.0 · **rejected (stale, MPL)** · 2026-10-21
- Leva — React developer tweak panel · MIT · **rejected (React-only, pre-1.0)** · 2026-10-21
- [OpenPencil (ZSeven-W)](https://github.com/ZSeven-W/openpencil) — AI-native vector UI design editor with MCP server and CLI · MIT · **rejected (bus factor 2, young format, ad-laden README)** · 2026-10-21
- [react-tv-space-navigation](https://github.com/bamlab/react-tv-space-navigation) — React Native TV focus navigation · MIT · **rejected (React Native TV focus)** · 2026-10-21
- [Superdesign](https://github.com/superdesigndev/superdesign) — AI design agent · ? · **rejected (design goes through Claude Design)** · 2026-12-14
- Web UI kits (uilayouts, SmoothUI, Canvas UI, ThreeUI, scroll-craft, Pattern Craft) — General web UI kits · various · **rejected (app keeps the prototype glass design)** · 2026-12-14
- [WICG spatial-navigation polyfill](https://github.com/WICG/spatial-navigation) — CSS spatnav polyfill · ? · **rejected (archived)** · 2026-10-21

## Fonts & colour (8)

- [Fontsource](https://fontsource.org) — Self-hosted Google Fonts via npm @fontsource · OFL mostly · **in-use** · 2026-10-24 · used by gm packs sync fontsource
- Fredoka — Rounded display font in Goblin Cellar UI · OFL-1.1 · **in-use** · 2026-11-12 · used by game:goblin-cellar
- [Departure Mono](https://departuremono.com/) — Pixel mono font for pixel-game HUDs and menus · SIL OFL 1.1 · **available** · 2026-12-14
- [Spectral.js](https://github.com/rvanwijnen/spectral.js) — Paint-like colour mixing; Blobs goo blends, palette work · MIT · **available** · 2026-12-14
- [Lospec palettes](https://lospec.com/palette-list) — Pixel art colour palette library · no stated licence · **reference-only** · 2026-10-21
- Flexoki, Mona Sans — Palette and typeface · various · **rejected (app already has palette and type)** · 2026-12-14
- [Gruvbox](https://github.com/morhetz/gruvbox) — Retro colour palette formerly used for the app · MIT · **rejected (Kevin prefers brighter prototype palette)** · 2026-11-13
- [Maple Mono](https://github.com/subframe7536/maple-font) — Code font · OFL · **rejected (no game use)** · 2026-12-14

## Motion, animation, video & trailers (77)

- [100STYLE dataset](https://www.ianxmason.com/100style/) — 100 walk-style mocap BVHs · CC BY 4.0 · **in-use** · 2026-11-21 · used by gm-sprite-forge
- [100style-retarget (orangeduck)](https://github.com/orangeduck/100style-retarget) — 100STYLE retargeted to Geno skeleton · ? · **in-use** · 2026-11-21 · used by gm-sprite-forge
- [Bandai Namco Research Motion](https://github.com/BandaiNamcoResearchInc/Bandai-Namco-Research-Motiondataset) — Styled walks and slashes mocap dataset · CC BY-NC 4.0 · **in-use** · 2026-11-21 · used by core #1282, gm-sprite-forge
- [CMU mocap (BVH mirror)](https://github.com/una-dinosauria/cmu-mocap) — CMU motion-capture BVH mirror, 120 fps · free for any use · **in-use** · 2026-11-21 · used by gm-sprite-forge
- [ffmpeg](https://ffmpeg.org) — Clip encoding for review MP4s, trailers and frame dumps · ? · **in-use** · 2026-12-02 · used by gm-3d
- [KayKit Character Animations](https://kaylousberg.itch.io/kaykit-character-animations) — CC0 combat/dodge/bow/cast clips, on disk · CC0 · **in-use** · 2026-11-24 · used by core #1282, gm-3d
- [LaFAN1 (Ubisoft)](https://github.com/ubisoft/ubisoft-laforge-animation-dataset) — Long mocap takes incl. fights; output stays private · CC BY-NC-ND 4.0 · **in-use** · 2026-11-21 · used by gm-sprite-forge
- [Meshy (rigging, animation library, image-to-3D)](https://docs.meshy.ai/en/api/animation-library) — Auto-rig to Mixamo template plus ~600 clips via fal · fal/Meshy terms; free plan output CC-BY · **in-use** · 2026-11-21 · used by core #1282, gm-sprite-forge
- [Mixamo](https://www.mixamo.com) — Auto-rigger and widest free humanoid animation clip set · free, royalty-free; no redistribution or ML training · **in-use** · 2026-10-21 · used by gm-3d
- [Quaternius Universal Animation Library](https://quaternius.com/packs/universalanimationlibrary2.html) — Humanoid locomotion, sword, roll, spell clips · CC0 · **in-use** · 2026-11-24 · used by gm-3d
- [Unreal Engine (Movie Render Queue)](https://www.unrealengine.com) — Headless pack stills and trailers on PC render studio · ? · **in-use** · 2026-12-02 · used by gm-3d
- [HyperFrames](https://github.com/heygen-com/hyperframes) — Deterministic HTML/CSS to video renderer; set `HYPERFRAMES_NO_TELEMETRY=1` · Apache-2.0 · **in-use** · 2026-11-03 · used by gm-trailer
- [anime.js](https://github.com/juliangarnier/anime) — DOM, SVG and JS animation engine: timelines, stagger, SVG draw/morph (v5, 2026-12-01) · MIT · **in-bake-off** · 2026-12-15 · ethanm876 thread; #3135
- [animate (cth9191)](https://github.com/cth9191/animate) — Procedural animation timed to music beats, for trailers · MIT · **available** · 2026-12-14
- [app-store-screenshots](https://github.com/ParthJadhav/app-store-screenshots) — Builds store screenshots end to end; thumbnails and marketing shots · MIT · **available** · 2026-12-14
- [CCapture.js](https://github.com/spite/ccapture.js) — Canvas frame capture to video · MIT · **available** · 2026-10-21
- [Grok / xAI video route](https://x.ai) — Image-to-video route for sprite clips; not on this host · ? · **available** · 2026-12-13
- [Hyper3D Rodin rigging](https://fal.ai/models/fal-ai/hyper3d/rigging/llms.txt) — fal auto-rig that retargets our FBX clips · ? · **available** · 2026-11-23 · used by core #1282
- [Kevin Iglesias animation packs](https://kevdev.itch.io/) — Free M+F melee/archer/spell samplers; paid full sets · ? (free sampler; paid $18-130) · **available** · 2026-11-24
- [Kevin Iglesias free animation samplers](https://kevdev.itch.io/human-melee-animatons-free) — Free melee/archer/spell clips with male and female versions · free sampler · **available** · 2026-12-02 · used by gm-3d
- [Mesh2Motion](https://github.com/mesh2motion/mesh2motion-app) — Open-source browser auto-rig plus clip library · MIT code; CC0 art · **available** · 2026-11-24 · used by gm-3d
- [motion-skills](https://github.com/iart-ai/motion-skills) — 56 agent skills for motion graphics and video (trailers, thumbnails) · MIT · **available** · 2026-12-14 · used by core #793
- [Rokoko free mocap packs](https://www.rokoko.com/resources/rokoko-mocap-13-free-fight-animations) — Free fight/walk/idle mocap on Mixamo skeleton · free, any project incl. commercial · **available** · 2026-11-24 · used by gm-3d
- [gifenc](https://github.com/mattdesl/gifenc) — Browser encoder for palette-limited share GIFs (under 1,000 stars at review) · MIT · **available** · 2026-12-15 · ethanm876 thread
- [Expy Kit](https://github.com/pKrime/Expy-Kit) — Blender retarget add-on, predecessor of Retarget · ? · **reference-only** · 2026-11-19
- Kimodo — Motion generation model (via godogen_assets) · ? · **reference-only** · 2026-10-24
- [OpenGame Game Character Database](https://opengame.io/gcd) — 2,375 rigged humanoid characters (GLB/FBX, Mixamo bones), MCP `https://characters.opengame.io/mcp`, no key; median ~189k triangles, so reduce before real-time use · free inside a finished game; never in the OGM library, templates or any package · **available** · 2026-12-28 · core #4585
- [Mesh Avatar Studio](https://github.com/shinshin86/mesh-avatar-studio) — One drawing to animated WebGL character · MIT · **reference-only** · 2026-10-21
- [MixaBridge](https://godotengine.org/asset-library/asset/5096) — Godot importer for Mixamo clips · ? · **reference-only** · 2026-11-24
- [Rigonix3D](https://rigonix3d.com/) — Claims 300+ free clips with browser preview · ? · **reference-only** · 2026-11-24
- [Rokoko Studio Live Blender add-on](https://github.com/Rokoko/rokoko-studio-live-blender) — Blender retarget add-on, GUI · free · **reference-only** · 2026-11-23
- [SFU Motion Capture](http://mocap.cs.sfu.ca/) — Research BVH mocap · ? · **reference-only** · 2026-11-24
- [lottie-web](https://github.com/airbnb/lottie-web) — Playback for existing Lottie animation JSON from tools such as Bodymovin · MIT player; check each animation's fonts, images and source rights · **reference-only** · 2026-12-15 · ethanm876 thread
- [Manim](https://github.com/ManimCommunity/manim) — Python maths-explainer animation; diagrams for tutorials at most · MIT · **reference-only** · 2026-12-15 · ethanm876 thread
- [Motion Canvas](https://github.com/motion-canvas/motion-canvas) — Code-driven vector video and audio synchronisation; overlaps HyperFrames · MIT · **reference-only** · 2026-12-15 · ethanm876 thread
- [Remotion](https://github.com/remotion-dev/remotion) — React video renderer considered in [video, voice and 3D tool evaluation](https://github.com/its-everdred/open-game-maker/blob/main/docs/research/video-voice-3d-tools-2026-11-03.md) · source-available, [eligibility-based licence](https://www.remotion.dev/docs/license) · **reference-only** · 2026-12-15 · companion renderer to Remotion agent skills
- [Remotion agent skills](https://github.com/remotion-dev/skills) — Remotion best-practice skills · repository declares no licence · **reference-only** · 2026-12-15 · ethanm876 thread
- [Auto-Rig Pro](https://superhivemarket.com/products/auto-rig-pro/versions) — Blender rig and remap add-on, $50 · paid · **punted** · 2026-11-23
- [Cascadeur](https://cascadeur.com/plans) — Physics-assisted keyframe animation · Indie $19/mo; free no FBX export · **punted** · 2026-11-23
- [FreeMoCap](https://github.com/freemocap/freemocap) — Open-source multi-camera video motion capture · ? · **punted** · 2026-11-24 · used by gm-3d
- [Make-It-Animatable](https://github.com/jasongzy/Make-It-Animatable) — Learned Mixamo-layout auto-rig for cartoon bodies · MIT · **punted** · 2026-11-23
- Mixamo LLM Mocap (squall01337) — Agent-run video-to-mocap onto Mixamo character · ? · **punted** · 2026-11-24
- [Retarget add-on (KBS-DEV)](https://extensions.blender.org/add-ons/retarget/) — Blender retarget with Mixamo/Rigify/ARP presets · GPL · **punted** · 2026-11-24
- [Spine](https://esotericsoftware.com/spine-purchase) — 2D skeletal animation with Phaser runtime · paid $69-379 · **punted** · 2026-11-23
- [Tripo (Rig v3.0, image-to-3D)](https://developers.tripo3d.com/en/models/rig) — REST auto-rig to mixamo/unreal/vrm skeletons · free-tier output reportedly non-commercial · **punted** · 2026-11-23
- [Uthana](https://uthana.com/pricing) — Text/video-to-motion API · commercial on paid usage · **punted** · 2026-11-23
- [ACCAD Open Motion](https://accad.osu.edu/research/motion-lab/system-data) — Research mocap incl. martial arts C3D · CC BY 3.0 · **rejected (no usable combat)** · 2026-11-24
- [ActorCore / AccuRIG 2](https://actorcore.reallusion.com/) — Reallusion motion store and free Windows auto-rigger · Reallusion licence · **rejected (Windows GUI only; free set tiny)** · 2026-11-24
- [AMASS](https://amass.is.tue.mpg.de/) — Aggregated SMPL-H mocap archive · non-commercial research · **rejected (SMPL, heavy conversion)** · 2026-11-24
- [Anderson Rohr free mocap](https://andersonrohr.gumroad.com/l/free_mocap1) — 130 free FBX everyday mocap moves · commercial, no attribution · **rejected (no combat)** · 2026-11-24
- Anything World — API auto-rig and animation · ? · **rejected (sales-led pricing)** · 2026-11-23
- [CMU Graphics Lab mocap](https://mocap.cs.cmu.edu/) — Classic research mocap, on disk · free; no reselling data · **rejected (little combat, high cleanup)** · 2026-11-24
- Creature — 2D skeletal animation tool · ? · **rejected (unmaintained)** · 2026-11-23
- [DeepMotion](https://deepmotion.com/animate-3d-api) — Video-to-motion capture · ? · **rejected (needs filmed footage)** · 2026-11-23
- DragonBones — 2D skeletal animation tool · ? · **rejected (unmaintained)** · 2026-11-23
- [HumanML3D](https://github.com/EricGuo5513/HumanML3D) — Text-labelled SMPL motion dataset · AMASS terms · **rejected (SMPL, heavy conversion)** · 2026-11-24
- [HY-Motion 1.0](https://github.com/Tencent-Hunyuan/HY-Motion-1.0) — Text-to-motion on SMPL · ? · **rejected (needs 24 GB GPU, little combat)** · 2026-11-23
- MDM — Text-to-motion on SMPL · ? · **rejected (needs 24 GB GPU, little combat)** · 2026-11-23
- MoMask — Text-to-motion on SMPL · ? · **rejected (needs 24 GB GPU, little combat)** · 2026-11-23
- [Motion-X](https://github.com/IDEA-Research/Motion-X) — SMPL-X motion from video · CC BY-NC-SA 4.0 · **rejected (SMPL, heavy conversion)** · 2026-11-24
- MotionHiFlow — Text-to-motion on SMPL · ? · **rejected (needs 24 GB GPU, little combat)** · 2026-11-23
- Move One — Video-to-motion capture · ? · **rejected (needs filmed footage)** · 2026-11-23
- Plask — Video-to-motion capture · ? · **rejected (needs filmed footage)** · 2026-11-23
- Puppeteer — Research auto-rigging code · ? · **rejected (research code, no standard skeleton)** · 2026-11-23
- [RancidMilk CMU library](https://rancidmilk.itch.io/free-character-animations) — 2,000+ CMU clips on a Quaternius character · free; no reselling · **rejected (no combat)** · 2026-11-24
- [RigAnything](https://arxiv.org/abs/2502.09615) — Research auto-rigging code · ? · **rejected (research code, no standard skeleton)** · 2026-11-23
- RigNet — Research auto-rigging code · ? · **rejected (research code, no standard skeleton)** · 2026-11-23
- [Rokoko Studio Live](https://www.rokoko.com) — Live mocap; needs a Rokoko suit · ? · **rejected (needs mocap suit)** · 2026-11-24
- Rokoko Video — Video-to-motion capture · ? · **rejected (needs filmed footage)** · 2026-11-23
- [SkinTokens](https://arxiv.org/html/2602.04805) — Learned skinning research · ? · **rejected (needs CUDA GPU)** · 2026-11-23
- [Truebones free mocap](https://truebones.gumroad.com/p/free-4-mocap-files-in-fbx-bvh-and-i-clone-format) — 4 free FBX/BVH mocap files · ? · **rejected (too small, terms unclear)** · 2026-11-24
- [UniRig](https://github.com/VAST-AI-Research/UniRig) — Learned auto-rigging · ? · **rejected (needs CUDA GPU)** · 2026-11-23
- [Unreal Game Animation Sample](https://www.unrealengine.com/en-US/blog/game-animation-sample-project-is-now-available) — 500+ clips on UE5 mannequin · Unreal Engine only · **rejected (licence unclear outside Unreal)** · 2026-11-24
- [Xsens free mocap](https://www.xsens.com/entertainment/free-xsens-motion-capture-animation-assets) — Free walk/sport/dance mocap · ? · **rejected (no combat)** · 2026-11-24
- [Ola](https://github.com/franciscop/ola) — Number interpolation · MIT · **rejected (CSS / Web Animations and engine tweens cover it)** · 2026-12-15 · ethanm876 thread
- [Shifty](https://github.com/jeremyckahn/shifty) — Low-level tween engine · MIT · **rejected (overlaps Phaser tweens and Web Animations)** · 2026-12-15 · ethanm876 thread
- [TweenJS (CreateJS)](https://github.com/CreateJS/TweenJS) — CreateJS tweening library · MIT · **rejected (existing engine and browser tweens cover new work)** · 2026-12-15 · ethanm876 thread

## QA & testing (18)

- [jscpd](https://github.com/kucherenko/jscpd) — Copy/paste code duplication detector · MIT · **in-use** · 2026-10-24 · used by tools/skills/eval/m1.ts
- [Playwright](https://github.com/microsoft/playwright) — Browser automation, OGM playtest base · Apache-2.0 · **in-use** · 2026-10-21 · used by gm-verify, gm-performance
- [agent-browser](https://github.com/vercel-labs/agent-browser) — Agent browser automation CLI · Apache-2.0 · **available** · 2026-10-21
- [axe-core](https://github.com/dequelabs/axe-core) — Accessibility audit engine · MPL-2.0 · **available** · 2026-10-21
- [CLIP](https://github.com/openai/CLIP) — Image-text embeddings for diversity metric · MIT · **available** · 2026-10-24
- [DINOv2](https://github.com/facebookresearch/dinov2) — Image embeddings for screenshot diversity metric · Apache-2.0 · **available** · 2026-10-24
- ffmpeg ebur128 — Loudness measurement check for audio · ? · **available** · 2026-10-21
- LPIPS — Perceptual image similarity metric; optional gm look adapter · ? · **available** · 2026-11-29 · used by gm look score
- [pixelmatch](https://github.com/mapbox/pixelmatch) — Pixel-level image diff · ISC · **available** · 2026-10-21
- [Vendi Score](https://github.com/vertaix/Vendi-Score) — Diversity score over similarity matrix · MIT · **available** · 2026-10-24
- [web-vitals](https://github.com/GoogleChrome/web-vitals) — Core Web Vitals measurement · Apache-2.0 · **available** · 2026-10-21
- [Chrome DevTools MCP](https://github.com/ChromeDevTools/chrome-devtools-mcp) — MCP for perf traces, console, network · Apache-2.0 · **reference-only** · 2026-10-21
- [Dolos](https://github.com/dodona-edu/dolos) — Source code plagiarism detection · MIT · **reference-only** · 2026-10-24
- [mdn/browser-compat-data](https://github.com/mdn/browser-compat-data) — Browser API support data · CC0 · **reference-only** · 2026-10-21
- [Playwright MCP](https://github.com/microsoft/playwright-mcp) — MCP browser control via accessibility tree · Apache-2.0 · **reference-only** · 2026-10-21
- jev-ultrafast — Browser agent · ? · **rejected (new and hyped; Playwright stays)** · 2026-10-21
- Moli (lexmount/moli) — Browser agent · ? · **rejected (new and hyped; Playwright stays)** · 2026-10-21
- [openai/skills playwright-interactive](https://github.com/openai/skills) — Interactive Playwright skill requiring sandbox disabled · Apache-2.0 · **rejected (requires sandbox disabled)** · 2026-10-24 · used by gm-verify, gm-sprites-2d, gm-dialogue-narration

## Maps & levels (12)

- [Qwen3-VL-2B-Instruct](https://huggingface.co/Qwen/Qwen3-VL-2B-Instruct) — Structured VTT map tags, local inference · Apache-2.0 · **preferred** · 2026-12-20 · #3493 arm C, approved; feedback: "much more details descriptions but viaduct exchange seems to have failed, didnt include any for many labels. best if we can figure out what happened and fix" (2026-12-20); 6 images, 4,550.7 s, 6,492 input / 2,379 output tokens, 4,523 MiB peak RSS, $0. Completion validation and retries in #3516.
- [CLIP ViT-L/14](https://huggingface.co/openai/clip-vit-large-patch14) — Quick local VTT tag fallback · MIT · **preferred** · 2026-12-20 · #3493 arm A, approved (no note); 6 images, 125.0 s, 2,076 MiB peak RSS, $0.
- [Florence-2-large](https://huggingface.co/florence-community/Florence-2-large) — Local map caption, OCR and detection · MIT · **deprioritized** · 2026-12-20 · #3493 arm B, needs changes; feedback: "mostly empty, bad." (2026-12-20); 6 images, 1,166.9 s, 20,994 input / 1,041 output tokens, 4,850 MiB peak RSS, $0.
- [ProFantasy Campaign Cartographer 3+](https://www.profantasy.com) — Owned map tool; 2,117 CC3+ layouts searchable via gm maps · ? · **in-use** · 2026-11-24 · used by gm-map-inspiration
- [simplex-noise](https://github.com/jwagner/simplex-noise.js) — Noise for terrain · MIT · **available** · 2026-10-24
- [Tiled](https://www.mapeditor.org) — Map editor; Tiled JSON chosen as adapter map format · GPL editor / BSD-2 libtiled · **available** · 2026-10-24
- [Wave Function Collapse (mxgmn) + JS port](https://github.com/mxgmn/WaveFunctionCollapse) — Tile procgen by constraint propagation · MIT · **available** · 2026-10-24
- [Konva](https://github.com/konvajs/konva) — Canvas scene graph with drag, transform and export for editor-mode 2D layouts · MIT · **available** · 2026-12-15 · ethanm876 thread
- [ProceduralTerrains](https://github.com/ZyFou/ProceduralTerrains) — three.js mountains and terrain generator; under 1,000 stars, so name the exception · MIT · **available** · 2026-12-31
- Bevy tile/asset crates (bevy_ecs_tilemap, bevy_ecs_ldtk, bevy_asset_loader) — Format/source adapter crates; closest analogue to pack adapters · ? · **reference-only** · 2026-11-01
- [LDtk](https://github.com/deepnight/ldtk) — Level editor with editor-neutral map JSON · MIT · **reference-only** · 2026-10-24
- RPG Maker — Fixed tileset/sheet format conventions prior art · ? · **reference-only** · 2026-11-01

## Agent skills & agent tooling (54)

- [agent-sprite-forge (Sprite Forge)](https://github.com/0x0funky/agent-sprite-forge) — 2D sprite and code-art skills with scripts (two of its five are in the pack) · MIT · **in-use** · 2026-11-08 · used by gm-sprite-forge
- [anthropics/skills](https://github.com/anthropics/skills) — Anthropic skills incl. frontend-design · Apache-2.0 · **in-use** · 2026-10-21 · used by skill evals (internal), gm-verify, gm-vfx, gm-props-procedural, gm-ui-hud
- [AnyKit](https://github.com/apekshik/anykit) — Prop-kit method: Tripo/Meshy image-to-3D, pick per item, normalise · MIT · **in-use** · 2026-11-21 · used by gm-sprite-forge
- [AnyMachine](https://github.com/apekshik/anymachine) — Reference-based Blender prop and machine build method · MIT · **in-use** · 2026-11-18 · used by gm-sprite-forge
- [awesome-gamedev-agent-skills](https://github.com/gamedev-skills/awesome-gamedev-agent-skills) — Engine, discipline, genre and workflow game-dev skills; Phaser 4.2/r186 · Apache-2.0 · **in-use** · 2026-10-21 · used by gm-assets, gm-vfx, gm-audio, gm-game-feel, gm-level-design, gm-performance, gm-progression, gm-ui-hud, gm-input, gm-phaser, gm-three
- [CloudAI-X threejs-skills](https://github.com/CloudAI-X/threejs-skills) — 13 three.js r186 API reference skills (WebGPU/TSL aware) · MIT · **in-use** · 2026-10-21 · used by gm-core, gm-vfx, gm-kitbash-3d, gm-three
- Compound Engineering skills (ce-brainstorm, ce-plan) — Brainstorm and plan agent skills · ? · **in-use** · 2026-11-19
- [compound-engineering design-iterator](https://github.com/EveryInc/compound-engineering-plugin) — Design-iterator agent made a skill (capture and compare loop) · MIT · **reference-only** · 2026-12-05 · its rounds are in gm-core's design-port.md
- develop-web-game skill — Web game dev/test skill that gm-verify builds on · ? · **in-use** · 2026-10-21 · used by gm-verify
- [GameDev Craft](https://github.com/ndragun92/gamedev-craft) — 19 test-first game-dev skills from two shipped browser games: controls, coop, frame pacing, loading, feedback, onboarding, playtesting, audit, shipping · MIT · **in-use** · 2026-12-18 · its checks are rewritten into gm-audio, gm-combat, gm-game-feel, gm-input, gm-level-design, gm-multiplayer-ready, gm-new-game, gm-performance, gm-playtest, gm-progression, gm-qa, gm-sprite, gm-ui-hud, gm-verify
- [its-everdred/skills](https://github.com/its-everdred/skills) — Kevin's general planning skills, kept as pages · MIT · **in-use** · 2026-12-08 · used by gm-research, gm-build-order
- [pbakaus/impeccable](https://github.com/pbakaus/impeccable) — Design-workflow skill: critique, audit, adapt · Apache-2.0 · **in-use** · 2026-10-21 · used by gm-ui-hud, gm-glass
- [Phaser official skills](https://github.com/phaserjs/phaser/tree/master/skills) — 28 Phaser 4 API reference skills, edited with engine commits · MIT · **in-use** · 2026-10-21 · used by gm-core, gm-sprites-2d, gm-vfx, gm-input, gm-phaser
- pixabay-music skill (host `~/.claude/skills/pixabay-music`) — Machine-level skill to find Pixabay music for games · ? · **in-use** · 2026-12-08
- [pixelcore](https://github.com/xikhar/pixelcore) — Pixel-art agent skill; laws, palette, motion and check bands adapted · MIT · **in-use** · 2026-12-04 · used by gm-pixel-art
- [sprite-stacking](https://github.com/danielwh2/sprite-stacking) — Four ortho pixel views carved into spinnable fake-3D slice strip · MIT · **in-use** · 2026-11-21
- [video-to-game](https://github.com/lovisdotio/video-to-game) — Gameplay clip study and side-by-side compare scripts; fal asset guide · MIT · **in-use** · 2026-11-08 · used by gm-sprite-forge
- [Wet Pixels](https://github.com/DeadInternetStudios/wet-pixels) — Godot stage that gives flat pixel sprites lamps, shadows, reflections, rain and snow · MIT · **in-use** · 2027-01-01 · used by gm-pixel-art
- [@modelcontextprotocol/sdk](https://github.com/modelcontextprotocol/typescript-sdk) — MCP SDK; optional transport exposing game manifest as tools · MIT · **available** · 2026-10-21
- [openai/plugins game-studio](https://github.com/openai/plugins) — 9 web game skills: HUD budgets, playtest checklist, asset pipeline · MIT (declared in plugin.json; no LICENSE file) · **available** · 2026-10-24 · used by gm-verify, gm-ui-hud, gm-input, gm-pack-import
- [android-emulator-skill](https://github.com/fluxxion82/android-emulator-skill) — adb scripts to boot, map, tap and log an Android emulator; its keyboard script skips the on-screen keyboard · MIT · **reference-only** · 2026-12-23 · read for gm-qa (v0.10.0, 036a8f9)
- [blender-game-skills](https://github.com/majidmanzarpour/blender-game-skills) — Blender game-asset skills: gated phases, round-trip checks · ? · **reference-only** · 2026-12-02 · used by gm-3d
- [blender-skill (6xvl)](https://github.com/6xvl/blender-skill) — Blender agent skill: FBX and weight-painting traps · ? · **reference-only** · 2026-12-02 · used by gm-3d
- [claude-dev-suite vfx-2d skill](https://skills.lc/claude-dev-suite/claude-dev-suite/claude-dev-suite-claude-dev-suite-skills-gamedev-2d-art-vfx-2d-skill-md) — Community 2D VFX skill; frame counts used as cross-check · ? · **reference-only** · 2026-12-02 · used by gm-vfx
- [ComposioHQ awesome-claude-skills](https://github.com/ComposioHQ/awesome-claude-skills) — Claude skills directory; no game entries · ? · **reference-only** · 2026-10-24
- [game-autoresearch skill](https://github.com/gameautoresearch/gameautoresearch.github.io/tree/main/.agents/skills/game-autoresearch) — Game to RL env: Rust sim, replay viewer, PPO, research loop · MIT · **reference-only** · 2026-12-03 · used by .claude/skills/gm (ratchet rule)
- [game-creator](https://github.com/PlayableIntelligence/game-creator) — 29 game skills; multiplayer rules, Web Audio patterns · MIT (frontmatter only) · **reference-only** · 2026-10-24 · used by gm-multiplayer-ready, gm-audio
- [godogen](https://github.com/htdt/godogen) — Thin game runtime docs; three.js capture traps, visual-qa taxonomy · MIT · **reference-only** · 2026-10-24 · used by gm-verify, gm-assets, gm-music-compose, gm-sprites-2d
- [phaserjs editor-starter-template](https://github.com/phaserjs/editor-starter-template-cursor-javascript) — Phaser starter with Cursor agent rules · ? · **reference-only** · 2026-10-24
- [pixijs-skills](https://github.com/pixijs/pixijs-skills) — 26 PixiJS v8 skills; router + references packaging template · MIT · **reference-only** · 2026-10-24 · used by gm-core
- [story-skills / drama-skills](https://github.com/danjdewhurst/story-skills) — Story continuity and drama writing skills · MIT · **reference-only** · 2026-10-21
- [travisvn awesome-claude-skills](https://github.com/travisvn/awesome-claude-skills) — Claude skills directory; no game entries · ? · **reference-only** · 2026-10-24
- [ui-ux-pro-max-skill](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill) — UI/UX skill with style database · MIT · **reference-only** · 2026-10-21
- [vercel-labs/skills (skills.sh)](https://github.com/vercel-labs/skills) — npx skills installer and discovery directory · ? · **reference-only** · 2026-10-24
- [VoltAgent awesome-agent-skills](https://github.com/VoltAgent/awesome-agent-skills) — Agent skills directory · ? · **reference-only** · 2026-10-24
- [Caveman](https://github.com/JuliusBrussee/caveman) — Shorter agent output to cut token cost · Apache-2.0 · **punted** · 2026-10-21
- [OpenSpec](https://github.com/Fission-AI/OpenSpec) — Idea-to-spec workflow for coding agents · MIT · **punted** · 2026-10-21
- [addyosmani/agent-skills](https://github.com/addyosmani/agent-skills) — Agent workflow skill pack · ? · **rejected (overlaps aiur and CE skills)** · 2026-10-21
- [ag-kit game-development skills](https://github.com/vudovn/ag-kit) — Generic game-dev decision tables (mirrored in sickn33, davila7) · MIT · **rejected (shallow, no code)** · 2026-10-24
- [agentic-awesome-skills](https://github.com/sickn33/agentic-awesome-skills) — Skill collection mirroring ag-kit game-development · MIT · **rejected (shallow, no code)** · 2026-10-24
- anti-slop / Taste Skill — Agent skills pushing a premium UI look · ? · **rejected (premium look misfits playful UI)** · 2026-10-21
- [awesome-copilot game-engine](https://github.com/github/awesome-copilot) — Game engine skill with input references; outdated Phaser 2 code · MIT · **rejected (Phaser 2 era code)** · 2026-10-24
- [babysitter game-development skills](https://github.com/a5c-ai/babysitter) — 138 game-dev skills that are empty stubs · MIT · **rejected (empty stubs)** · 2026-10-24
- [Claude-Code-Game-Studios](https://github.com/Donchitos/Claude-Code-Game-Studios) — 49-agent Claude Code game studio framework · MIT · **rejected (mine patterns only, not adopt)** · 2026-10-21 · used by gm-verify, gm-ui-hud
- [claude-code-templates](https://github.com/davila7/claude-code-templates) — Template collection mirroring ag-kit game-development · MIT · **rejected (shallow, no code)** · 2026-10-24
- [freshtechbro/claudedesignskills](https://github.com/freshtechbro/claudedesignskills) — Marketing/web-motion skills (GSAP, Spline) · MIT · **rejected (stale, no game content)** · 2026-10-21
- gstack — Agent workflow skill pack · ? · **rejected (overlaps aiur and CE skills)** · 2026-10-21
- [majid probe_asset_credentials + generator scripts](https://github.com/majidmanzarpour/threejs-game-skills) — Key probe and Tripo/Gemini/ElevenLabs generator scripts · MIT · **rejected (sources shell profiles; paid APIs)** · 2026-10-24 · used by gm-verify, gm-vfx, gm-repair, gm-tunables
- [mattpocock/skills](https://github.com/mattpocock/skills) — Agent workflow skill pack · ? · **rejected (overlaps aiur and CE skills)** · 2026-10-21
- [phaser-game-agent](https://github.com/phaserjs/phaser-game-agent) — Installer wiring CLI to paid Phaser cloud MCP · MIT · **rejected (paid hosted MCP, not skills)** · 2026-10-24
- [plugin87/ux-ui-agent-skills](https://github.com/plugin87/ux-ui-agent-skills) — a11y-audit and ux-writing skills · MIT · **rejected (thin, missing kit files)** · 2026-10-21
- The Agency — Agent workflow pack · ? · **rejected (overlaps aiur and CE skills)** · 2026-10-21
- token-optimizer — Agent token reduction tool · custom · **rejected (custom non-permissive licence)** · 2026-10-21
- [vercel-labs/agent-skills web-design-guidelines](https://github.com/vercel-labs/agent-skills) — Web design guidelines skill (unpinned remote fetch) · ? · **rejected (fetches mutable remote rules)** · 2026-10-21

## Other (engines, infra, libraries) (100)

- [Better Auth](https://github.com/better-auth/better-auth) — Auth library chosen for the app · MIT · **in-use** · 2026-10-21 · used by apps/web
- [Butano](https://github.com/GValiente/butano) — GBA C++ engine House of Loki is built with · zlib · **in-use** · 2026-12-01 · used by game:house-of-loki
- [Colyseus](https://github.com/colyseus/colyseus) — Multiplayer room server with prediction/rollback · MIT · **in-use** · 2026-10-21 · used by gm-multiplayer-ready
- [esbuild](https://esbuild.github.io) — JS bundler used to bundle title town · MIT · **in-use** · 2026-10-31
- [Game Dev Cheat Sheet](https://gamedev-cheatsheet.com/) — 39 animated game-dev concepts with a prompt line each: feel, camera, time, collisions, 3D, textures. Link it; its text, code and animations have no open licence · proprietary · **reference-only** · 2026-12-29 · used by gm-game-feel
- [500 game mechanics to mix and match](https://davidnorman.dev/game-mixer/) — 500 cards by David Norman: a mechanic, its example game, rule and design question. Names and examples are in [mechanics.json](mechanics.json); link the card's own texts, they have no open licence · proprietary · **reference-only** · 2026-12-29 · used by `gm skills search --kind mechanic`
- [Game Mechanic Compendium](https://compendium.tallmove.com/) — Mechanics with rules and example games by James West Jr., behind 375 rows of [mechanics.json](mechanics.json) · CC BY 4.0 (credit it) · **in-use** · 2026-12-29 · used by `gm skills search --kind mechanic`
- [mGBA](https://mgba.io) — GBA emulator hosting House of Loki in browser · MPL-2.0 · **in-use** · 2026-12-01 · used by game:house-of-loki
- [OpenRouter](https://openrouter.ai) — Model API backend for some aiur workers (bwrap sandbox) · ? · **in-use** · 2026-11-06
- [Zod](https://github.com/colinhacks/zod) — Schema validation; manifest, bridge messages, JSON Schema · MIT · **in-use** · 2026-10-21
- @standard-schema/spec — Common interface keeping validators swappable · MIT · **available** · 2026-10-21
- [idb](https://github.com/jakearchibald/idb) — Promise wrapper over IndexedDB; save outbox · ISC · **available** · 2026-10-21
- [Immer](https://github.com/immerjs/immer) — Patch and inverse-patch undo for editor design doc · MIT · **available** · 2026-10-21
- [ink / inkjs](https://github.com/inkle/ink) — Narrative scripting language and JS runtime · MIT · **available** · 2026-10-21 · used by gm-dialogue-narration
- LiteLLM — LLM call router across providers · ? · **available** · 2026-10-21
- [mGBA WASM (@thenick775/mgba-wasm)](https://www.npmjs.com/package/@thenick775/mgba-wasm) — GBA emulator in WebAssembly for browser play · MPL-2.0 · **available** · 2026-12-01 · used by House of Loki
- [Openverse API](https://openverse.org) — CC image/audio search API · per item · **available** · 2026-10-24
- [PathFinding.js / easystarjs](https://github.com/qiao/PathFinding.js) — 2D grid pathfinding · MIT · **available** · 2026-10-24
- [rot.js](https://github.com/ondras/rot.js) — Roguelike toolkit: FOV, dungeons, pathing, RNG · BSD-3 · **available** · 2026-10-24
- [Vite](https://github.com/vitejs/vite) — Build tool and HMR · MIT · **available** · 2026-10-21
- [vite-plugin-pwa](https://github.com/vite-pwa/vite-plugin-pwa) — PWA/service worker plugin for Vite · MIT · **available** · 2026-10-21
- [Athena Crisis](https://github.com/nkzw-tech/athena-crisis) — TS turn-based engine: actions as data, replays · MIT (art unlicensed) · **reference-only** · 2026-10-24
- [Beads](https://github.com/steveyegge/beads) — Git-backed issue store (JSONL/Dolt) for agents · ? · **reference-only** · 2026-11-28
- [CDEvents](https://github.com/cdevents/spec) — CI/CD event naming spec on CloudEvents · Apache-2.0 · **reference-only** · 2026-11-29
- [Cloudflare Sandbox SDK](https://github.com/cloudflare/sandbox-sdk) — Container sandboxes on Cloudflare · Apache-2.0 · **reference-only** · 2026-10-21
- Construct 3 — Behaviours with properties panels as prior art · ? · **reference-only** · 2026-10-21
- Core (Manticore) — Closed game platform; custom properties prior art · ? · **reference-only** · 2026-10-21
- [DBOS Transact](https://docs.dbos.dev) — Durable workflows library on Postgres · MIT · **reference-only** · 2026-11-28
- [devkitARM](https://devkitpro.org) — GBA cross-compiler toolchain · ? · **reference-only** · 2026-12-01
- [Dexie](https://github.com/dexie/Dexie.js) — IndexedDB wrapper (heavier) · Apache-2.0 · **reference-only** · 2026-10-21
- [E2B](https://github.com/e2b-dev/E2B) — Firecracker sandbox VMs for build agents · Apache-2.0 · **reference-only** · 2026-10-21
- [ellisonleao/magictools](https://github.com/ellisonleao/magictools) — Curated list of game development tools · ? · **reference-only** · 2026-10-24
- [Firecracker](https://github.com/firecracker-microvm/firecracker) — MicroVM isolation · Apache-2.0 · **reference-only** · 2026-10-21
- [Gas Town](https://github.com/gastownhall/gastown) — Go agent orchestrator with Beads store · ? · **reference-only** · 2026-11-29
- [geckos.io](https://github.com/geckosio/geckos.io) — WebRTC unreliable transport for games · BSD-3 · **reference-only** · 2026-10-21
- [GGPO](https://github.com/pond3r/ggpo) — Rollback netcode reference · MIT · **reference-only** · 2026-10-21
- Godot — Engine; export hints and addons folder as prior art · ? · **reference-only** · 2026-10-21
- [Google Four Keys](https://github.com/dora-team/fourkeys) — DORA metrics pipeline (archived) · Apache-2.0 · **reference-only** · 2026-11-29
- [gVisor](https://github.com/google/gvisor) — User-space kernel sandbox · Apache-2.0 · **reference-only** · 2026-10-21
- [Healthchecks.io](https://healthchecks.io) — Dead-man switch cron monitoring · BSD-3 · **reference-only** · 2026-11-28
- [llama.cpp](https://github.com/ggml-org/llama.cpp) — Local GGUF model runtime incl. audio projectors · MIT · **reference-only** · 2026-10-27
- LOVE2D libraries (STI, anim8, bump) — Single-file map, sprite-grid and collision libs; prior art · ? · **reference-only** · 2026-11-01
- [Mergify merge queue](https://docs.mergify.com/merge-queue/batches) — Batched merge queue with bisection · commercial · **reference-only** · 2026-11-29
- mutative — Faster Immer-compatible immutable updates · MIT · **reference-only** · 2026-10-21
- [Nakama](https://github.com/heroiclabs/nakama) — Game backend server (Go) · Apache-2.0 · **reference-only** · 2026-10-21
- [Oban](https://github.com/oban-bg/oban) — Elixir durable job library · Apache-2.0 · **reference-only** · 2026-11-28
- [OpenAI Symphony](https://github.com/openai/symphony) — Issue-to-PR agent orchestration spec + Elixir impl · ? · **reference-only** · 2026-11-29
- [OpenHands stuck detector](https://github.com/OpenHands/software-agent-sdk) — Agent loop/stuck detection patterns · MIT · **reference-only** · 2026-11-29
- PartyKit — Durable Objects multiplayer backend used by game-creator · ? · **reference-only** · 2026-10-24
- [PartyServer / PartyKit](https://github.com/cloudflare/partykit) — Cloudflare realtime room servers · ISC · **reference-only** · 2026-10-21
- [pg-boss / graphile-worker](https://github.com/timgit/pg-boss) — Postgres job queues · MIT · **reference-only** · 2026-10-21
- [Phaser examples](https://github.com/phaserjs/examples) — 2,541 indexed Phaser 4 examples · MIT · **reference-only** · 2026-10-24
- PICO-8 — Fantasy console; self-contained carts prior art · ? · **reference-only** · 2026-11-01
- [Railway Sandboxes](https://railway.com) — Ephemeral isolated VMs on Railway · MIT SDK · **reference-only** · 2026-10-21
- Roblox Studio — Attributes, tags and ChangeHistory undo transactions as prior art · ? · **reference-only** · 2026-10-21
- Scratch — Per-sprite variables and selection UX prior art · ? · **reference-only** · 2026-10-21
- Super Mario Maker / Game Builder Garage / Dreams — Console game makers; place-select-tweak UX prior art · ? · **reference-only** · 2026-10-21
- [symphony-ts (community ports)](https://github.com/OasAIStudio/symphony-ts) — TypeScript ports of Symphony · ? · **reference-only** · 2026-11-29
- [Vibe Kanban](https://github.com/BloopAI/vibe-kanban) — Rust kanban for coding agents · ? · **reference-only** · 2026-11-29
- [Workbox](https://developer.chrome.com/docs/workbox) — Service worker caching library · MIT · **reference-only** · 2026-11-02
- [Trystero](https://github.com/dmotz/trystero) — Serverless peer-to-peer rooms; shows players each other's IP address, and our rooms service covers the need · MIT · **reference-only** · 2026-12-31
- Automerge — CRDT for collaborative editing · ? · **punted** · 2026-10-21
- [CheerpJ](https://cheerpj.com) — Java-in-browser runtime (deprecated Mindustry web path) · ? · **punted** · 2026-11-26
- [Emscripten](https://emscripten.org) — C/C++ to WASM toolchain for browser game ports · MIT · **punted** · 2026-11-26
- Gas City / Beads — Agent orchestration candidate; hybrid spike with aiur · ? · **punted** · 2026-12-03
- [Luanti (Minetest engine)](https://www.luanti.org) — Voxel game engine; Mineclonia/VoxeLibre adapter candidate · LGPL-2.1 · **punted** · 2026-11-26
- [TeaVM](https://teavm.org) — Java bytecode to JS/WASM compiler (Mindustry web path) · Apache-2.0 · **punted** · 2026-11-26
- Yjs — CRDT for collaborative editing · ? · **punted** · 2026-10-21
- agentmemory — Agent memory tool · ? · **rejected (not a current need)** · 2026-10-21
- Authelia — Self-hosted auth server · ? · **rejected (Better Auth already chosen)** · 2026-10-21
- bitECS — Entity-component-system library · MPL-2.0 · **rejected (ECS alternative not chosen)** · 2026-10-21
- [changesets / semantic-release](https://github.com/changesets/changesets) — Release/versioning tools · MIT · **rejected (npm-centric; copy idea only)** · 2026-10-21
- Cognee — Agent memory tool · ? · **rejected (not a current need)** · 2026-10-21
- [Comlink](https://github.com/GoogleChromeLabs/comlink) — RPC over postMessage · Apache-2.0 · **rejected (proxies arbitrary calls, wrong for validated allowlist)** · 2026-10-21
- [Daytona](https://github.com/daytonaio/daytona) — Dev sandbox platform · AGPL (archived) · **rejected (archived, went private)** · 2026-10-21
- [fal.ai](https://fal.ai/terms) — Hosted generative model API · ? · **rejected (end users must be 18+)** · 2026-10-21
- FreeLLMAPI — Agent/AI tool from r/BestGitHubRepos scan · ? · **rejected (wrong fit)** · 2026-10-21
- gods-eye-view — Agent/AI tool from r/BestGitHubRepos scan · ? · **rejected (wrong fit)** · 2026-10-21
- Hindsight — Agent memory tool · ? · **rejected (not a current need)** · 2026-10-21
- Keycloak — Self-hosted auth server · ? · **rejected (Better Auth already chosen)** · 2026-10-21
- koota — Entity-component-system library · ISC · **rejected (ECS alternative not chosen)** · 2026-10-21
- MCP for Unity — Agent/AI tool from r/BestGitHubRepos scan · ? · **rejected (wrong fit)** · 2026-10-21
- miniplex — Entity-component-system library · MIT · **rejected (ECS alternative not chosen)** · 2026-10-21
- [Modal](https://modal.com) — Cloud GPU training platform · Apache-2.0 · **rejected (needs spend)** · 2026-10-21
- [OmniRoute](https://github.com/diegosouzapw/OmniRoute) — Routes LLM calls to cheap models · MIT · **rejected (stars look inflated; LiteLLM safer)** · 2026-10-21
- Penpal — iframe postMessage RPC · MIT · **rejected (below 1k-star rule)** · 2026-10-21
- [Plausible](https://github.com/plausible/analytics) — Web analytics · AGPL-3.0 · **rejected (AGPL)** · 2026-10-21
- Pocket ID — Self-hosted auth server · ? · **rejected (Better Auth already chosen)** · 2026-10-21
- [PostHog](https://github.com/PostHog/posthog) — Product analytics (self-host heavy) · MIT (ee proprietary) · **rejected (too heavy to self-host)** · 2026-10-21
- Project AIRI — Agent/AI tool from r/BestGitHubRepos scan · ? · **rejected (wrong fit)** · 2026-10-21
- REA (morluto/rea) — Binary reverse-engineering agent · ? · **rejected (too deep, star count not credible)** · 2026-10-21
- reflect-metadata — Decorator metadata for live-object inspector · ? · **rejected (live-object inspector alternative not chosen)** · 2026-10-21
- Replicate — Hosted generative model API · ? · **rejected (terms say not suitable for children)** · 2026-10-21
- [Restate / Inngest](https://restate.dev) — Durable execution engines · BSL 1.1 / SSPL · **rejected (licences)** · 2026-11-28
- [seedrandom](https://github.com/davidbau/seedrandom) — Seeded PRNG · MIT (unverified) · **rejected (stale; inline mulberry32)** · 2026-10-21
- [Temporal](https://temporal.io) — Durable workflow engine (server + DB) · MIT · **rejected (too heavy for one host)** · 2026-11-28
- [Umami](https://github.com/umami-software/umami) — Page-view analytics · MIT · **rejected (page views, not gameplay)** · 2026-10-21
- UniMate — Agent/AI tool from r/BestGitHubRepos scan · ? · **rejected (wrong fit)** · 2026-10-21
- Valibot — Smaller schema validator alternative to Zod · MIT · **rejected (not needed, Zod covers it)** · 2026-10-21
- [Yarn Spinner / yarn-bound](https://github.com/YarnSpinnerTool/YarnSpinner) — Dialogue system (C#); yarn-bound JS port · MIT / ISC · **rejected (no maintained JS runtime)** · 2026-10-21 · used by gm-dialogue-narration

## Merged from

Consolidated 2026-12-14 (core #2979) from: the tools watchlist (`docs/research/tools-watchlist.md`, research branch);
research reports on the research branch (`2026-10-21-bestgithubrepos-scan`, `2026-11-19-sprite-pipeline`,
`2026-11-23-hero-animation-tools`, `2026-11-24-free-animation-libraries`, `2026-11-24-tool-trials`,
`2026-11-24-armor-alternatives`, `2026-11-26-armor-voice-external-games`, `2026-11-29-ops-root-causes`, v0.3 A2–A9,
v0.4 B2, B5, B7, B11, B14, B15, v0.5 C2, C4, `engine-layering-2026-11-01`, the music-library preprocessing plan);
`skills/vendor/README.md`, `skills/gm-sprite-forge/references/{gpu-bakeoff,rig-motion}.md`,
`skills/gm-3d/references/rigging-animation.md`, `skills/gm-pixel-art/references/sources.md`, `third_party/`;
Open-Games `games/*/CREDITS.md`; and the Executor's notes. Those reports keep the full evaluations; this list keeps the
verdicts.
