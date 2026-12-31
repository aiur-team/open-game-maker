# Game media: thumbnail, loading image and trailer

## The three media tickets

Every game plan files three media tickets in the Build Order and records their native GitHub blocked-by edges:

When New Game already supplies a selected logo, reuse that PNG. The planner reads `logo.localPath` in its private
context. A media worker retrieves the same image for its own game by running
`node .claude/skills/gm-new-game/scripts/context.mjs <worker-ticket> <game-slug> --logo`.
It returns the PNG's private scratch path once the logo is ready. Both the thumbnail and loading image use
title-free backgrounds for the shell's logo layer.

- **Thumbnail** (`role:concept`): made with [gm-game-card](../../gm-game-card/SKILL.md) (source priority order, logo trim, platform sizes, checks and three-choice phone review card). Reuse the New Game selected logo (`logo.localPath` / `context.mjs --logo`); New Game's Background tab makes the first 3:2 plate and its 2:3 vertical pair for loading art (Kevin, 2026-12-20). Block it on the logo and graphics/look tickets.
- **Loading image** (`role:concept`): by default reuse the approved games-list thumbnail background; make bespoke loading art only when the creator asks. Use title-free backgrounds with a separate logo, or set `logoInArt: true` for existing artwork containing the title. Provide `public/media/loading-landscape.png` (preferably 16:9) as `loading.landscape` in `gm.manifest.json`; `loading.portrait` is optional. Missing or mismatched portrait art is centred over a blurred fill. Keep the subject within the centre 70%, leave room for the centred shell logo, and keep the bottom 20% calm for its progress bar. Block it on the graphics/look tickets.
- **Trailer** (`role:concept`, `role:audio`): one 16:9 landscape trailer of gameplay only (no menus except a short pick, such as a character, that leads straight into play) in the format below, made with the `gm-trailer` skill (inventory of the whole game, shot list cut to the game's music, self-check) and passing `gm trailer --check`. Block it on the gameplay tickets.

A ticket changing art direction, logo, board or scene look, core gameplay, or adding a variety (such as a mode or multiplayer change) files the appropriate thumbnail, loading image or trailer refresh; the Executor's merge step may file it instead. Media the creator supplied or approved stays until he asks for a new one (`gm-trailer`). Capture and delivery: the next section.

## Trailer and thumbnail capture

A game ships exactly one trailer: `public/media/trailer-landscape.mp4`, 16:9 landscape at 1280×720, H.264 Main level 4.1 with AAC audio, 15–30 seconds. Never publish portrait or per-size cuts; the app fits the one trailer to its slot at every size (`gm trailer --portrait` makes a phone review cut only: keep it in the review directory, uncommitted). It is a montage of real gameplay shots, each one to four seconds and cut on the beat of the game's own music, and shows gameplay only: no title, menu, mode-select, pause, countdown or results screens (the `gm-trailer` arc's premise scenes from the game's intro and its short text overlays are the exception). Each snippet starts with the board already in play, so give it a game-provided scenario that opens straight into play rather than clicking through menus. Start the trailer ticket by listing every variety in the game's design doc and flow diagram: modes, piece sets or characters, signature animations (clears, combos, specials), and multiplayer or versus. Script one or more snippets per variety. Start one track from the game's soundtrack on a downbeat and let it carry through the cuts. Keep game effects on their own stem and duck the bed under them. Check that no frames are stretched or covered. Direction (the inventory, the hook-to-climax arc, pacing on the beat, framing, and the variety and dead-frame self-check) is the `gm-trailer` skill: load it for every trailer ticket.

Tell the capture what a menu looks like. Any visible element with the `data-gm-menu` attribute marks a menu frame; a game that draws its menus on the canvas sets the attribute on an element (such as its root) while one shows. List the game's other menu markers in `gm.manifest.json`: `"menus": { "selectors": ["[data-screen='title']"], "routes": ["#menu"] }`, where selectors are CSS selectors and routes are `location.pathname` or `location.hash` values. The capture stops at the first menu frame, naming its scenario and time.

For example, a falling-piece puzzle's varieties list might be: its two piece sets, both together, clear and combo animations, and multiplayer. This illustrative 20-second script covers each with a four-second entry. Replace scenario names with ones the game actually provides.

Give the game a JSON scenario list. Each entry starts a fresh game; `scenario` names a game-provided scenario, `seconds` sets its duration, and `inputs` happen at the listed seconds. Use logical actions with `phase: "down"` or `"up"`, or `click` with a Playwright selector for an HTML control. Use `surface: "page"` when the HUD lives outside the canvas; otherwise the default canvas capture is faster.

```json
[
  { "scenario": "blobs", "seconds": 4 },
  { "scenario": "blocks", "seconds": 4 },
  { "scenario": "mixed", "seconds": 4 },
  { "scenario": "clear-combo", "seconds": 4, "inputs": [
    { "t": 1, "action": "softDrop", "phase": "down" },
    { "t": 2, "action": "softDrop", "phase": "up" }
  ] },
  { "scenario": "multiplayer", "seconds": 4 }
]
```

Replace the scenario and actions with those the game actually exposes. From the game directory, run `gm trailer <game-id> --script trailer.json --out review/<ticket>/` alone, without the full suite or another capture. It builds the game in test mode and writes `trailer-landscape.mp4`, the gameplay frame record `trailer-landscape.frames.json`, and the continuous bed record `trailer-landscape.music.json`. A song the game plays from notes or layers has no file, so its bed is kept as `trailer-landscape.song.m4a`. Commit them all there (git ignores video elsewhere in the game), delete any older published portrait or per-size cut, and have the game's media script copy the trailer into `public/media/` before the build.

The command uses software rendering by default; `--gpu` opts into GPU capture. Page captures include HTML overlays but can take substantially longer; `--fps 15` makes a shorter test capture at a lower frame rate. The game must use an SDK with trailer audio capture, and its audio assets must be present in the build. The command refuses unsupported sound effects. Use `--music-id` to choose a captured track when the default first track is unsuitable. For a file soundtrack, set `--bpm` to snap cuts to its beats and use `--music-start` for a downbeat later in the file. If a sampler song starts late and the first cut falls off its beat, rerun with `--bpm`. When the tempo is unavailable, time the scenario list to the beats yourself. Audio outside the SDK needs separately captured stems and a cut list.

Run `gm trailer <game-id> --check --dir review/<ticket>/` to verify the delivery format, frame provenance under the manifest's current menu markers, and music continuity. It listens to the finished file: the song named in the bed record must carry on under the whole picture, with no jump, other song or gap. It finds the song by its hash in the game's lock and files; pass any other with `--song <file>`. Game CI runs it on every directory where a pull request adds or changes a trailer. After changing `menus`, capture the trailer again. Watch and listen to the complete video. Confirm the screens and gameplay match the current game, effects land with their visual events, and the bed carries across each cut. Use `gm-verify` for phone and desktop checks. Make `public/media/thumbnail.png` and any separate logo with [gm-game-card](../../gm-game-card/SKILL.md). The build copies the media into `dist/media/`; publish the build with `gm publish`. When a change makes either asset stale, the refresh rule above applies.

To show a logo over the artwork, put a PNG, WebP, or SVG in `public/media/` and set the published game `manifest.json` field `logo` to its build-relative path, for example `media/logo.png`. The build must copy the image into `dist/media/`. Omit the field to show the game's text title, or set `logoInArt: true` when the artwork already contains it. Publishing generates the responsive AVIF, WebP and PNG sizes automatically, including mobile sizes; supply one source image rather than hand-making variants.

Set `genres` in the game manifest to up to four genre names, for example `["puzzle"]`, so the library and spotlight show the game's genre.

Write the game manifest's `description` in at most 30 characters. Check it on the narrowest phone games-list detail: it must read completely in two lines without an ellipsis. Run `gm check` to catch an overlong description.
