---
name: gm-game-feel
description: Load when a ticket touches how actions feel - hit feedback (hit-stop, flash, shake, knockback, debris, impact sound), movement and jump control (acceleration, turning, coyote time, input buffer, variable jump), juice on pickups and combos, camera follow (deadzone, look-ahead, smoothing), easing, squash and stretch, or a creator note such as "feels floaty", "hits feel weak", "controls feel slippery", "the camera makes me dizzy" or "make it punchier".
---

# Game feel

Feel is response time, motion and feedback. Never fix a feel note with "more satisfying"; translate it into named
techniques with numbers, change one knob, and prove the change in frames. Combat rules (move frames, telegraphs,
i-frames, cancels, player bias) live in `gm-combat`; this skill owns the feedback and control layer every game shares.

## Translate the note first

| Creator words | Techniques to reach for | Detail |
|---|---|---|
| hits feel weak, no impact | tiered hit-stop, white flash, directional knockback, trauma shake, debris, two-layer hit sound | [feedback tiers](references/feedback-tiers.md) |
| floaty, slow jump | shorter time to apex, higher fall gravity, jump cut on release | [controls feel](references/controls-feel.md) |
| slippery, sluggish, stiff | ground acceleration and deceleration, turn boost, air control | [controls feel](references/controls-feel.md) |
| walks through a wall, a placed thing stops nobody, falls through a platform | `slide` and `fall` of `@gm/sdk/motion` | [solid things](references/solids.md) |
| missed my jump, ate my input | coyote time, input buffer, corner correction | [controls feel](references/controls-feel.md) |
| dizzy or twitchy camera, can't see ahead | camera deadzone, look-ahead, exponential smoothing | [camera and motion](references/camera-and-motion.md) |
| 3D camera goes through walls, split screen, everybody in one picture | orbit with a wall check, one rig per player, group framing | [3D cameras](references/camera-3d.md) |
| platformer, side-scroller, jump-and-run | cards, jump arc, corner correction, moving and one-way platforms | [platformer](references/platformer.md) |
| robotic, stiff, lands like cardboard | easing, squash and stretch, anticipation | [camera and motion](references/camera-and-motion.md) |
| it is built, but still feels wrong | the usual mistakes, technique by technique | [camera and motion](references/camera-and-motion.md#the-usual-mistakes) |
| boring pickups, flat combos | rising pickup pitch, combo tier VFX and drum layers | [feedback tiers](references/feedback-tiers.md) |
| too much, nauseous, noisy | lower tier assignment, shorter shake, fewer channels | [feedback tiers](references/feedback-tiers.md) |

Ask the creator only what a player would notice (gm-design-review); pick the knob yourself.

## One event, one tier, one bundle

1. The mechanic emits a discrete event (`hit`, `land`, `pickup`, `death`, `parry`, `combo`) with a position and a
   direction. Feedback hangs off events; it never lives inside the mechanic.
2. Assign every event a tier: `light`, `medium`, `heavy` or `finisher`. A footstep is never heavy; a boss kill is
   never light. Fetch the card with `gm docs pattern hit-feedback-tiers` and take its ranges.
3. Fire the tier's bundle inside one frame: hit-stop, flash, shake, knockback, particles, sound, haptic. Start with
   the three strongest channels, add until it reads, then stop.
4. Every channel returns to rest by itself: trauma decays to 0, flash ends, hit-stop ends, scale springs back.
5. Shake and flash move the camera or the sprite, never the simulated body. Hit-stop freezes only presentation and
   the two fighters; input keeps buffering through it (gm-input buffers presses in simulation state).

Hit-stop counts in fixed 1/60 s ticks of the SDK clock (`FixedClock`), so a two-frame stop is the same on every
device. Use the SDK `feel` module (`import { createFeel } from '@gm/sdk/feel'`) rather than writing these by hand:
`feel.hitStop.request(frames)` is the hit-stop bus (longest request wins; skip simulation while `hitStop.step()` is
true), `feel.camera` is the trauma camera (`add`, `step(dt)`, `offset()`), `feel.haptic('tap' | 'hit' | 'heavy' |
'impact')` the haptic tiers, and `feel.scale()` the player's settings as multipliers. Light is 2-3 frames, medium 4-6, heavy 6-9, a finisher 12-20 plus a small camera push; never above 20.

## Controls feel

Movement code reads intent from `ActionFrame` only (gm-input). Use the platformer cards for side views
(`gm docs pattern jump-buffer-coyote`, `gm docs pattern run-accel-turn`) and the same acceleration model for top-down
and isometric movement. The numbers, Celeste's published constants and the order to tune them in are in
[controls feel](references/controls-feel.md). Response to a press shows on screen within 100 ms (Swink); a feel fix
that adds input latency is a regression.

## Juice for loops and combos

Pickup chains and combo tiers get a rising sound and a VFX at each threshold (the pitch ladder and its limits: gm-audio
[feedback recipes](../gm-audio/references/feedback-recipes.md)). Feedback for upgrades and pickups plays on the spot
or in a small corner toast; never stop play for it. Toasts are icon-first: no taglines or helper text. Sound cues and their layering go through gm-audio, effects through gm-vfx.

## Motion and destruction

- Motion and physics come from one real simulation or a proven library (SDF/metaball, particle libraries), never a
  hand-written solver or per-event keyframed curves (Kevin, 2026-11-09).
- Action and destruction: every blow breaks something, debris timed to the blow, reactions to big hits, varied moves,
  turns not snaps, no clipping or pop-in, damage rebuilt (Kevin, 2026-10-30).

## Accessibility and the host

- `createFeel(host)` follows `HostApi.settings` for you: `reduceMotion` and the `shakeStrength` setting scale trauma
  (scale zoom punch and camera roll by `feel.scale().shake` too), `reduceFlash` sets `feel.scale().flash` to 0 (swap
  full-screen flashes for an edge tint), and `effectIntensity` sets `feel.scale().effects` for status effects and
  particles. Hit-stop stays, because it carries timing information.
- Large-area flashes: at most three in any one second (WCAG 2.3.1). Sprite flashes are small and exempt, a full
  screen white is not. Prefer a tint or vignette at the screen edge.
- Phones: pair heavy and finisher tiers with `HostApi.haptics` (`light`, `medium`, `heavy`); the host drops it
  where the player turned haptics off. Games never draw controls; the host does (preference `controller-layer`).
- A feel pass never hides, moves or removes pause, menu or back (preference `preserve-functional-controls`).

## Keep the frame rate

Feedback that drops frames feels worse than none. Pools with hard caps, warm-up before the first hit, the fixed step
and how to measure frame time live in [gm-performance](../gm-performance/SKILL.md); effect caps in gm-vfx.

## Tunables and the editor

Every feel value lives in `src/tunables.ts` and is a control in the editor (gm-tunables): one panel per system,
ranges from the card, tuned by outcome (`gm-tunables/references/tune-by-outcome.md`). Dusk Helm's
`features/arena/tuning.ts` in Open-Games is a working example of a complete combat panel.

## Verify by frames, not adjectives

1. Unit: test the feel state on the fixed clock with `gm test` (tier order, return to rest, reduce-motion, caps).
   Expose the live values from the instance's `probes()` (spread `feel.probes()` for `hitStop` and `trauma`, plus
   `flashMs`, `combo`) so `GmTestHooks.probes` can read them.
