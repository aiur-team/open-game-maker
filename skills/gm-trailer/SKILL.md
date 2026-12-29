---
name: gm-trailer
description: Load for any game trailer ticket or refresh, and for a short title card or motion graphic rendered locally. Turns a game's own content into an exciting, varied gameplay trailer - inventory, shot list, scripted real-gameplay capture, cuts paced to the game's music, camera framing without stretching - and self-checks variety, pace and dead frames before anyone sees it.
---

# Game trailer

The format is fixed elsewhere: one `public/media/trailer-landscape.mp4`, 16:9 at 1280×720, 15–30 s, gameplay only
(no title or end cards, and no menus except a choice that shapes the play, such as picking a character; the arc's premise scenes and text overlays below are the exception), H.264 Main 4.1, AAC, faststart, with its frame record
([gm-new-game/references/game-media.md](../gm-new-game/references/game-media.md); `gm trailer --check`
enforces it). This skill is what makes it worth watching. A trailer that passes the format gate can still be flat:
four long snippets, no hook, menus-length pauses, cuts that ignore the music and half the game missing (one rejected
round: four shots averaging 3.5 s, "left out" list longer than the shot list). Craft and examples:
[`references/direction.md`](references/direction.md); the cut list format: [`references/cut-list.md`](references/cut-list.md);
a title card or motion graphic on its own: [`references/title-cards.md`](references/title-cards.md).

Before filing or starting a trailer ticket, check the published game, `design/MEDIA.md`, the decision inventory and
merged media PRs. If Kevin supplied or approved the trailer, keep showing that cut. Start a replacement only on his
new explicit request. Record the existing trailer's path, full head and SHA-256 in the decision inventory and keep
its original bytes retrievable. Record the replacement separately with Kevin's request and approval. The same rule
applies to his logos and images. See [approved state and media](../gm-core/references/decision-inventory.md#approved-state-and-media).

## The arc

Kevin's standard for every trailer (2026-12-17: "as a standard, i think trailers should have an arc"; preference
`trailer-arc`):

1. **Premise.** Read the game's intro story and retell it in a few very short lines of text over the intro's own
   scenes.
2. **Key moment.** The game's signature action (House of Loki: the dice roll).
3. **Rising stages.** Progression, not one run: from a calm first stage to the hardest bosses, each step more
   intense, covering the full range of gameplay.
4. **Death and closing line.** End on the player dying in the chaos, with a short closing line (his example: "How
   long will you survive?").
5. **Feature overlays.** Short 1–2 word overlays naming features as they appear (his example: "Power ups").

Game-specific lines and camera rules live on the game's trailer ticket, not here.

## Steps

1. **Inventory first.** Read the game's design doc, flow diagram and source and list everything a player can see:
   every location or biome, how the player moves through them, each encounter or battle type, the abilities and
   attack animations (several, not one), bosses, characters and party members, and the signature moments (a
   transformation, a big clear, a reveal). This list is the `inventory` in the cut list, and every item must be shown.
2. **Shot list on the arc** (next section). Write each shot's `purpose` before filming: what a stranger knows after
   it. Two shots with one purpose means one of them goes; the self-check refuses a missing or repeated one. The rules
   for repeats, choices, cause and effect, and voices: [direction.md § Say one thing per shot](references/direction.md#say-one-thing-per-shot).
3. **One song under the whole picture sets the cuts.** Pick one complete song file from the game (or a library named
   in the cut list) and start it on a downbeat; never a copied soundtrack or a file joined from pieces. If it is
   shorter than the picture, pick a longer song or shorten the cut; it loops only at its own loop points. An authored
   cut list can change tracks once on a phrase boundary with a crossfade of at least one beat. Time shots to the bed
   (2–4 beats while exploring, 1–2 in action, 4 at a reveal). Keep the game's sound effects on their own stem at the
   frames they happened. Duck the bed by up to about 6 dB under effects with a 30 ms attack and 250 ms release.
4. **Capture real play, scripted.** Drive the real build with keyboard or touch input from the game's own entry points
   (scenarios, saves, debug scene entry); never mock a frame. `scripts/capture.mjs` loads the game once and advances
   it one frame per step (smooth footage on a loaded host), reads the canvas each frame and logs sound cues by frame.
   Scenes keep effects and voices, never music (title and menu music too): log every cue with its bus. When a build
   cannot separate them the capture stops; fix the build, never record the mix. Write the shots module that plays each
   take. Record more than you need and pick the liveliest window of each take. Pin the quality tier and turn the frame
   governors off (HD-2D `budget: false`; Effekseer: gm-vfx `references/effekseer.md`): a stepped capture reads as slow
   frames and they switch effects off mid-shot.
5. **Frame like a camera.** Every crop is 16:9 and scaled uniformly (nearest-neighbour for pixel art), never
   stretched. Use the game's own camera moves (scrolling, follow, shake) and add pans across the frame and punch-ins
   on impacts; a HUD or menu panel may be cropped out when the action reads without it.
6. **Assemble and self-check.** From the game directory, with the cut list in `review/<ticket>/cut.json`:

   ```sh
   python3 -I .claude/skills/gm-trailer/scripts/assemble.py review/<ticket>/cut.json --out review/<ticket>/trailer-landscape.mp4
   python3 -I .claude/skills/gm-trailer/scripts/selfcheck.py review/<ticket>/cut.json review/<ticket>/trailer-landscape.mp4
   ```

   Fix every FAIL (too few shots, a shot over 4 s, average over 2.5 s, an inventory item missing, a purpose or a `once` tag
   repeated, too little action, a cut that changes nothing, frozen or black frames, or a break in the music). Both checkers listen to the finished
   file: they find where in the song each moment comes from and fail with the time when it jumps, another song plays
   or the sound drops out, or when too little could be matched. Keep `trailer-landscape.music.json` (and a
   `.song.m4a`, when written) beside the MP4: it names the song by sha256.
7. **Look and listen before posting.** Read the contact sheet the self-check writes (one still per shot) and
   sampled frames across the whole video; confirm each location and battle appears, nothing is stretched or
   covered, the hits land on the beat and the mix is clean. Use `selfcheck.py` for an authored review cut.
   Use `gm trailer --check` for a delivery with a matching gameplay frame record. The authored assembler
   writes the music record, so a shipped cut also needs verified gameplay frame provenance. Post it phone-first,
   as step 8 says (`gm trailer --portrait` captures a 9:16 phone review cut to a review directory).
8. **The first card is the finished cut, with sound** (preference `trailer-audio-after-cut`). Never ask about music
   or mix before he has watched it. Ask about audio only after that, and only when he raises it or the music check
   in step 6 fails.

## Other skills and tools
This skill's tools, preferred first: [external-resources.md § Video and trailers](../gm-core/references/external-resources.md#video-and-trailers).
Every skill: gm-core's [Load when… index](../gm-core/SKILL.md#load-when) (`gm skills search <words>`); every tool: [Other tools](../gm-core/SKILL.md#other-tools). This skill uses `gm trailer`; scripts: `scripts/assemble.py`, `scripts/capture.mjs`, `scripts/selfcheck.py`.
