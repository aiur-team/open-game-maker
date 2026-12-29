# Music: states, transitions, stingers

## Pick one track per state

List the game's music states first: title, explore (per biome or area), combat, combat-high, boss, victory, defeat,
pause. Search each with the direction plus the situation and read `game_fit` on the card:

```sh
gm assets search --kind audio/music --mood tense --genre chiptune combat
gm assets info <id> --json   # tempo_bpm, meter, key, loop_points, loopable, cuts, game_fit, rights
```

Prefer tracks with `loopable: true` or `loop_points`, and states that share `tempo_bpm` and key (often one composer's
pack), so transitions are musical. A track with `cuts` gives you its own stinger and short loop.

## Switch at the bar line

The SDK plays one state track at a time; `GmAudio.music(nextId, { fade })` crossfades. Make the switch land on a bar:

```ts
const bar = (60 / card.tempo_bpm) * (card.meter ?? 4);       // seconds per bar
const startedAt = musicStartedAt;                             // audio.context.currentTime when music() was called
const elapsed = audio.context.currentTime - startedAt;
const waitS = bar - (elapsed % bar);                          // time to the next bar line
pending = { id: nextId, at: audio.context.currentTime + waitS }; // checked each frame; call music() when reached
```

Beat trackers often report half or double tempo: check `tempo_alternatives` and listen once. When the card has no
`tempo_bpm`, crossfade without quantising.

| Change | When | Fade |
|---|---|---|
| Explore to combat | next beat or bar (under ~0.5 s) | 0.3–0.5 s, the threat must be heard at once |
| Combat to explore | after 3–5 s with no enemy engaged (hysteresis), then the next bar | 2–4 s |
| Into boss | on the boss reveal, with a stinger | 0.5 s |
| Victory or defeat | immediately; the stinger replaces the bed | stop bed with 0.3 s fade |
| Pause | instantly to the pause track, or duck × 0.3 | 0.2 s |

Never restart the same state's track when the state re-enters within ~10 s; `music()` with the current id is a no-op.

## Something in the game on the beat

Read the audio clock, never a sum of frame times: that drifts away from the music within a minute.

```ts
const ctx = audio.context;
const heard = ctx.currentTime - startedAt - (ctx.outputLatency || ctx.baseLatency || 0); // what the ear hears now
const beatS = 60 / card.tempo_bpm;
const beat = Math.floor(heard / beatS);          // which beat it is
const untilNext = beatS - (heard % beatS);       // seconds to the next one
```

- Use it for what is seen or heard: a pulse, a cue. The simulation runs on ticks: give a rule on the beat a tempo in ticks and start
  the music with it, or two seats in a room disagree.
- Judge a press by when it was made, not by the frame in which it was read, and let the player shift the
  timing. Wireless headphones are late by far more than `outputLatency` says.
- After a pause or a lost tab, measure `startedAt` again.

(Idea: `audio-design` in gamedev-skills/awesome-gamedev-agent-skills@184b72be, Apache-2.0, Copyright 2026 Abhishek
Barali; licence and list of changes in `vendor/gamedev/`.)

## Loops

Pass the card's points: `GmAudio.music(id, { fade: 1.2, vol: 0.45, loop: [start_s, end_s] })`; the intro plays once
and later loops start at `start_s`. Listen to the seam: an MP3 loop without points can click on Safari. Note that
trailer capture refuses loop points today (a wanted capture fix), so a game that needs them gets its review clip
after that fix or from a capture build that omits them.

## Vertical layering

Layer stems (drums in at combo tier 2, strings at the boss's half health) with
`GmAudio.musicStems([{ id, gain, pan }, ...], { fade, vol, loop })`: the stems start together on the music bus, each with
its own gain and pan. The same list again does nothing. There is no live gain per stem: a changed list or gain
crossfades to a new set that starts from the beginning (from `loop[0]` once the intro has played), so change it where
the loop comes round. The iOS relay and handheld builds play only the first stem: put the full bed there.

Between those points, express intensity horizontally (combat and combat-high tracks of one piece, cut at the bar) and
with one-shot drum layers on hits (feedback-recipes.md). A `song.json` handle has no per-track gain: carry its layers as
separate songs swapped at the bar.

## Music as data

`song.json` (validated with `sdk.audio.songSchema`): `bpm` 40–240, `loopBars`, up to 16 tracks (synth, fm, membrane,
pluck, sampler with self-hosted samples), up to 2,048 notes. Good for chiptune or minimal scores where the packs have
nothing in the direction. Keep motifs short (2–4 bars) and memorable, in the rhythm of play (Koji Kondo's approach).

## Stingers

Use the track's own `cuts` with `role: stinger` first, then jingle packs (`kenney-music-jingles`). Keep stingers in
the bed's key when the card's `key_strength` is above 0.5. Play on the sfx bus with the bed ducked 6 dB for the
stinger's length (mix-levels.md).

## Offering music to the creator

At planning stage 1 the game gets music style options (`gm-new-game` planning). Each option is a 20–30 s excerpt cut
from the track's strongest section (use a card `cut-30` when present, else ffmpeg `-ss <s> -t 25` with 0.5 s fades),
sent with `gm decide --audio <id>=<file>`, about ten options per pick (preference `review-option-count`, which
supersedes older 3–4 counts). Ship your recommendation while the pick is open.