2. Frame windows: `gm run --frame bare --viewport phone --scenario <name> --inputs inputs.json --probe-trace 4s` steps every tick and
   writes `probe-trace.csv` (one row per tick). Count the rows where `hitStop` is above 0 after each hit per tier,
   check `trauma` returns to 0, and check the flash probe lasts the card's frames. Add `--record 4s --record-fps 60`
   and `--timeline <t>:<t+0.4>:0.0167` for the picture of the same moment.
3. Real input: `gm qa playtest <game> --scenario <name> --probe feel` reports each hit-stop window in ticks and the
   input latency (ms from a press to the first probe change) at phone sizes; median over 100 ms is a regression.
4. Look like a player: gm-verify (phone sizes, timeline, clip for the phone) and a gm-qa journey with a `look`
   question such as "Did the heavy hit stop longer than the light one?". `gm qa playtest <game> --all-modes` proves no
   mode broke.
5. Report the measured frames and ms beside the tunable values, not "feels better". Name what you could not check
   (sound on iPhone, real haptics).

## References

- [Feedback tiers](references/feedback-tiers.md): per-tier numbers for every channel, sound layering, sources.
- [Controls feel](references/controls-feel.md): acceleration, turning, jump arc, forgiveness windows, sources.
- [Camera and motion](references/camera-and-motion.md): the right name for a feel note, camera, easing, the usual mistakes.
- [3D cameras](references/camera-3d.md): SDK rigs, third and first person, groups, split screen, cuts.
- [Platformer](references/platformer.md): build route, cards, jump arc, corner correction, platforms.
- Bodies that pass through walls or tremble: gm-performance [physics](../gm-performance/references/physics.md). A gap that
  can't be jumped: gm-level-design [jump reach](../gm-level-design/references/jump-reach.md).
- Engine detail on demand: `gm-phaser/references/tweens.md`, `gm-phaser/references/cameras.md`, `gm-phaser/references/physics-arcade.md`.

## Other skills and tools
This skill's tools, preferred first: [external-resources.md § In-game UI and HUD skins](../gm-core/references/external-resources.md#in-game-ui-and-hud-skins).
Every skill: gm-core's [Load when… index](../gm-core/SKILL.md#load-when) (`gm skills search <words>`); every tool: [Other tools](../gm-core/SKILL.md#other-tools). This skill uses `gm docs pattern`, `gm qa playtest`, `gm run`, `gm test`.
