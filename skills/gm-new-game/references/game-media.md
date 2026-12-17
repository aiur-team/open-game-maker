# Game media: thumbnail, loading image and trailer

## The three media tickets

Every game plan files three media tickets in the Build Order and records their native GitHub blocked-by edges:

When New Game already supplies a selected logo, reuse that PNG. The planner reads `logo.localPath` in its private
context. A media worker retrieves the same image for its own game by running
`node .claude/skills/gm-new-game/scripts/context.mjs <worker-ticket> <game-slug> --logo`.
It returns the PNG's private scratch path once the logo is ready. Both the thumbnail and loading image use
title-free backgrounds for the shell's logo layer.

- **Thumbnail** (`role:visual`): composed scene key art showing the game's own play pieces as they look in the game (for a falling-piece puzzle, only its pieces), never generic fantasy characters or people unless they are the game's actual play pieces. For new art use a separate logo and leave the art title-free; the shell overlays the manifest `logo` centred on top. If existing artwork already contains the title, set `logoInArt: true` and do not extract a logo. Keep the centre open (roughly the middle 50% of the width and 45% of the height: calm sky, light or ground, no faces or key props), with the play pieces and action framing it from the edges and corners. Never use a gameplay screenshot; gameplay belongs in the trailer. **For a separate logo, design it around the actual logo:** open the logo first and composite it over every candidate before posting (the review image is the composite at tile size, not the bare art). Continuity is with the logo, not with the in-game sprites: the thumbnail does not need to be an in-engine render. When the logo is itself a scene or carries its own viewpoint (for example a first-person view of a stone doorway with a torch), make art in the logo's own style and viewpoint that the logo belongs in (there: a first-person cliff wall with floor in front, so the doorway reads as a door in that wall), with the logo attached as the reference for every generation. Never put a dark circle, vignette or blob behind the logo to make it readable; fix the art instead. Show the creator composites within the first hour of the ticket, not after dozens of private iterations. A separate logo ships with a transparent background. Generated art attaches the game's real kit sprites as references (gm-image-mock). Block it on the logo and graphics/look tickets.
- **Loading image** (`role:visual`): by default reuse the approved games-list thumbnail background; make bespoke loading art only when the creator asks. Use title-free backgrounds with a separate logo, or set `logoInArt: true` for existing artwork containing the title. Provide `public/media/loading-landscape.png` (preferably 16:9) as `loading.landscape` in `gm.manifest.json`; `loading.portrait` is optional. Missing or mismatched portrait art is centred over a blurred fill. Keep the subject within the centre 70%, leave room for the centred shell logo, and keep the bottom 20% calm for its progress bar. Block it on the graphics/look tickets.
- **Trailer** (`role:visual`, `role:audio`): one 16:9 landscape trailer of gameplay only (no menus) in the format below, made with the `gm-trailer` skill (inventory of the whole game, shot list cut to the game's music, self-check) and passing `gm trailer --check`. Block it on the gameplay tickets.

A ticket changing art direction, logo, board or scene look, core gameplay, or adding a variety (such as a mode or multiplayer change) files the appropriate thumbnail, loading image or trailer refresh; the Executor's merge step may file it instead. Keep all three current with the published game. Capture and delivery: the next section.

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

Replace the scenario and actions with those the game actually exposes. From the game directory, run `gm trailer <game-id> --script trailer.json --out review/<ticket>/` alone, without the full suite or another capture. It builds the game in test mode and writes `trailer-landscape.mp4`, the gameplay frame record `trailer-landscape.frames.json`, and the continuous bed record `trailer-landscape.music.json`. Commit all three there (git ignores video elsewhere in the game), delete any older published portrait or per-size cut, and have the game's media script copy the trailer into `public/media/` before the build.

The command uses software rendering by default; `--gpu` opts into GPU capture. Page captures include HTML overlays but can take substantially longer; `--fps 15` makes a shorter test capture at a lower frame rate. The game must use an SDK with trailer audio capture, and its audio assets must be present in the build. The command refuses unsupported sound effects. Use `--music-id` to choose a captured track when the default first track is unsuitable. For a file soundtrack, set `--bpm` to snap cuts to its beats and use `--music-start` for a downbeat later in the file. If a sampler song starts late and the first cut falls off its beat, rerun with `--bpm`. When the tempo is unavailable, time the scenario list to the beats yourself. Audio outside the SDK needs separately captured stems and a cut list.

Run `gm trailer <game-id> --check --dir review/<ticket>/` to verify the delivery format, frame provenance under the manifest's current menu markers, and music continuity. It requires a matching bed record covering the whole picture and rejects music restarts and hard switches. Game CI runs it on every directory where a pull request adds or changes a trailer. After changing `menus`, capture the trailer again. Watch and listen to the complete video. Confirm the screens and gameplay match the current game, effects land with their visual events, and the bed carries across each cut. Use `gm-verify` for phone and desktop checks. Make `public/media/thumbnail.png` as composed key art. For a separate logo, leave the centre open; for existing art containing its title, set `logoInArt: true`. For a separate logo, composite it over the centre at card size and confirm nothing important sits under it. Never use a gameplay screenshot for the thumbnail; show gameplay in the trailer. The build copies the media into `dist/media/`; publish the build with `gm publish`. File refresh tickets when major visual or core gameplay changes make either asset stale.

To show a logo over the artwork, put a PNG, WebP, or SVG in `public/media/` and set the published game `manifest.json` field `logo` to its build-relative path, for example `media/logo.png`. The build must copy the image into `dist/media/`. Omit the field to show the game's text title, or set `logoInArt: true` when the artwork already contains it. Publishing generates the responsive AVIF, WebP and PNG sizes automatically, including mobile sizes; supply one source image rather than hand-making variants.

Set `genres` in the game manifest to up to four genre names, for example `["puzzle"]`, so the library and spotlight show the game's genre.

Write the game manifest's `description` in at most 30 characters. Check it on the narrowest phone games-list detail: it must read completely in two lines without an ellipsis. Run `gm check` to catch an overlong description.
