# Authored 3D pack trailers

Use the pack's demo scene with its authored lighting, post-processing and dressing. Keep one static camera for the
establishing frame and one moving camera for a detail or reveal per pack. Pack characters can remain where the scene
puts them. The camera moves through the environment without a walking protagonist.

## Inventory and capture

1. Start with installed collection cards and the local render inventory. For each pack record the style family, actual
   demo map, engine and version, render pipeline, permissions, store page and official preview video if available. List
   missing maps or unsupported formats. Prefer reusable approved takes that match the demo map, framing and camera
   role. Check what a clip contains before treating a prior render as a static or moving take.
2. Use the authored Unreal map when supplied, or the matching Unity demo scene. Keep the map's post-process volume in
   Unreal. Match the original render pipeline and material dependencies in Unity and verify that environment lighting
   is loaded before capture. Frame around stray objects and check for pink materials and crushed shadows.
3. Hand the render operator one row per take with pack ID, demo map, camera position and target (or sequence asset),
   camera keyframes and easing, lens or ortho scale, resolution, frame range, fps and intended output. Use the existing
   [host render specs](../../gm-3d/references/host-renders.md) and run
   `python3 -I scripts/assets/render_spec.py check "$spec"` when the authored project has the capture method or Movie
   Render Queue assets in place. Capture on the authorized render host. Compose for both 16:9 and 9:16, reframing around
   the focal point where a centre crop would hide it.

## Edit and review

1. Group by style family. Plan the order from the environments' own story cues, such as a road leading through a
   doorway or a warm interior giving way to a cold ruin. Use direction, framing and lighting to bridge scenes without
   an abrupt cut. Keep family trailers at 30 seconds or less and derive short per-pack cuts from their takes.
2. Retain the private [cut lists](../../gm-trailer/references/cut-list.md) and use licensed library music
   (name it in the track's `library`). The
   [trailer assembler](../../gm-trailer/scripts/assemble.py) normalizes the mix and joins input windows at beat
   boundaries. Set `transition_frames` on incoming shots for dissolves and provide the preceding source with enough
   extra frames for each transition. Set `"size": [1280, 720]` for landscape and
   `"size": [720, 1280]` for portrait in their respective cut lists. When the source and output aspects differ, set
   `crop` to the output aspect and position it around the focal point.
   Use the [self-check](../../gm-trailer/scripts/selfcheck.py) with `min_shots`, `max_average`, `max_shot` and
   `max_frozen` based on the shot list and intentional static holds. Tag the opening shot `kind: hook` and tag every
   pack in `inventory` on at least one shot. Set `min_action_share` to zero for environment footage and set
   `min_cuts_seen` for the planned hard cuts; the detector excludes dissolves. Inspect every join by eye.
   Keep timing identical in both aspects so both use the same stop times.
3. Keep outputs in `assets-local/sets/<set>/showcase/out/media/`. Deliver family landscape and portrait MP4s, per-pack
   clips, GIF and poster fallbacks, and a square C2 comparison where the brief calls for it. Keep captions outside the
   frame. Probe expected dimensions and duration, H.264, `yuv420p`, and `moov` before `mdat`. Inspect the 1 fps timeline
   and the frames around each join and loop boundary at phone size. Check muted inline playback and fallbacks on iPhone
   Safari when available.
4. Put per-pack comparison cards in `assets-local/review/`. Pair the original store still or raw render with the
   matching finished still. Caption both with kind, model or source, cost, skill and finish preset. Link the pack store
   and official preview video when available. Keep restricted sources and renders inside the private library and honour
   NoAI input restrictions throughout the workflow.

Run the edit and timeline checks from the core checkout for each output. The commands stop on failure. A successful
run writes its timeline to a fresh directory beside the private trailer. In the atom list, confirm that `moov` appears
before `mdat`.

```sh
python3 -I skills/gm-trailer/scripts/assemble.py "$cut_list" --out "$trailer" &&
python3 -I skills/gm-trailer/scripts/selfcheck.py "$cut_list" "$trailer" &&
ffprobe -v error -select_streams v:0 \
  -show_entries stream=codec_name,pix_fmt,width,height:format=duration -of json "$trailer" &&
ffprobe -v trace "$trailer" 2>&1 | rg "type:'(moov|mdat)' parent:'root'" &&
timeline_dir=$(mktemp -d "${trailer%.mp4}.timeline-XXXXXX") &&
  ffmpeg -v error -i "$trailer" -vf fps=1 "$timeline_dir/frame-%03d.png" &&
  printf '%s\n' "$timeline_dir"
```

For the private handoff, write `<family>/<aspect>/manifest.json` under the media directory using the
[style-showcase response shape](../../../packages/contracts/src/style-showcase.ts).
Point `regionVideoUrl` at the matching family master, relative to the manifest. Give each pack a stable `id`, `label`
and `startSeconds` on that edit, plus `region.gifUrl` and `region.posterUrl` relative to the manifest. Attach standalone
per-pack MP4s to the review cards. Open each family master directly and verify its timestamps before writing its manifest.
The deployed catalog discovers SmallScaleInt showcase manifests. For authorized catalogue previews, collection cards
reference the landscape clip, portrait clip and poster as `previews.clip`, `previews.phone` and `previews.thumb`.
Require creator approval before making a new style selectable.

## Isometric C2 comparison

For a requested C2 comparison, use the same demo scenes and focal features through Dusk Helm's orthographic 2:1
camera (45° yaw, 30° elevation above the ground). List all three output sequences in the capture handoff. Export aligned
4× unfiltered beauty, albedo and single-channel 16-bit grayscale depth PNGs for every frame. Use the same camera across
the passes and encode depth linearly over one fixed range, so near depth maps to 0 and far depth maps to 65535.
Use SmallScaleInt environment references for the C2 ramps. Run from the core checkout after provisioning the forge
environment with `gm py setup`.

```sh
gm py -- -I skills/gm-sprite-forge/scripts/pixel_finish_c.py \
  "$beauty" "$albedo" "$depth" "$finished" --variant C2 --ssi "$ssi_reference" --ss 4
```

Inspect adjacent frames for flickering boundaries, heavy outlines and dropped detail at native pixel size. Compare
like objects at the same scale and use integer nearest-neighbour scaling for the square edit. Record any missing
capture passes in the handoff and name the actual preset on each comparison card.

## 3D models in a sprite showcase

Start with a renderable model from an installed card. Use the [forge preview command](../../gm-sprite-forge/references/pipeline-commands.md)
with the pack's reference height and the chosen finish. For C2, supply same-kind SSI references. For a fixed-facing
scene prop, render its showcase facing. For a rotating sheet sprite, pass every direction in `layout.directions` as
one comma-separated `--dirs` value.
Check the resulting model scale beside the SSI character and keep one pixel scale per sheet. Copy the individual
finished PNGs to `packs/<derived-pack>/<version>/extracted/` under the private showcase asset-library root. Set
`current` to `<version>` in the derived pack's `pack.json`. Give the local cards the derived pack ID and preserve the
source usage rights. For rotating sheet sprites, map each direction to its PNG in `sprite.facings`. For a fixed-facing
scene prop, set `source.files[0].path` to its PNG. Use paths relative to `extracted/`. Record the correct pivots and
footprint. Include those cards in the local catalog passed to the existing
[sprite showcase compositor](../SKILL.md#check-render-publish) with `--catalog`.
