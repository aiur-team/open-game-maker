# Mix levels, ducking and loudness

Starting numbers for a phone-first web game on the SDK graph. Tune by listening to the review clip; record the final
values in the game's audio design data, never as literals scattered through code.

## What the build already did

`gm build assets` encodes every audio asset to MP3 with `loudnorm=I=-16:TP=-1.5`
(`packages/gm-cli/src/commands/build/assets/audio.ts`). Every file therefore arrives at about the same loudness: a
footstep and a boss theme both measure -16 LUFS. Relative level is your job, through bus gains and each cue's `vol`.
Clips shorter than 0.4 s have no integrated loudness (the card's `loudness_lufs` is null); judge them by `peak_dbfs`
and by ear.

## Bus defaults (`packages/sdk/src/audio/context.ts`)

| Bus | Gain | dB | Holds |
|---|---|---|---|
| voice | 1.0 | 0 | announcer, character lines |
| sfx | 0.8 | -1.9 | hits, pickups, UI, footsteps, stingers |
| amb | 0.6 | -4.4 | beds and random one-shots |
| music | 0.45 | -6.9 | the state track (`GmAudio.music`) and `song()` |

The host's sound and music sliders sit above these (`applySettings`), so never use bus gains as the player's volume.

## Per-cue `vol` starting points (sfx bus unless noted)

| Category | vol | dB | Note |
|---|---|---|---|
| Player's own hit landing, finisher | 1.0 | 0 | the loudest gameplay event; the low layer adds weight, not level |
| Player taking damage | 0.9 | -1 | must never be masked: no other cue above it in the same 100 ms |
| Enemy death, explosion | 0.8 | -2 | cap instances (3) so a screen clear does not clip |
| Stinger (win, level up, boss) | 0.8 | -2 | on the sfx bus: trailer capture refuses samples on the music bus |
| Pickup, coin, gem | 0.5 | -6 | pitch ladder notes, see feedback-recipes.md |
| UI tap, confirm, back | 0.35–0.5 | -9 to -6 | short (< 80 ms), bright, no low end |
| Footsteps, cloth, small foley | 0.25–0.35 | -12 to -9 | 4–6 sample pool, pitch 0.05 |
| Ambience bed (amb bus) | 0.4–0.6 | -8 to -4 | loop 10–30 s |
| Ambience one-shots (amb bus) | 0.2–0.4 | -14 to -8 | torch crackle, birds, drips; random 2–8 s apart |

## Ducking and dips

The SDK has no compressor bus; duck with the music bus gain. `setTargetAtTime(target, now, tau)` reaches ~98% of the
target after 4 tau, so `tau = ms / 4000`. Use only that call, at the current time, on `audio.buses.music.gain`:
trailer capture refuses any other automation or a future start time.

| Trigger | Music target | Down | Back | Why |
|---|---|---|---|---|
| Voice or announcer line | × 0.5 (-6 dB) | 150 ms | 400–600 ms | intelligibility |
| Heavy hit, finisher, wind-up | × 0.7 (-3 dB) | 30 ms | 250–400 ms | makes room for the low layer; see feedback-recipes.md |
| Stinger | × 0.5 (-6 dB) | 50 ms | stinger length + 300 ms | the stinger replaces the bed |
| Low health | × 0.5 | 400 ms | 800 ms after recovery | the heartbeat takes the space |
| Pause menu | × 0.3 (-10 dB) | 200 ms | 400 ms | or switch to a pause track |

Ducks stack by taking the lowest active target, never by multiplying: keep a set of active reasons and set the
minimum. Release only when the last reason ends, or the music pumps.

## Loudness of the whole mix

Measure the review clip, not single cues:

```sh
ffmpeg -nostats -i trailer-landscape.mp4 -af ebur128=peak=true -f null - 2>&1 | tail -12
```

Read `I:` (integrated, LUFS) and `Peak:` (true peak, dBFS). Target for a phone game: **-18 LUFS ±2 integrated, true
peak at or below -1 dBTP** (Sony ASWG-R001 portable; consoles use -24 ±2, which is too quiet for phones; music-streaming
targets such as -14 are not game targets). A clip louder than -16 or with peaks above -1 means a cue is too hot or
too many instances stack; quieter than -20 means the buses are too low for a phone speaker in a noisy room.

## Phone speakers

iPhone and most phone speakers roll off below roughly 200–300 Hz and give little below 100 Hz. Mix for them:

- Every low layer needs harmonics in 150–700 Hz (a saturated or triangle-wave thump, a wood or body impact) so the ear
  infers the missing fundamental. A pure 60 Hz sine is silent on the phone and only adds peak level.
- The story of the mix lives in 300 Hz–5 kHz: the event the player caused should have a clear transient there.
- Check a clip through a high-pass at 300 Hz (`ffmpeg -i clip.mp4 -af highpass=f=300 phone.wav`) and listen: if the hit
  loses its punch, add harmonics to the low layer.

Sources: [ASWG-R001](http://gameaudiopodcast.com/ASWG-R001.pdf),
[RTW loudness standards](https://www.rtw.com/en/blog/worldwide-loudness-delivery-standards.html),
[Oliver Smith, mobile game audio](https://www.oliversmithsound.com/blog/how-to-make-your-mobile-game-sound-better),
[LANDR, bass on phone speakers](https://blog.landr.com/make-bass-audible-phone-speakers/).
