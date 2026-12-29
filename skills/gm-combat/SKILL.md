---
name: gm-combat
description: Load for any ticket that builds or tunes fighting - player attacks, combos, dodge or roll, block and parry, enemy attacks and AI pressure, damage, health, difficulty, waves, bosses - or a creator note such as "attacks feel slow", "that hit was unfair", "the boss is too hard", "enemies swarm me" or "make combat feel weighty".
---

# Combat

Combat is frame data plus fairness plus feedback. Write every move as frames, make every enemy attack readable before
it lands, bias close calls toward the player, and prove it by counting frames. Hit feedback (hit-stop, flash, shake,
sound layers) and movement feel are in `gm-game-feel`; the scope still owns which moves, enemies and rules exist.
Ideas to suggest for them: `gm skills search --kind mechanic role:combat <words>`.

## Translate the note first

| Creator words | First suspects | Detail |
|---|---|---|
| attacks feel slow, unresponsive | startup frames, recovery before the cancel window, no input buffer | [move frames](references/move-frames.md) |
| button mashing, no rhythm | no recovery cost, cancels from every frame, hit-stop too short to read | [move frames](references/move-frames.md) |
| that hit was unfair, could not react | wind-up under reaction time, tell not visible at phone size, hurtbox bigger than the sprite | [encounters](references/encounters.md), [player bias](references/player-bias.md) |
| enemies swarm me, chaos | no attack tokens, no wave breather | [encounters](references/encounters.md) |
| dodge or block does not work | i-frames shorter than the active window, buffer drops the press during hit-stop | [move frames](references/move-frames.md) |
| too hard, keeps dying | windows, last-ditch protection, adaptive difficulty (a creator decision) | [player bias](references/player-bias.md) |
| hits feel weak | feedback tier, contact frame | `gm-game-feel` |

## Moves are frame data

Every attack, dodge and enemy strike is `startup`, `active`, `recovery` in 1/60 s ticks, plus a cancel window and a
buffer. Fetch `gm docs pattern attack-phases` for the state machine and its ranges:

- Hitboxes exist only on active frames; each swing damages a target once.
- A press during startup, recovery or hit-stop is buffered (6-12 frames) and consumed once at the first legal frame.
- Cancels open on hit confirm or after a recovery frame you choose; dodge cancels earlier than attack-into-attack.
- Hit-stop pauses the move's frame counter for both fighters, so windows never shrink under a heavy hit.
- Light moves are fast and safe, heavy moves slow and committal. If a heavy hit costs nothing, it replaces the light.

## Enemy attacks are telegraphed

