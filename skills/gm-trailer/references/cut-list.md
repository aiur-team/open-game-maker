# Cut list

`cut.json` sits beside the trailer in `review/<ticket>/` and is the single source for `scripts/assemble.py` and
`scripts/selfcheck.py`. Paths are relative to the file. Raw takes and rendered audio are large: keep them out of git
(the host's `assets-local/review/<game>/trailer/` or a scratch folder) and point `src` there with a relative path.

```json
{
  "fps": 30,
  "size": [1280, 720],
  "inventory": {
    "location": ["bedrooms", "kitchen", "town", "hill", "cave", "inner door"],
    "move": ["slash", "psi fire", "psi ice", "enemy attack", "party heal"],
    "boss": ["bugon", "lygon"]
  },
  "music": [
    { "file": "../../public/music/outside.wav", "bpm": 108, "start": 0, "beats": 16, "phrase_beats": 16 },
    { "file": "../../public/music/battle.wav", "bpm": 152, "start": 3.158, "beats": 32, "gain": 0.9, "crossfade_beats": 1 }
  ],
  "overlay_font": "fonts/game.ttf",
  "shots": [
    {
      "id": "storm-roll",
      "purpose": "Psi powers hit every enemy at once",
      "src": "takes/storm",
      "in": 1.2,
      "beats": 4,
      "crop": [0, 90, 960, 540],
      "crop_to": [0, 120, 960, 540],
      "scale": "nearest",
      "tags": { "kind": "action", "stage": 1, "location": "bedrooms" },
      "overlay": "Psi powers",
      "cues": [{ "t": 0.4, "file": "audio/sfx.wav", "from": 12.1, "len": 1.5, "gain": 0.8 }]
    }
  ],
  "targets": { "min_shots": 12 }
}
```

- **inventory**: every key is a tag name; each listed item must appear in some shot's `tags` under that key, or
  the self-check fails. Fill it from the game, not from what was easy to capture.
- **music** uses one track from the game's soundtrack by default: a complete song file inside the game (not under
  `review/`), or one from elsewhere with `"library": "<pack or library>"` beside `file`. A clip, or a file exactly as
  long as the video, is refused: that is a finished soundtrack. `start` selects the first downbeat in seconds.
  `beats` sets the segment's length at its `bpm`. Shots consume those beats and round cuts to the nearest frame.
  For one planned change, add a second track with `crossfade_beats` of at least 1, measured at the slower of the
  two tempos. The first track must last a whole phrase before the change (`phrase_beats` defaults to 16) and
  have enough source audio after that boundary for the overlap. The second track starts on its own downbeat at
  the change. Its beats set the cut grid from there.
- **once** (optional): tag names whose values may show in one shot only, e.g. `["effect"]` with
  `"tags": {"effect": "thunderstorm"}`. Use it for attacks and finishers.
- **shots**: `purpose` says what a stranger knows after the shot; every shot has its own. `src` is a folder of frames named `f00000.png…` (or `.jpg`) at `fps`, or a video file; `in` is where the shot
  starts in it. `beats` sets its length at the current segment's tempo. `crop` is `[x, y, w, h]` in source pixels
  and must be the output's aspect; `crop_to` pans to a second position of the same size across the shot. Punch in
  by cutting to a tighter crop, not by zooming. `scale` is `nearest` (pixel art, default) or `smooth`.
- **transition_frames**: optional whole frames on a shot after the first, e.g. `"transition_frames": 15`. A positive number dissolves from the
  preceding shot beginning at this shot's beat; zero or omission is a hard cut. A dissolve is at least two frames and shorter than
  this shot, and the preceding source must have that many extra frames after its scheduled end. The assembler refuses
  short source takes. The edit keeps the same length, beat times, audio and shot start times in both aspects; the
  incoming image is fully visible after the dissolve. The self-check's cut detector evaluates hard cuts only and
  reports dissolve timestamps for mandatory visual inspection.
- **tags**: `kind` is one of `story`, `key`, `world`, `action`, `boss`, `reveal`, `choice`, `death`; `stage` is a number;
  the other keys match the inventory. `action` and `boss` shots count as action time. The self-check holds the cut
  to Kevin's arc (preference `trailer-arc`): it opens on `story` shots (the game's intro scenes, each with a premise
  line), then the `key` moment, then shots whose `stage` never falls and covers at least two stages, and it ends on
  the player's `death` with the closing line.
- **overlay** is text drawn over the shot's lower third: a premise line on `story` shots and the closing line on the
  last shot (up to 6 words), a 1–2 word feature name elsewhere. `overlay_font` (optional) is the game's font file;
  without it the system sans is used.
- **cues** are the game's own sound effects, `t` seconds after the shot's in-point. `from`/`len` cut one effect
  out of a longer file; the song itself or a video clip is refused. Use cues from the effects bus, so they land on the frame that made them. Assembly mixes
  them on a separate stem and ducks the bed under them.
- **targets** (optional) override the self-check's defaults: `min_shots` 12, `max_average` 2.5 s, `max_shot` 4 s,
  `min_action_share` 0.35, `max_frozen` 0.8 s, `min_cuts_seen` 0.8. The overlay word limits are fixed.

Assembly writes a `.music.json` record with the MP4's SHA-256, each song's SHA-256, source offset and time span,
and any crossfade. `gm trailer --check` looks the song up by that hash in the game's lock and files, or in `--song`. Keep it beside the MP4 for `selfcheck.py` and `gm trailer --check`. Reassemble after an edit so
the record covers the delivered video.

Assembly also writes the frame record (`.frames.json`, one scene per shot) for `gm trailer --check`: `story` shots
are recorded as the game's intro, outside play, and every drawn overlay is recorded with its scene. The check allows
frames outside play only in story scenes that open the trailer, carry their line and fill at most half of it.
