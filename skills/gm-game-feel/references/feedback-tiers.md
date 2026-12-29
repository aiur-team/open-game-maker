# Feedback tiers

Frames are 1/60 s ticks of the SDK clock (1 frame = 16.7 ms). Ranges are starting points; pick inside them from the
scope's feel words, export them from `src/tunables.ts`, and tune by outcome.

## Per-tier channels

| Channel | light | medium | heavy | finisher | Notes |
|---|---|---|---|---|---|
| Hit-stop (both fighters) | 2-3 f | 4-6 f | 6-9 f | 12-20 f, never more | Attacker and victim freeze together. Hold the bigger remaining stop when two overlap; never add them. An event that is no hit (footstep, coin, UI) has none. |
| Victim shake during stop | 1-2 px | 2 px | 3 px | 4 px | Sprite offset only, decays over the stop; side to side on the ground, up and down in the air (Sakurai). Hurtbox stays put. |
| Flash | 1-2 f white | 2-3 f | 3-5 f | 3-5 f | Solid white fill, then back. Sprite only. Phaser 4: `setTint(0xffffff).setTintMode(Phaser.TintModes.FILL)`, then `clearTint()`; `setTintFill` only logs an error there. |
| Trauma added | 0.1-0.2 | 0.25-0.4 | 0.4-0.6 | 0.6-0.9 | Overlapping hits add up, capped at 1 (`feel.camera.add`). Shake = trauma squared x max offset (6-12 px, roll 0.05 rad); decays 1.0-1.6 per second, back at rest within 0.5 s for ordinary hits; smooth noise, never `Math.random` per frame. |
| Camera push | none | none | none | 3-6 % zoom in, ease back over 150-250 ms | Finishers only. Off with reduce motion. |
| Knockback | 0-40 px/s | 80-160 px/s | 200-320 px/s | launch | Along the attack direction, not away from the attacker's centre; owned by the hurt state (`gm docs pattern hurt-iframes`). |
| Debris / sparks | 0-3 | 4-8 | 10-20 | 20-40 | One pooled emitter per effect; lifetimes 0.2-0.5 s; spawn at the contact point, biased along the hit direction. |
| Haptic (phone) | none | `light` | `medium` | `heavy` | Through the host only. |

Assign tiers per event in one table in the game (for example `feedbackTier: { jab: 'light', smash: 'heavy' }`) so
the whole game stays proportional. Kills and parries usually sit one tier above the hit that caused them.

## Anatomy of a good hit (in order, within one frame)

1. Contact frame of the attack animation (never earlier: gm-combat, "Animation").
2. Hit-stop starts; flash on the victim; sparks at the contact point.
3. Two-layer impact sound starts with no delay; hit-stop does not delay audio.
4. After the stop: knockback, trauma decay, victim's hurt animation (blend the flinch over about 4 frames, Sakurai).
5. Damage number or bar change, pooled and capped.

## Sound layers

Sound starts on the contact frame and plays through hit-stop. The recipes (two-layer hit, retrigger gaps, music ducks,
pitch ladders, combo layers, low-health heartbeat) and what the SDK can and cannot do live in gm-audio
[feedback recipes](../../gm-audio/references/feedback-recipes.md).

## Low health and being hit

- The directional damage indicator and the low-health screen treatment are HUD: gm-ui-hud
  [feedback HUD](../../gm-ui-hud/references/feedback-hud.md). Never a full-screen red flash.
- Damage never steals control for longer than the hurt state; cut close-ups that repeat.

## Too much

Signs: shake on routine actions, hit-stop on every frame of a multi-hit, flashes stacking, feedback that blocks
input. Fix by lowering the event's tier before lowering the tier's numbers.

## Sources

- Thresholds match the review lens in gm-playtest `references/feel-checklist.md`; change both together.
- Masahiro Sakurai, "Thinking About Hitstop", Famitsu column 490 (translated by Source Gaming, 2015): both fighters
  freeze; victim shakes during the stop; a hard cap; four-frame flinch blend. Smash Ultimate's formula is about
  0.65 x damage + 6 frames (SmashWiki), Smash 4 caps at 30 frames.
- Squirrel Eiserloh, "Math for Game Programmers: Juicing Your Cameras With Math" (GDC 2016): trauma, trauma
  squared, smooth noise.
- Jan Willem Nijman, "The Art of Screenshake" (INDIGO 2013) and Jonasson and Purho, "Juice It or Lose It" (2012):
  the feedback menu, permanence, sound layers.
- Steve Swink, *Game Feel* (2008): response within about 100 ms.
- WCAG 2.3.1 three flashes or below; Xbox Accessibility Guideline 118 (photosensitivity).
- The tier ladder and per-tier counts follow `vendor/gamedev/game-feel/references/feedback-recipes.md` (Apache-2.0).
