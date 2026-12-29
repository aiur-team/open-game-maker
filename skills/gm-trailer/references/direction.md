# Trailer direction

## Why trailers come out flat

- **Snippets instead of shots.** Each `gm trailer` scenario starts a fresh game and runs for seconds, so the cut is a
  handful of long, calm openings. One rejected round had four shots averaging 3.5 s and a "left out" list longer than its
  shot list.
- **The easy footage, not the game.** Shots were picked by which scenarios existed. Start from the inventory and
  build the entry points the shots need.
- **No arc.** No premise, nothing builds from stage to stage, and the trailer ends wherever the footage ran out.
- **Cuts that ignore the music.** Per-snippet game audio joins with a jump at every cut; there is no beat to cut on.
- **A locked-off camera.** The whole screen at fit size for every shot, so a small sprite's best moment reads as
  nothing at phone size.
- **No look before posting.** The format gate passes a trailer with frozen stretches, repeats and missing modes.

## The arc (25–30 s)

The parts follow Kevin's arc in [SKILL.md](../SKILL.md#the-arc).

| Part | Shots | Shot length |
|---|---|---|
| Premise | the intro's own scenes, one short line of text each | long enough to read the line |
| Key moment | the signature action | 2–4 beats |
| Rising stages | stage by stage from calm to the hardest bosses, each more intense; every feature, with its 1–2 word overlay | 2–4 beats early, 1–2 beats late |
| Death | the player dying in the chaos, then the closing line | ends on the line |

Tag each shot with its part in the cut list (`story`, `key`, a rising `stage`, `death`; [cut-list.md](cut-list.md))
and give it its `overlay` line; `selfcheck.py` checks the order and the line lengths.

The music runs on from part to part. When it may change track, and how: [step 3](../SKILL.md#steps). A track change is
itself a beat: let the first shot under the new track land on its downbeat.

## Say one thing per shot

Kevin on a cut with one long combo after another and the same nuke three times (2026-12-29): "each scene should
communicate a clear purpose."

- **Purpose first.** Give each shot a sentence of its own: "the rival pushes the bar back", not "more combos". Footage
  that repeats a purpose goes, however good it looks.
- **Never the same effect twice while the game has more.** Tag each attack, spell or finisher and list the tag under
  `once` in the cut list. The strongest one appears once, at the end; anything before it is weaker.
- **Show a rule as one exchange, cause to consequence.** One match, one place, in order: A acts, the meter moves; B
  answers, it moves back; A goes further; B has no answer and pays. The meter is large in the picture from its empty
  start, and the shot holds until the consequence has landed. Test: a reader who doesn't know the game says from muted
  stills who did what and who pays.
- **Show a choice through what it changes.** Film the real selection screen, then cut from each pick straight to that
  character's colors, attack and voice. No words needed. Tag the screen `kind: "choice"`: at most 2 s, with play
  right after it.
- **Characters speak.** With recorded voices in the game, each character gets a line where they are picked or
  strike, one at a time, at least 3 dB above music and effects. A scene with several players has a voice for each.

## Shot rules

- One idea per shot, already in motion on its first frame (trim the walk-up, the menu cursor and the fade-in).
- Never two shots of the same location or move in a row; alternate wide (a whole room, the arena) with close
  (the hero, a hit) so cuts read even when colours are similar.
- Action shots start just before the impact and end just after it. A dialogue box is allowed only when its line is
  the joke or the stakes, and only for as long as it takes to read.
- Show variety the inventory demands, even when it needs new entry points: a debug scene jump, a save, a seeded
  scenario. Getting there through real input is part of the capture, not of the cut.

## Capture

- Real build, real input. Prefer the game's own scenario or save entry so each take starts where the shot does,
  then drive it with key holds and taps (or touch). No mocked frames, no edited sprites.
- Determinism beats speed on a loaded host: replace the animation clock so each captured frame advances the game
  exactly one frame, and log every sound the game plays with that virtual time (`scripts/capture.mjs` does both).
  Playwright's own fake clock and element screenshots wait for real animation frames and stall or crash under a
  replaced clock; read the canvas with toDataURL in the same evaluate that drew it (JPEG is several times faster
  than PNG at 1280 wide). Use `--gpu` when the host has one: software WebGL ran 2-20 s a frame at load 60.
- Load the page once and enter each take from the game's own state (save, scene, scenario) instead of reloading;
  a heavy game can take minutes to boot on a busy host.
- Capture at the game's native resolution or an exact multiple of it; record 2–3× the footage the cut needs.
- Walk by waypoints read from the game's own layout, and stop a take the moment the hero stops moving (a wall)
  rather than film a hero walking in place; read any line a sign or bark opens on the way, then keep walking.
  Encounter and door zones trigger on overlap: aim the last waypoint into the zone, not at its edge.
- A battle autopilot reads the screen state each frame: advance dialogue, press on the game's NOW prompt, mash
  when a counter shows, and take each turn's scripted move; it plays any boss for as long as the take needs.
- Render the game's music and effects offline when they are synthesized (an OfflineAudioContext driven by the
  same scheduler) so a busy host cannot glitch them.

## Framing

- Every crop is the output aspect (16:9) and is scaled uniformly. For pixel art use nearest-neighbour and prefer
  whole multiples of the native pixel (a 320×180 window of a 320×240 game is exactly 4× at 1280×720).
- A 4:3 game fills the 16:9 frame by choosing which 180 rows of 240 to show per shot; pan across the slack for
  movement, and punch in (a tighter crop on a cut) on hits. Never letterbox, pillarbox or stretch.
- Crop HUD or menus out when the action reads without them; keep them when the number or the choice is the point.

## Sound

- One music bed from the game's own tracks, unbroken under the cuts (`assemble.py` lays it),
  loudness-normalised to -16 LUFS so a phone plays it at the level of other trailers.
- The game's own effects layered at the frames they happened, a little under the music on world shots and on top
  in action. A hit with no sound reads as a glitch.

## Self-check and look

`selfcheck.py` fails a cut with too few shots, a shot over 4 s, an average over 2.5 s, an inventory item never
shown, action under 35% of the runtime, an arc out of order (story shots with premise lines first, then the key
moment, stages that never fall, the death with its closing line last) or an overlay over its word limit, a hard cut the
scene detector cannot see, or a frozen (0.8 s) or black stretch. The report lists dissolves for visual
inspection. Then look: the contact sheet has one still per shot
in order; read it and at least one frame every two seconds of the video, and watch it through with sound. Every
location and every battle in the inventory must be visible in those stills.
