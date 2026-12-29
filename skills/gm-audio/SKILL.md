---
name: gm-audio
description: Load for any ticket that adds or changes a game's sound, music, ambience or announcer (role:audio), and for the audio half of a hit, combo, pickup, low-health or trailer ticket. Covers sourcing from packs by direction, the SDK's one audio graph, layered hit sounds, ducking, pitch ladders, adaptive music and stingers, the mobile mix, iPhone limits and how to verify and review sound.
---

# Game Maker audio

Sound is half of game feel and players hear it before they see it (~50 ms against ~200 ms). An audio ticket is done
when every player action and game event has a cue that reads on a phone speaker, the music follows the game state,
nothing clips or piles up, and the creator has heard it (a review clip, never a meter reading).

## 1. Direction first, packs first

Read the game's audio direction before you search: `choices.audio` (`style`, `mood`, free text) and "Audio
direction" in the scope document. It is a direction, never pack ids: pull from every pack whose cards match. Turn it
into flags (`--genre <style> --mood <mood>`), widen one axis when results are thin, and read
`gm assets facets --kind audio` to see the moods, genres, instruments and `game_fit` situations that exist.

For each music slot, write a sound brief, then search at least five packs and sources. Label every option with its pack
and source. Check rights and preview with `gm assets info <id> --json` and listen before offering it; matching tags alone
do not prove fit. If playback is unavailable, record the exact audition as an unchecked post-deploy check.
Before a round, run `python3 -I scripts/py/audio/music_search_metrics.py --fit <situation>`: it ranks the brief against
the creator's recorded likes and dislikes (`docs/research/music-taste.json`) and shows the untagged packs the search
cannot see. Add each new verdict there as a label; never re-ask a slot his game has already answered.

- Search by kind and situation: `gm assets search --kind audio/music --mood tense --genre chiptune`, effects with
  words (`gm assets search impact wood --kind audio`). Prefer a row whose `search_notes` already says what you need.
