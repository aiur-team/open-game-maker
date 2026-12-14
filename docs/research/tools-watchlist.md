# Tools watchlist

Kevin (2026-11-26): "let's keep a list of interesting tools that may be a useful element for OGM game design, not planning to use it just yet."

These are interesting tools only. Nothing here is approved for use, purchase or integration. Recheck the licence and activity before adopting anything.

| Added | Tool | What it does | Possible OGM use | Licence / status |
|---|---|---|---|---|
| 2026-11-26 | [building-configurator-threejs](https://github.com/achrefelouafi/building-configurator-threejs) | Turns simple block geometry into a detailed building in real time (Three.js). | Game **editor mode**: let players rough out a building's shape and get a detailed building back. | MIT · 38★ · active (pushed 2026-11-23) |
| 2026-11-26 | [Pixel Composer](https://github.com/Ttanasart-pt/Pixel-Composer) · [gallery](https://pixel-composer.com/gallery.html) | Node-based pixel-art VFX and animation tool, with 153 gallery effects. | Technique reference for pixel combat VFX (the bake-off in Open-Games #1044). Kevin won't buy the $15 app. | MIT source · paid binaries |
| 2026-12-07 | [capsule-club-ui](https://github.com/finktheartist/capsule-club-ui) · [demo](https://finktheartist.github.io/capsule-club-ui/) | Six 3D cel-shaded gacha widgets (Three.js WebGL2 ink outlines) as zero-build `<capsule-*>` Web Components, with 50 holographic die-cut stickers and 78 foley sounds. | Kevin 2026-12-07: a resource for **any kind of prize**: reward reveals, capsule and loot pulls, sticker and collectible unlocks. | MIT, including the stickers and sounds · 14★ · pushed 2026-12-07 |
| 2026-12-08 | [materia-ui](https://www.materia-ui.com/) | Retro JRPG (1997 PlayStation-era) window UI for React 19: 45 shadcn-style components, 6 window themes with per-corner gradient colours, bundled Web Audio menu sounds. | Reference or kit for **retro RPG menus** (dialogue boxes, battle and inventory windows) in a game that wants that look. Its sound-on-every-menu-action pattern is useful for any game menu. | Licence and repo not shown on the site; recheck before use. It themes itself after Final Fantasy VII, so take only the generic window style, never that game's look or names. |

## Pixel Plays (added 2026-11-26) — PUNTED (Kevin 2026-11-26: "punt the 3 tools we don't need")
- **Links:** https://github.com/amirmushichge/pixel-plays (MIT code; music not MIT), play at https://pixel-plays-ruby.vercel.app/
- **What it is:** five tiny isometric pixel-diorama browser games, written in plain JS with a software rasteriser, depth buffer, 4-shade Bayer dither, hue-shifted ramps (violet shadows, warm lights), depth-buffer edge lines, long hard shadows, and grass that sways in whole pixels at 8 fps.
- **For OGM:**
  - its documented visual rules are a ready-made recipe for the pixel-finish pass (crisp bands, material edges, characters without dither);
  - MIT, so the shading and edge code can be studied or vendored;
  - a model for the marketing site's "small animated element per section".
- **Not:** a replacement for SmallScaleInt sprites (no assets) or for game logic.

## SkyboxMaker (added 2026-11-26) — PUNTED (Kevin 2026-11-26: "punt the 3 tools we don't need")
- **Links:** https://skyboxmaker.com (pricing: /pro, terms: /terms)
- **What it is:** a procedural (not AI) WebGL skybox editor, strongest at space skies, plus an Atmosphere layer for planet-surface skies.
- **Exports:** panorama or cubemap for Godot, Unity and Unreal.
  - Free: 2K PNG (account needed).
  - €19: 8K, HDR and light data.
  - €49: 16K EXR.
- **Licence:** outputs are free for commercial use with no attribution; reselling raw skies as stock is banned.
- **For OGM:** skies and lighting for the PC render studio (Unreal/Blender pack stills and trailers) and HD-2D backdrops.
- **Limits:** no API; manual browser export with a GPU. Little use for isometric pixel gameplay, whose camera rarely shows the sky. Buying a pack needs Kevin's OK.

## SpriteCook snow & ice guide (added 2026-11-26) — PUNTED (Kevin 2026-11-26: "punt the 3 tools we don't need")
- **Links:** https://www.spritecook.ai/blog/2d-pixel-art-snow-and-ice (SpriteCook: https://www.spritecook.ai, pricing /pricing)
- **The technique (no tool needed):**
  - per-pixel snow is baked at load in 4 stages that grow from seed clusters, open ground first and sheltered ground last, with noisy edges; a shader switches the stage per frame;
  - snow uses a 5-tone palette chosen by source brightness, and ice a 5-blue palette one step lighter than the water;
  - caps sit on lit sprite tops, 2–4 rows deep;
  - winter light is desaturated about 35% with blue multiply shadows;
  - ice freezes in by distance from shore, with glare lines and cracks;
  - 3 flake layers settle and fall again.
- **For OGM:** a seasons/weather pass on existing SmallScaleInt maps (snow biome without new art). It needs re-deriving for the isometric camera; the guide is 3/4 top-down.
- **SpriteCook itself:** an AI 2D art generator (web, REST API, MCP), free 40 credits a month, paid from $12/mo, commercial use allowed. It's a generator, so the creative-lane rules apply. Not adopted: it would need Kevin's OK for an account or spend.

## WaveFunctionCollapse (2026-11-29)

- **Link:** https://github.com/mxgmn/WaveFunctionCollapse (MIT; C# reference implementation, widely ported)
- **What it is:** generates bitmaps and tilemaps that are locally similar to an example, from a small sample or a tileset with adjacency rules (the "overlapping" and "simple tiled" models).
- **For OGM:** Kevin, 2026-11-29: "we'd consider something like this if we wanted procedural generation in a game." The candidate for procedural levels, dungeons or terrain from a pack's own tiles (SmallScaleInt or KayKit tiles plus adjacency rules), alongside the CC3+ map-inspiration search. Not adopted: no game has asked for procedural generation yet.

## glsl-studies (2026-11-29)

- **Link:** https://github.com/gokayfem/glsl-studies (MIT; 307 GLSL ES 3.00 / WebGL2 studies, each with shader source and a rendered preview)
- **What it is:** procedural graphics recipes: woven cloth, animal fur, glacial terrain, atmospheric optics and more.
- **For OGM:** a reference library for in-game effects and materials (sky, water, terrain, weather, the HD-2D lighting passes) in our WebGL games, and a source when an agent needs a procedural look instead of a texture. MIT, so shaders can be adapted with attribution. Not adopted: no game has asked for it yet.

## xprite-phase (2026-11-29)

- **Link:** https://github.com/rhinoc/xprite-phase (MIT; npm `@xprite/phase`, TypeScript, browser and Node, optional WebGL2 renderer and Godot 4 shaders). Write-up and demo: https://outtascope.com/writing/pixel-art-phase/
- **What it is:** procedural weather and weathering for 2D pixel art: snow, rain, autumn leaves, sand, ash, moss, petrification, ember dissolve, all in crisp per-pixel steps with no blurry fades. It also does palette-preserving relighting, 2.5D layered geometry (shelter, contact shadows, shorelines) and particles that collide with surfaces. Its own demo uses Tiny Swords (CC0), the pack behind our new Drawn style.
- **For OGM:** a strong fit for seasons and weather on existing pixel maps (SmallScaleInt, Tiny Swords) without new art, and for crisp dissolve or VFX that keep the palette, which matches Kevin's "crisp pixel finish" and "same-sized pixels" asks. It's an alternative to the punted SpriteCook snow guide. Not adopted: a young repo (4 stars), and no game has asked for weather yet.

## aura-clash-ui (2026-11-29)

- **Link:** https://github.com/finktheartist/aura-clash-ui (MIT; JavaScript, WebGL2, no dependencies)
- **What it is:** twelve drop-in web controls (custom elements) with real-time anime fighting-game effects.
- **For OGM:** a reference, or a source, for high-energy game UI: fighting or action menus, HUD buttons, hit and charge effects on controls. MIT, so the code can be adapted with attribution. Not adopted: no tickets and no use until Kevin asks.

## LutLight2D (2026-12-01)

- **Link:** https://github.com/NullTale/LutLight2D (Unity URP 2D package).
- **What it is:** 2D lighting that passes the lit colour through a palette LUT, so every lit pixel snaps to a colour in the art's palette instead of blending into muddy in-between tones.
- **For OGM:** Kevin flagged it for Dusk Helm, where lighting makes the pixel sprites muddy (his crisp-pixel-finish rule). Dusk Helm runs on Phaser 4 (WebGL), so the package itself doesn't drop in, but the technique ports to a Phaser shader:
  1. compute light at the art's native pixel grid (low-res light map, nearest sampling, no sub-pixel gradients);
  2. quantise the light into a few hard bands;
  3. map base colour × light band through a palette LUT (a 2D ramp per palette colour, or a 3D LUT) so the output is always a palette colour.
- **Compare with:** xprite-phase (above), which does palette-preserving relighting in TypeScript/WebGL and is the closer fit for a web game. It's a young repo, so check how mature it is first.
- Not adopted: Dusk Helm is on hold. When it resumes, a bake-off of LUT-shader vs xprite-phase on one lit scene, judged by a side-by-side look.

## pixelcore (xikhar/pixelcore)
- **What it is:** an Agent Skill (MIT, created 2026-12-04, 282 stars on day 2) plus a zero-dependency WebGL2 engine for procedural pixel art.
- **What it covers:**
  - deferred 2D light: normals, occlusion, reflections, bloom, GI and palette snap;
  - layered parallax planes;
  - procedural rigs: gait, IK, cloth, creatures;
  - synth audio.
- **Its scripts:** plan from a reference, capture, timed look rounds, recording.
- https://github.com/xikhar/pixelcore
- **Clashes with OGM:**
  - Its rule "no sprite sheets, no pre-drawn bitmaps" conflicts with packs-first. Dusk Helm characters must be the SSI HD sprites.
  - It is its own engine, not Phaser.
- **Worth borrowing:**
  1. The lighting model (computed light at the art pixel, banded, palette-snapped) for Dusk Helm's crisp-finish problem. It's a third candidate beside xprite-phase and the LUT shader.
  2. Its laws as review checks: whole-pixel motion, no lone pixels, a light-only debug view, and a palette that holds lit colours. These could feed gm-verify or style-check.
  3. Its timed look-round discipline (`round.mjs`) for gm-design-loop.
- Not adopted. Too young; review again in a few weeks.

## Codex "design studio" list (2026-12-14)
- **Source:** a 20-repo list on X (0xclayo, 2026-12-14). Stars and licences were checked on GitHub the same day. Nothing is adopted and no tickets were filed.
- **Shortlist for OGM:**
  - **Departure Mono** (MIT, 3.7k stars): a pixel mono font, a candidate for the HUDs and menus of the pixel games. https://github.com/rektdeckard/departure-mono
  - **motion-skills** (MIT, 3.1k): 56 agent skills for motion graphics and video, for the per-game trailer and thumbnail tickets. https://github.com/iart-ai/motion-skills
  - **animate** (MIT, 3.0k): procedural animation timed to the beats of a music track, for trailers. https://github.com/cth9191/animate
  - **app-store-screenshots** (MIT, 8.3k): builds store screenshots end to end, for game thumbnails and store and marketing shots. https://github.com/ParthJadhav/app-store-screenshots
  - **Morphicons** (MIT, 3.3k): morphs one icon into another with spring physics, for controller and button icon changes in the OGM-owned control layer. https://github.com/guillermolg00/morphicons
  - **Spectral.js** (MIT, 1.3k): mixes colours the way real paint mixes, for Blobs goo colour blends and palette work. https://github.com/rvanwijnen/spectral.js
  - **3dviz-pro-max** (MIT, 1.8k): turns an idea into a Three.js or Blender scene, for render-studio scene setup. https://github.com/viettranx/3dviz-pro-max
  - **CozyClay** (AGPL-3.0, 1.8k): blocks out scenes, poses characters and plans camera moves in the browser. Reference only, because of its AGPL licence. https://github.com/HaD0Yun/CozyClay
- **Skipped, with why:**
  - **The general web UI kits** (uilayouts, SmoothUI, Canvas UI, ThreeUI, scroll-craft, Pattern Craft): the app keeps the prototype glass design.
  - **Flexoki and Mona Sans:** the app already has its palette and type.
  - **Superdesign:** design work goes through Claude Design.
  - **FigmaToCode:** GPL, and we don't use Figma.
  - **Maple Mono:** a code font, with no game use.
  - **Fluent Emoji:** no current need.
