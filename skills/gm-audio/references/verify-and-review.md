# Verify and review sound

Nothing here proves audible output on a phone. It proves the cues exist, are in range and are wired; the creator's
ears (a review clip) and an operator's iPhone decide the rest. Report format and the `unchecked` list: `gm-verify`.

## 1. Cue metrics

In a browser test, run `renderCue(id)` for every packed cue and write a table to the workpad: id, `peakDb`, `rmsDb`.
Fail on `peakDb` at or above -1. Compare `rmsDb` within a category (all hits within ~3 dB of each other); a cue far
above its peers will dominate however its `vol` is set.

## 2. Director tests

Inject a fake audio object into the audio director (`createAudioDirector` takes its dependencies)
and test, with the game's own events:

- event to cue mapping, including every layer of a heavy hit and a finisher;
- retrigger cooldowns and per-cue instance caps (fire 20 hits in one tick: at most the cap play);
- ladder steps, the octave cap and the reset after the pause;
- duck targets and that overlapping reasons release only when the last one ends;
- determinism: the same scripted run gives the same simulation checksums with audio muted and on.

**Heard twice?** Log both with their time: the event the game sent, and the voice that started. Two events: the game reports the
hit twice. One event and two voices: the director. One voice: the second sound is in the file itself, or an echo.
(Idea: `audio` in ndragun92/gamedev-craft, MIT.)

## 3. Game checks

`gm run` (stills, timeline, clip) and `gm qa playtest` catch broken state but record no sound.

## 4. Review clip with game audio

`gm trailer <game> --script audio-review.json --out assets-local/review/<slug>/<round>/` captures the game's own sound
events and mixes them under the video as `trailer-landscape.mp4` (1280×720, 15–30 s, AAC). Script the moments the
ticket changed: a light and a heavy hit, a combo climbing a ladder, a pickup run, low health, a state change with its
music transition.

Capture refuses audio it cannot reproduce. Avoid in the captured path, or the run fails with
`unsupported captured audio`: scheduled samples (`at`), samples or synths on the music bus, stopping a sample,
`stop()`, `song()`, music loop points, music bus automation other than `setTargetAtTime` at the current time, and
changing settings mid-capture.

Then check the file:

```sh
ffprobe -v error -show_entries stream=codec_type,codec_name -of csv=p=0 trailer-landscape.mp4   # video,h264 + audio,aac
ffmpeg -nostats -i trailer-landscape.mp4 -af ebur128=peak=true -f null - 2>&1 | tail -12          # I and Peak
ffmpeg -v error -i trailer-landscape.mp4 -af highpass=f=300 -t 30 phone-check.wav                 # listen: hits still punch?
```

Targets: -18 LUFS ±2 integrated, true peak ≤ -1 dBTP (mix-levels.md). For a phone-first round add
`--portrait`: the same capture and mix as `trailer-portrait.mp4` (720×1280, no frame record). Keep it in the review
directory; `gm trailer --check` fails a game's media with a second trailer beside the published one.

## 5. Creator picks

Sample options (music styles, SFX sets, voices) go out with `gm decide --audio <id>=<file>` per option, which decodes
each file with ffmpeg before upload. About ten options per pick (preference `review-option-count`), recommendation
first, each labelled by what the player hears in a few words. Equalise the options' loudness (`loudnorm=I=-16:TP=-1.5`)
so the louder one does not win by level. Ship the recommendation while the pick is open; record the answer in the
decision inventory (`gm decisions answer`).

## 6. Listening checklist (on the clip, then on a phone when an operator can)

- Every player action has a sound starting on its frame; the first heavy hit of a run is not late.
- Ten hits a second neither clip nor phase; a screen clear does not spike.
- Voice and announcer lines stay intelligible over the busiest moment.
- Ducks recover without audible pumping; stacked reasons release once.
- Music changes land on the bar; loops have no click at the seam.
- Mute and the volume sliders work; sound returns after a hidden tab or a phone call.
- Through the 300 Hz high-pass, hits still have weight.

Always list iPhone Safari and sound as `unchecked` unless an operator listened on that hardware.