- Wind-up (enemy startup) has a floor for every attack the player must react to. The frames per threat, and the two
  exceptions, are in [encounters](references/encounters.md#telegraphs). A faster-looking attack gets a louder, more
  distinct tell, never a shorter wind-up than that floor.
- Tell on two channels at least: a held anticipation pose, plus a glint, ground decal or sound cue. It must read at
  390x844 (gm-verify).
- Limit how many enemies may attack at once with tokens (`gm docs pattern attack-tokens`); the rest circle, approach
  or reposition.
- Enemies recover after big attacks long enough for the player to punish (the punish window is the design).

## Defence and getting hit

Fetch `gm docs pattern hurt-iframes` for the hurt state, i-frames, flicker and knockback:

- Dodge i-frames cover the active frames of the attacks it is meant to beat (Dark Souls rolls: 13 of 23-24 frames
  at 30 fps, about 0.43 s). Parry windows are short (6-12 frames) and pay off big (stagger, heavy feedback tier).
- After damage: knockback along the hit direction, a short hurt state, then i-frames (Hollow Knight about 1.3 s)
  with a visible flicker, so one mistake never becomes a combo to death.
- The player's hurtbox is smaller than the sprite and the player's weapon hitbox a little larger
  ([player bias](references/player-bias.md)). Enemies get no such help.

## Animation and timing

- Frame data drives the animation, not the reverse: startup ends on the clip's contact frame, recovery covers the
  follow-through. Mapping sheets onto frame data is gm-sprite-animation ("Sync frames to frame data"); 3D clips use
  the `contact-frame` card (`gm docs pattern contact-frame`).
- A one-shot clip (swing, punch, hit) plays once and holds; slow clips with a rate for big creatures; crossfade about
  0.3 s between moves.
- Damage, feedback and sound fire on the contact frame, never on button press. Targets react the same frame.
- Player attacks show the strike within their few startup frames; enemy attacks keep their full tell. A rendered
  swing is one continuous arc (gm-sprite-forge `references/rig-motion.md`, "Hand-keyed attacks").

## Player-favouring bias and difficulty

Close calls go the player's way: buffer windows, generous hitboxes, enemies that miss their first shot, attack
tokens ([player bias](references/player-bias.md)). Health bias and adaptive difficulty are gm-progression cards:
`gm docs pattern last-stand-grace` (last sliver lasts longer, no one-shot from high health) and
`gm docs pattern adaptive-assist` (bounded, eases after repeated failure). Keep every bias seeded and deterministic
and only in player-versus-world play; player-versus-player stays symmetric. Hidden adaptive difficulty and any change
a player would notice are creator decisions: add them to the decision inventory and raise them with
`gm decisions raise <id>`, shipping the gentle default meanwhile.

## Pacing

Fights breathe: tension, wave, breather (`gm docs pattern wave-director`). Upgrades arrive on the spot or as a pick
of three (`gm docs pattern draft-offer`); a push-your-luck resource is `gm docs pattern heat-meter`. Telegraph and
crowd rules: [encounters](references/encounters.md). Controls are host-drawn: declare attack, dodge and special in
`inputs.controls` per gm-input (preference `controller-layer`), and never move pause or menu for a combat HUD
(preference `preserve-functional-controls`).

## Tunables and the editor

All frame data, windows, damage and AI timings live in `src/tunables.ts` and become one editor panel per system
(gm-editor-tuning). Store seconds or frames consistently and label units. One working example: Open-Games
`games/dusk-helm/src/tunables.ts` and `features/arena/tuning.ts` (its tuned values are in `docs/dusk-helm/CONTEXT.md`).

## Verify by frames

1. `gm test`: card tests and game tests on the fixed clock: buffered press fires at the first legal frame, one hit
   per swing, i-frames block, tokens cap attackers.
2. Expose `attackPhase`, `phaseFrame`, `iFrames`, `tokensInUse`, `hp` (and `feel.probes()` for `hitStop`) from the
   instance's `probes()`, then `gm run --frame bare --viewport phone --scenario <encounter> --inputs inputs.json --probe-trace 6s`:
   `probe-trace.csv` has one row per tick, so the frame data is a count of rows per `attackPhase` value, the
   i-frame window is the rows with `iFrames` above 0, and `tokensInUse` never exceeds the cap. Compare them with
   the tunables.
3. `gm run --inputs inputs.json --record 6s --record-fps 60` and a `--timeline` at 1/60 s steps across one exchange:
   check the counted phases read on screen. `gm qa playtest <game> --scenario <encounter> --probe feel` adds
   hit-stop windows and input latency under real input.
4. A gm-qa journey that fights one encounter on phone touch and one on keys, with a `look` question ("Could you see
   the attack coming before it hit?"), plus `gm qa playtest <game> --all-modes`.
5. Report a frame-data table (move, startup, active, recovery, cancel, i-frames) measured from the run, beside the
   tunables. Hand creator-facing changes over as a round with a clip (gm-design-review).

## References

- [Move frames](references/move-frames.md): frame-data ranges, cancels, buffers, i-frames, sources.
- [Player bias](references/player-bias.md): hitboxes, last-ditch health, mercy, adaptive difficulty, sources.
- [Encounters](references/encounters.md): telegraphs, attack tokens, waves, low-health and damage cues, sources.
- Feedback, controls feel, accessibility and frame rate: `gm-game-feel`. Sound layers: gm-audio. Effects: gm-vfx.

## Other skills and tools
Every skill: gm-core's [Load when… index](../gm-core/SKILL.md#load-when) (`gm skills search <words>`); every tool: [Other tools](../gm-core/SKILL.md#other-tools). This skill uses `gm decisions raise`, `gm docs pattern`, `gm qa playtest`, `gm run`, `gm test`.
