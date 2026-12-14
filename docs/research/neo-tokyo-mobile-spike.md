# Neo Tokyo on mobile: feasibility spike (#1372)

Question (Kevin, 2026-11-26): does a scene from the Leartes **Neo Tokyo** Unreal pack even run on a phone in OGM's web
runtime?

**Verdict: it runs after reduction, not as exported.** One street block exported straight from the pack is 826 MB and
takes minutes to show a frame. After GPU instancing, meshopt compression, KTX2 textures and 90 % mesh decimation, the
same block is **5.7 MB**, about **100 draw calls**, **14 MB** of GPU texture memory and **17 ms** of GPU time per frame
on an Intel UHD 630. Draw calls, download and memory fit OGM's mobile budget. Triangles do not: 1.75 M drawn against
the 300 k budget. A playable Neo Tokyo scene needs per-prop LODs and distance culling on top of what was tried here. No
real phone was measured (see Limits).

## What was built

All of it is in [`prototypes/neo-tokyo-mobile-spike/`](../../prototypes/neo-tokyo-mobile-spike/). The pack, the exports
and the clip stay host-local: Leartes is NoAI, so only the engine and the exporter touched it, and nothing is published.

1. **Export** (`ue/export_area.py`, headless `UnrealEditor-Cmd -nullrhi` in the memory-capped heavy slice, 11 min):
   loads `/Game/NeoTokyo/Maps/L_MainLevel` (8,753 actors), finds the densest 60 m square of street props, and exports
   the 1,385 actors that touch it with Unreal's glTF exporter. The block's bounding box is 207 × 228 m because the
   buildings at its edges are whole.
2. **Textures** (`ue/export_lods_textures.py`, 23 min): the exporter cannot bake the pack's material graphs without a
   GPU, so the materials arrive untextured. This pass exports each material instance's base colour, normal and
   emissive texture parameters as PNG (85 textures), and `attach-textures.mjs` attaches them to the glTF materials.
   Packed mask textures (ORM and similar) are left out, and materials whose colour comes from a material function
   (pedestrians, umbrellas, crosswalks) stay flat white.
3. **Viewer** (`index.html`, `viewer.js`): three.js 0.186, GLTFLoader with meshopt and KTX2, orbit camera, two lights,
   no gameplay. `?tour=1` circles the street at eye height for measurement.
4. **Reductions** (`variants.sh`, gltfpack 1.3): see the table.
5. **Measurement** (`measure.mjs`, `inspect.mjs`): Playwright Chromium with the iPhone 13 profile (390 × 844 at DPR 3,
   pixel ratio capped at 2), on the host's Intel UHD 630 through ANGLE/Vulkan. GPU time comes from
   `EXT_disjoint_timer_query_webgl2`, so it does not depend on how busy the host CPU is.

## Numbers

Three runs per row at CPU 1×, medians (the 4K PNG row ran once). "Drawn" is what three.js reported for the tour view; "First frame" is from page start on localhost.

| Variant | Download | GPU textures | Triangles in scene | Drawn | Draw calls | GPU ms p50 | First frame |
|---|---|---|---|---|---|---|---|
| As exported, 4K PNG textures | 826 MB | ~3,000 MB | 17.6 M | 4.1 M | 641 | 27,533 (1 frame) | 376 s |
| As exported, no textures | 30 MB | 0 | 17.6 M | 3.5 M | 673 | 21 | 18.6 s |
| Instancing + meshopt + KTX2 (colour 1024, normal 512) | 12.3 MB | 57 MB | 17.6 M | 17.4 M | 94 | 33 | 33 s |
| … + decimation to 25 % | 10.4 MB | 57 MB | 4.4 M | 4.4 M | 98 | 32 | 25 s |
| … + decimation to 10 %, colour 512, normal 256 | 5.7 MB | 14 MB | 1.76 M | 1.75 M | 102 | 17 | 17 s |
| same, unlit (stand-in for baked lighting) | 5.7 MB | 14 MB | 1.76 M | 1.75 M | 97 | 12 | 22 s |
| same, pixel ratio 1 | 5.7 MB | 14 MB | 1.76 M | 1.75 M | 97 | 15 | 30 s |

