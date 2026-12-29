# Encounters

## Telegraphs

| Threat | Wind-up | Tell channels | After the attack |
|---|---|---|---|
| Ordinary melee | 28-40 f (467-667 ms) | anticipation pose held, weapon glint | 20-40 f recovery: the punish window |
| Heavy or charge | 40-60 f | pose + ground decal of the area + sound cue | 40-60 f recovery |
| Boss signature | 36-60 f | unique sound, colour flash on the boss, decal | long recovery or a stagger window |
| Ranged shot | 20-36 f aim | aim line or muzzle glow; first shot misses | reload gap |
| Fast punish (rare) | 12-20 f | louder, unique tell; only after the player commits | — |

Two rows go under the 28-frame floor, because neither asks for a reaction. The ranged aim may, since its first shot
misses and is the warning. The fast punish answers a move the player chose (a whiffed heavy, a greedy heal): the player
avoids it by not committing. An enemy never opens with it.

Reaction to a visual cue is about 250 ms for an adult; phones add 50-100 ms of touch and display latency; children
react slower. Never ship an attack under its row, or an ordinary one under 28 frames of wind-up
(gm-sprite-animation's tell minimum). A tell must read at 390x844 and in the game's palette (check the still, gm-verify).

## Attack tokens

Doom (2016) gives each attack type a small pool of tokens; a demon must hold one to attack and returns it after.
Harder difficulties have bigger pools. Enemies without a token keep pressure without attacking: strafe, circle,
close in, take cover. Start with 1-2 melee and 1-2 ranged tokens for an ordinary fight, give the nearest on-screen
enemy priority (it may take an off-screen enemy's token), and keep a short cooldown per enemy (0.5-1.5 s) so the
same one does not attack twice in a row. `gm docs pattern attack-tokens` has the pool.

## Is there an opening at all?

A recovery is only a punish window if the player can get there. After each enemy attack add: the time until the player can act
again after the dodge, the way back into reach, and the start-up of their fastest hit. That sum must lie before the
window closes. Example: the window is open from 2.0 to 2.8 s, the first hit can land at 2.9 s: there is no opening,
although the table looks generous. Measure it with the slowest weapon and the longest dodge.

Look at the other side too: the longest stretch in which the player can only wait. If it grows with every phase,
the boss is long, not hard.

## Waves and rhythm

- Fights go tension, wave, breather. The states, lengths and release beats are gm-progression's
  [pacing](../../gm-progression/references/pacing.md); build it with `gm docs pattern wave-director`.
- Clearing a screen with an upgrade should be earned and brief; then the next wave builds again.
- Run-based upgrades: pick one of three (Hades boons) with `gm docs pattern draft-offer`; never stop play for long.
  Each option needs an icon; the description is short.

## Being hit and low health

- The edge damage indicator and the low-health screen treatment: gm-ui-hud `references/feedback-hud.md`; their sound
  (heartbeat, a dip when hit): gm-audio `references/feedback-recipes.md`. Never a full-screen flash.
- Do not take control away for a camera close-up the player has seen before.

## Sources

- id Software, "Embracing Push Forward Combat in DOOM" (GDC) and Game Developer, "Cyber Demons: The AI of DOOM
  2016": attack tokens, token stealing for on-screen enemies, pools by difficulty.
- Space Marine 2 spawn director (tension, wave, breather).
- The check for an opening: ideas from `encounters` in ndragun92/gamedev-craft@3657dd66 (MIT, Copyright (c) 2026 Nemanja Dragun;
  [licence](../../gm-core/references/licenses/gamedev-craft.txt)).
- Hades boon choices (one of three per god reward).
