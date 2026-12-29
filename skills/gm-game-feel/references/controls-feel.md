# Controls feel

Frames are 1/60 s ticks. Design units are tiles and seconds; derive engine constants from them (jump gravity and
launch speed from height and time to apex), never guess independent physics numbers.

## Horizontal movement (side, top-down and isometric)

| Knob | Precise / snappy | Standard | Weighty | Notes |
|---|---|---|---|---|
| Time to top speed from standstill | 0-3 f | 5-8 f | 10-20 f | Celeste: 90 px/s at 1000 px/s^2, about 5-6 f. Hollow Knight is effectively instant. |
| Time to stop on release | 0-3 f | 4-8 f | 8-16 f | Shorter than the acceleration time reads as control; longer reads as ice. |
| Turn (input against velocity) | instant | decel x 1.5-2 | decel x 1 | A turn boost removes "sliding past" without making the run snappier. |
| Air control | 0.8-1 | 0.65 (Celeste `AirMult`) | 0.3-0.5 | Multiplies ground acceleration while airborne. |
| Speed cap reduction | | 400 px/s^2 (Celeste `RunReduce`) | | Above the cap (after a dash), bleed speed slowly instead of snapping. |

Top-down and isometric: normalise diagonal input, keep the stick's magnitude (analog walk), and apply the radial
deadzone in gm-input before acceleration. Face the input direction at once even while velocity is still turning, so
attacks go where the player pointed.

## Jump arc

| Knob | Range | Notes |
|---|---|---|
| Time to apex | 0.30-0.40 s | Shorter is snappier. |
| Fall gravity multiplier | 1.5-2.0 | Fast falls read as weight. |
| Apex hang | half gravity while abs(vy) < about 40 px/s | Celeste `HalfGravThreshold 40` with jump held. |
| Max fall speed | about 1.5-2 x launch speed | Celeste: 160 px/s, fast-fall 240. Clamp to stop tunnelling. |
| Variable height | cut vy to 0.4-0.6 on release while rising, once | Celeste holds launch speed for up to `VarJumpTime` 0.2 s while held; the release cut is the simpler equivalent. |
| Horizontal jump boost | small (Celeste `JumpHBoost 40`) | Only in the input direction. |

## Forgiveness windows (bias toward the player)

| Window | Range | Notes |
|---|---|---|
| Coyote time | 5-8 f (80-130 ms) | Celeste `JumpGraceTime 0.1`. Cancel it once a jump is used. |
| Jump buffer | 6-9 f (100-150 ms) | A press, not a hold: buffer on the rising edge only, or holding jump auto-bounces. Smash buffers 10 f. |
| Attack and dodge buffer | 6-12 f (100-200 ms) | Same rule; consumed once (gm-combat). |
| Corner correction | 2-4 px at 320 px wide | Nudge the body around a ceiling or ledge corner it would clip by a few pixels. |
| Touch input | upper end of each range | On-screen buttons have no travel; give phones the forgiving end. |

## The ground has to agree with the picture

- **False footholds:** compare the edge the player sees with the edge that carries, in both directions. A ledge that looks solid
  and lets go, and an invisible one that holds, both read as bad controls.
- **Slopes:** a slope carries when `normal · up ≥ cos(steepest angle)`. Stepping up and snapping to the ground must not
  climb a slope that this rule has refused.
- **Riders:** draw the platform, the rider and the camera from the same moment between two steps, or the rider trembles.

## Tuning order

Feel in a context room with real gaps and ceilings, never in empty space (Swink). Tune in this order and keep or
revert each change before the next: time to apex and height, fall multiplier, ground acceleration and stop, turn,
air control, then forgiveness windows. A precise game may tighten windows; a casual all-ages game keeps the forgiving end.

## Sources

- The ground checks: ideas from `movement` in ndragun92/gamedev-craft@3657dd66 (MIT, Copyright (c) 2026 Nemanja Dragun; [licence](../../gm-core/references/licenses/gamedev-craft.txt)).

- Celeste `Source/Player/Player.cs` (NoelFB/Celeste, MIT code): `MaxRun 90`, `RunAccel 1000`, `RunReduce 400`,
  `AirMult 0.65`, `Gravity 900`, `MaxFall 160`, `HalfGravThreshold 40`, `JumpSpeed -105`, `JumpHBoost 40`,
  `VarJumpTime 0.2`, `JumpGraceTime 0.1`. Celeste's jump buffer lives in its unpublished input code; 80 ms is a
  commonly quoted value, not verified.
- Maddy Thorson, Celeste game-feel thread (2020-03-13): coyote time, jump buffering, half gravity at the peak,
  corner correction; "everything is fudged a tiny bit in the player's favor".
- Steve Swink, *Game Feel* (2008): test in context; response within about 100 ms.
- Martin Pittman, "Building a Better Jump" (GDC 2016): derive gravity and speed from height and distance to peak.