OGM's mobile budget (`packages/gm-verify/src/budgets.ts`): 6 MB download, 250 draw calls, 300 k triangles, 128 MB of
textures.

Load on a phone profile (CPU 4× slower, 10 Mbit/s with 100 ms latency, one run each): the 12.3 MB variant showed its
first frame after 62 s, the 5.7 MB one after 52 s. Most of that is decoding meshopt and KTX2 on a throttled CPU that the
busy host starved further; the download alone is about 5 s for 5.7 MB.

## What the numbers say

- **Raw is not viable.** The pack is authored for desktop Unreal: 4K textures on almost every material and props of
  20–50 k triangles (a trash can is 22 k and appears 263 times in the block). 3 GB of decoded textures would crash
  Safari on any iPhone.
- **Draw calls and textures are solved by standard tooling.** Instancing turns 3,700 mesh nodes into ~100 draw calls;
  KTX2 cuts texture memory from ~3 GB to 14–57 MB.
- **Triangles are the open problem.** The pack's own LODs do not help: 83 of the block's 102 meshes have only LOD0 and
  none use Nanite. gltfpack's decimation at 10 % still leaves 1.75 M drawn (meshes it cannot simplify further keep
  their triangles), six times the budget. Instanced batches are drawn whole (no per-instance frustum culling), so everything in the block is
  drawn every frame.
- **GPU time is fine on a weak GPU.** 12–17 ms on the UHD 630, a GPU slower than any recent iPhone's, so a reduced
  block would plausibly hold 30–60 fps on a phone. GPU time did not track triangles cleanly (17.4 M and 4.4 M both
  cost ~33 ms); it fell to 17 ms only when the textures shrank too, and pixel ratio barely changed it.
- **Lighting is not the bottleneck.** Unlit materials (what a baked-lighting build would cost) saved about 5 ms. Real
  baked lightmaps were not exported: the exporter needs a GPU to bake.

## To make it playable on phones (if Kevin wants Neo Tokyo)

1. Per-prop LODs and a draw distance: build two LODs per mesh in Unreal (or gltfpack per mesh) and cull instances
   beyond ~40 m. That is the step between 1.75 M and the 300 k budget.
2. Drop or impostor the densest props (bottles, paper, trash cans, pipes) outside the player's immediate area.
3. Export with a GPU (the PC studio) so the exporter can bake materials and lightmaps; that also fixes the flat white
   pedestrians, umbrellas and crosswalks.

## Limits of this spike

- **No real phone.** Every number is from Chromium's iPhone 13 emulation on the NUC's Intel UHD 630. Load time and CPU
  frame time were measured while the host ran at load 60–88 on 12 cores, so they are pessimistic and noisy; the GPU
  timer numbers are the reliable ones. A real-phone check needs the private build served to a phone.
- Frame rate reported by the page (5–12 fps) reflects the starved host CPU, not the scene.
- One street block only, and the camera tour stays at street level.
- Materials are approximations (base colour, normal and emissive only).

## Reproduce

On the host with the pack unpacked: build an export project (the pack's `Content/` hard-linked, plugins
PythonScriptPlugin, EditorScriptingUtilities and GLTFExporter), run both `ue/` scripts through
`UnrealEditor-Cmd <project> -run=pythonscript -script=<script> -nullrhi -unattended` with `NT_OUT=<export-dir>`, then
`variants.sh <export-dir> <gltfpack>` and `node measure.mjs <export-dir> <variant>.glb --cpu 1 --seconds 10`. The two
Node scripts need `NT_NODE_MODULES` set to a `package.json` whose `node_modules` has `playwright` and `three`
(`apps/web`) or `@gltf-transform/*` and `meshoptimizer` (`packages/gm-cli`).