- Read the card with `gm assets info <id>` before you use it: rights (an owned private-audience or no-redistribution card ships in a
  private game, [owned assets](https://github.com/its-everdred/open-game-maker/blob/main/preferences/owned-assets-private-use.json); never raise a licence card for it), `tempo_bpm`, `meter`, `key`, `loop_points`, `loopable`, `peak_dbfs` and `cuts` (a `stinger` or `loop`
  cut of the same piece). Then `gm assets use <id>`; `gm assets unused` finds leftovers.
- Generated cues: ZzFX for small UI, pickup, movement and impact sounds (section 4); `song.json` for music as data.
  Voices and announcer lines: `gm-voiceover`. Music the library lacks: ask the Executor (Pixabay intake is a host
  step), never download in a ticket.
- An audio file the game ships that you made (rendered, recorded, trimmed or mixed) gets a receipt from its final bytes:
  `gm assets audio-receipt <file> --origin <origin> --out <r.json>`, then `gm assets register <file> --receipt <r.json>`
  ([hand-built and audio receipts](../gm-assets/references/hand-built-receipt.md)). Cues made at runtime need none.

Call `GmAudio.preload(ids)` for assets needed before play begins. Plan the cue list before coding: one row per game event
with its layers, bus, level, variation and cooldown, written to the game's audio design data (for example `src/data/audio-design.ts`), so levels tune without touching code.

## 2. One graph, four buses

Create one audio instance with `sdk.audio.createAudio({ rng })` from `@gm/sdk/audio`, in one file (an audio
director the rest of the game calls with events). Pass a presentation RNG seeded from the game seed, never the
simulation's stream: cue variation must not move gameplay state, and a test must show the same checksums with audio
muted and on (an audio boundary test). Never construct another AudioContext, use engine audio managers,
or route around the SDK. Keep music, SFX, narration, AI conversation and recorded player voice separate in design, data
and privacy (spec v0.4). Route every cue through the `BusName` set `music|sfx|amb|voice`; defaults and the level
table are in [mix-levels.md](references/mix-levels.md). Apply host mute and volume with `GmAudio.applySettings()`.

The SDK's capture listeners call `GmAudio.unlock()` from the first `pointerup` or `touchend`, set the `audioSession`
playback type and start a silent buffer. Do not add another unlock path. Use `GmAudio.status()` when the game must show
that sound still needs a tap.

The audio director reads simulation events and never writes simulation state. Trigger sounds from the event that
caused them on the frame it happened (the contact frame of a hit, not the end of its hitstop).

## 3. Mix rules (numbers in mix-levels.md)

- **Voice is king, then the event the player caused, then music, then ambience.** Duck music under voice by 6 dB
  (gain × 0.5), attack 100–150 ms, release 400–600 ms: `audio.buses.music.gain.setTargetAtTime(target, now, ms/4000)`.
  Use only `setTargetAtTime` at the current time on the music bus: other automation and scheduled times break trailer
  capture.
- **Levels live in code.** `gm build assets` peak-normalises one-shot SFX to -1.5 dBFS (boost capped at 24 dB) and
  loudness-normalises music and voice to -16 LUFS, -1.5 dBTP, so pack loudness differences are gone; set each cue
  category's `vol` from the table.
- **Variation:** one-shots default to ±6% pitch variation; set `pitch` to tune it. Use `GmAudio.playOneOf()` with a pool
  of 3–5 sample ids for cues heard more than a few times a minute; it avoids repeating the previous selection. No pitch
  variation on voice or on a pitch-ladder note.
- **Limit voices:** at most 3–4 live instances of one cue and a 40–60 ms retrigger cooldown per cue id; at most ~24
  sounds at once. Stacked copies of one sample phase and get louder, which reads as a bug.
- **Policy per game:** "music quieter than SFX" and "no jump scares" are choices in the game's audio direction, not
  blanket rules for every genre (spec v0.4).
- **Mobile first:** phone speakers reproduce little below 200–300 Hz. A low layer must carry harmonics in 150–700 Hz
  or it vanishes on the device Kevin plays on (section 4).

## 4. Feedback cues

Recipes with numbers and code are in [feedback-recipes.md](references/feedback-recipes.md): two-layer hits (a low
punch plus a high crisp transient, both started on the contact frame), heavy-hit music dip, the music low-pass,
pitch ladders for combos and pickups (semitone steps along a scale, reset after a pause), combo drum layers, stingers,
low-health heartbeat, UI sounds and ambience (beds plus random one-shots such as torch crackle). Timing of hitstop,
shake, flashes and tells belongs to `gm-game-feel` and `gm-combat`; this skill owns the sound numbers and lines them up.

Use `GmAudio.zzfx()` for small cues. Start from [the preset sheet](references/zzfx-presets.md) and change one parameter
at a time; store the final number array beside the cue id.

## 5. Music

Details and code in [music.md](references/music.md).

- One track per game state (menu, explore, combat, boss, victory, defeat) picked by card `game_fit` and the direction.
  Start a packed loop with `GmAudio.music(id, { fade: 1.2, vol: 0.45 })`; switching ids crossfades.
- Switch tracks at the next bar line (from `tempo_bpm` and `meter`), play a stinger from the track's own `cuts` in its
  key, and duck the bed under it. For vertical layering, use `GmAudio.musicStems([{ id, gain, pan }, ...])`; stems share
  the music bus, loop points, fade and lifecycle. `GmAudio.musicBus.lowPass(hz)`, `duck(amount)` and `unduck()` control
  the complete bus; a trailer's audio has the ducks, not the filter. The host relay currently carries one loop, so relay playback uses
  the first stem.
- Music as data: validate `song.json` with `sdk.audio.songSchema`, then use `GmAudio.song()`. Pass
  `{ onBar(bar) {} }` as its second argument for 1-based bar numbers that wrap at `loopBars`; the returned handle only
  has `stop()`. The SDK owns Tone 15 and uses
  `getTransport()`; never use Tone's deprecated global Transport or create a second Tone context.
- Stop retained music and song handles when their state ends; `GmAudio.stop()` on a full reset, `GmAudio.dispose()`
  when the game instance is disposed.

## 6. iPhone and the web build

- Build-ready samples are MP3; never load an Ogg-only URL or bypass the asset manifest.
- Decoded audio is uncompressed: a stereo minute costs ~21–23 MB of memory (float32 at 44.1–48 kHz). Keep music loops 30–90 s, ambience
  beds 10–30 s, and at most two music tracks decoded at once.
- Packed music and voice use the asset cache's `stream` phase. Put large tracks in a `lazy:<group>` phase in
  `assets.lock.json` and set a per-group budget in `gm.manifest.json` as
  `{"assetBudgets":{"lazy":{"music":{"mobile":8388608,"desktop":16777216}}}}` (bytes). Stream-only groups may use up to
  32 MiB on mobile/low and 64 MiB on desktop; groups with preloaded assets stay capped at 1.5 MiB and 4 MiB. The build
  report shows the measured bytes and rejects values above those ceilings. Set `loadingMusic` in `gm.manifest.json`.
  A music card the creator picks in the editor is locked into `lazy:music-slots`, where the `music-slots` budget (else
  `music`) limits each song, not the group; play it by id when the manifest has it, and never preload it at boot.
- MP3 loops can click at the seam on Safari (encoder padding); the SDK tapers loop edges over 5 ms. Prefer the card's
  `loop_points` (`loop: [start, end]`) or a track whose card says `loopable: true`, and listen to the seam.
- When the host requests iOS audio fallback, enable `GmAudio.relay(true)`: samples and loops leave through the
  `audio.relay` bridge while local output is muted. Do not post bridge messages yourself. The host mirrors this graph
  on iPhone and iPad, so build nodes only with the context's `create*()` methods.

## 7. Verify and review

Full steps in [verify-and-review.md](references/verify-and-review.md).

1. Run `GmAudio.renderCue()` on every packed cue: `CueMetrics.peakDb` below -1 dBFS; compare `CueMetrics.rmsDb` so
   important events stand out without one cue dominating.
2. Unit-test the audio director: event to cue mapping, cooldowns, voice caps, ladder steps and resets, duck targets,
   and the muted-versus-on determinism check.
3. Run `gm run` and `gm qa playtest` for broken state; neither records sound.
4. Make the review clip with game audio: `gm trailer <game> --script <15–30 s script> --out <dir>` writes
   `trailer-landscape.mp4` (`--portrait`: `trailer-portrait.mp4`, 9:16, for phone review); measure it (ffmpeg
   `ebur128`): the mix sits at -18 LUFS ±2 integrated with true peak at or below -1 dBTP. Pick options go to the creator with `gm decide --audio <id>=<file>`, about ten per pick (preference
   `review-option-count`). Card titles name the game, slot and what the pick replaces (`gm-design-review`).
5. Meters and automation do not prove audible output. Always list iPhone Safari and sound as `unchecked` unless an
   operator actually listened on that hardware (`gm-verify` owns the report format).

## Reference

`vendor/gamedev/audio-design` for general mix and variation practice, `gm-phaser/references/audio-and-sound.md` only for engine
facts. The SDK graph wins when a vendor reference suggests a separate context, mixer, unlock path or asset loader.
Gameplay timing (hitstop frames, shake, flashes): `gm-game-feel`. Trailer cuts on the beat: `gm-trailer`.
A trailer's audio is asked about only after he has seen the finished cut (preference `trailer-audio-after-cut`).

## Other skills and tools
This skill's tools, preferred first: [external-resources.md § Audio](../gm-core/references/external-resources.md#audio).
Every skill: gm-core's [Load when… index](../gm-core/SKILL.md#load-when) (`gm skills search <words>`); every tool: [Other tools](../gm-core/SKILL.md#other-tools). This skill uses `gm assets audio-receipt`, `gm assets facets`, `gm assets info`, `gm assets search`, `gm assets unused`, `gm assets use`, `gm build assets`, `gm decide`, `gm qa playtest`, `gm run`, `gm trailer`.
