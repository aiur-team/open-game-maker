# Frame timing and animation sources

Numbers behind the SKILL.md tables. Each is a default to tune against the game's own pack and the creator's eye, never
a pass/fail gate on its own.

## Units

Time is 60 Hz game ticks (1 tick = 16.7 ms), the unit of `gm-combat`'s frame data and of
`generate2dsprite/scripts/scale_frames.py --ticks`. Give every frame a whole number of ticks: a uniform 80 ms plays as
5, 5, 4, 5 ticks and stutters. Common holds: 4 ticks = 15 fps, 5 = 12 fps, 6 = 10 fps, 8 = 7.5 fps
(`generate2dsprite/references/animation-planning.md`).

A pack adapter's `SpriteActor` plays each action at one `fps` from its card (no per-frame durations): a hold there
is a runtime freeze (hit-stop) or a later start frame, not a sheet edit.

## Cycles

| Cycle | Frames | Per frame | Source |
|---|---|---|---|
| walk | 8 | 120 ms | Slynyrd Pixelblog 60, "Side View Run 'N Gun" (2026): walk and idle 120 ms, run, shoot, land and dust 60 ms |
| top-down walk / run | 4 / 8 | walk slower | Slynyrd Pixelblog 22: the walk reuses run frames minus full stride, at a slower playback |
| run | 8 | 60-83 ms | Slynyrd Pixelblog 60; `generate2dsprite` platformer preset (5 ticks) |
| a pack's own actions | the pack's count per direction | from the card's `fps` | the pack doc (Open-Games `docs/packs/<pack>.md`) |

A walk always has one foot down; a run has a flight frame. Frames `i` and `i + n/2` lead with opposite legs (name legs
NEAR and FAR, not left and right). A loop never plays backwards (no ping-pong walks) and its last frame flows into the
first without a second hold (`pixel_qa.py --onion` reports the seam).

**Sliding feet:** cycles per second = speed over the ground ÷ distance one cycle covers. Take that distance from the sheet (planted
foot, first to last frame of its contact) and set the fps from the speed, not the other way round. On a moving platform or a belt
count only the speed relative to it (idea from `character-animation` in ndragun92/gamedev-craft, MIT).

## Attacks and hits

- **Player attacks skip anticipation.** Fill the hitbox area on the first frame, bounce back past rest, then a small
  settle (Pedro Medeiros, [Simple Attack Animation](https://www.patreon.com/saint11/posts/simple-attack-6837623)).
  Anticipation belongs to enemy tells, where the player must react.
- **Enemy tells:** at least 28 ticks (about 467 ms) from `tell` to `hit`; players reacted 13-21 ticks after a readable
  cue (`animation-planning.md`). The tell is a silhouette change readable at phone size, not only a colour.
- **Pose to pose, effects carry speed.** Dead Cells animated attacks pose to pose and let VFX sell movement, impact and
  strength; its characters are about 50 px tall, rendered from simple 3D models without anti-aliasing, exported per
  frame with a normal map for a toon shader, and retimed by moving keys
  ([Vasseur, Game Developer 2018](https://www.gamedeveloper.com/production/art-design-deep-dive-using-a-3d-pipeline-for-2d-animation-in-i-dead-cells-i-)).
- **Stepped keys.** Guilty Gear Xrd turned off interpolation between 3D keys and deformed the mesh per key, because
  smooth in-betweens "looked more 3D"; full animation "didn't convey the sense that it was 2D"
  ([Motomura, GDC 2015](https://www.ggxrd.com/Motomura_Junya_GuiltyGearXrd.pdf)).
- **Smear frames** stand in for motion blur for one frame; in pixel art draw a solid arc, two colours at most, never an
  anti-aliased blur (Castlevania's whip is the classic example;
  [Lendenfeld, "Smearframes in Video Games", 2018](https://theses.fh-hagenberg.at/system/files/pdf/Lendenfeld18.pdf)).
- **Hit-stop on the sprite:** both attacker and victim freeze on their current frame; the victim shakes 1-2 px while
  frozen, the attacker does not (Smash hitlag, [SmashWiki](https://www.ssbwiki.com/Hitlag)). Durations and tiers are
  `gm-game-feel`'s; the sprite only stops advancing frames.
- **White flash** is a fill-tint on the existing sprite for its duration, never a separate white sheet; it keeps the
  silhouette and costs nothing.

## Checking timing

- `video2dsprite/scripts/retime.py` places impact and hold frames and suggests contact frames; its output stays
  `selected-needs-visual-review`.
- `video2dsprite/scripts/validate_animation.py` checks that durations, events, impact and hold times agree in a
  packaged clip.
- Record a clip in the game at 60 fps and step it frame by frame: count the ticks from input to the strike pose and
  from `tell` to `hit`, and compare them with `gm-combat`'s numbers.
