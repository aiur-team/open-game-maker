# Move frames

Frames are 1/60 s ticks of the SDK fixed clock. Count startup up to and excluding the first active frame (Street
Fighter counts the first active frame inside startup; say which you use in the tunable label).

## Player moves

| Move | Startup | Active | Recovery | Cancel opens | Notes |
|---|---|---|---|---|---|
| Light attack / jab | 3-7 f | 2-4 f | 8-14 f | on hit, or recovery frame 4-6 | Chains into itself 2-3 times, then a longer finisher recovery. |
| Heavy attack | 12-24 f | 3-6 f | 18-30 f | on hit only | Slow and committal; worth it through damage, reach or stagger. |
| Finisher (end of a chain) | 8-16 f | 3-6 f | 20-30 f | none | Feedback tier `finisher`. |
| Dodge / roll | 0-2 f | i-frames 8-14 f | 6-12 f | attack after i-frames end | Total 20-30 f. Dark Souls: 13 i-frames of 23-24 at 30 fps (double the counts for 60 fps if you copy its time). |
| Parry | 0-2 f | window 6-12 f | 15-25 f on whiff | on success, at once | Success: enemy stagger 40-60 f, heavy or finisher feedback. |
| Block | 0-3 f | held | 4-8 f | any | Blocked hit: light hit-stop, chip or no damage, pushback. |

A game's tuned values belong in its context doc (gm-core, Context docs), not here; one shipped arena's are in Open-Games
`docs/dusk-helm/CONTEXT.md`.

## Rules that make frame data feel right

- **Buffer presses, not holds.** Store the rising edge (gm-input) for 6-12 f; consume once. A held button never
  re-triggers an attack every frame.
- **Hit-stop freezes the move counters of both fighters.** Do not let recovery run during the stop, or heavy hits
  shorten their own punish window.
- **Hit once per swing.** Keep a set of targets hit by the current active window; clear it at the next startup.
- **Cancel priority.** Dodge and parry may cancel attack recovery earlier than another attack can (defence first).
  Never cancel startup into a different attack unless the scope asks for feints.
- **Frame advantage.** If the enemy's hurt state (hitstun) is longer than your recovery plus the next move's
  startup, the chain is guaranteed; make the last hit of a chain unsafe to stop infinite loops.
- **Long reach costs time.** Moves with more range get more startup or recovery (critpoints, "Frame data patterns").
- **i-frames vs. the threat.** A dodge must outlast the active frames of the attack it is meant to beat, with 2-3 f
  of slack on phones.
- **Hurt and get-up.** Player hurt state 12-24 f, then i-frames: 0.5-1.5 s after a normal hit (Hollow Knight about
  1.3 s), with a 4-8 Hz flicker. After a knockdown, the get-up is invulnerable until the player can act.

## Sources

- Masahiro Sakurai, "Thinking About Hitstop" (Famitsu 490, Source Gaming translation): both fighters freeze.
- critpoints.net, "Frame Data Patterns that ALL Game Designers Should Know" (2023): frame traps, reach vs. startup.
- Dark Souls 3 roll frame counts: Fextralife community frame tests (13 i-frames light and medium roll at 30 fps).
- Hollow Knight post-damage invulnerability about 1.3 s, 1.75 s with Stalwart Shell (Hollow Knight wiki).
- Smash buffer: 10 frames (community frame data).
