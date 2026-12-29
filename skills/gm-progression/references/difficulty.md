# Difficulty

Difficulty is how fast the demand on the player rises against how fast their skill and power rise. Too far above
is anxiety, too far below is boredom; the space between is the flow channel (Csikszentmihalyi; Jenova Chen's *Flow in
Games*, 2007). Players differ, so the curve needs a slope, a dial and a safety net.

## Shape: a sawtooth, not a ramp

- Each section (level, world, wave set) starts below the peak of the one before and ends above it. A straight ramp
  never lets the player feel their own growth; a reset to easy at each section does.
- Raise difficulty by combining verbs and ideas, not only by more health or speed (OGM research A2 rubric: "challenge
  escalates by combining verbs"). Speed and counts are the last dial, not the first.
- A new idea is introduced below the section's average demand and tested only after practice
  ([pacing](pacing.md#one-idea-at-a-time-kishōtenketsu)).
- Wave budgets grow geometrically (`wave-director` `budgetGrowth`, 5-20 % a wave); upgrades from drafts should keep
  the player's power growing at roughly the same rate, so the curve is felt through new choices, not a stat wall.
  Check it in the game test: simulate the budget and an average draft path over 20 waves and plot or assert the ratio.

## Dials per genre

| Genre | Dials, gentlest first |
|---|---|
| Falling-block or match puzzle | preview count, gravity speed, garbage rate, opponent CPU speed |
| Platformer | checkpoint spacing, gap size against measured jump reach (`gm-level-design` [jump reach](../../gm-level-design/references/jump-reach.md)), Hazard count |
| Horde survivor | wave budget, spawn ring distance, elite share, pickup radius |
| Action combat | enemy wind-up, attack tokens, damage (`gm-combat`) |
| Racing or party | catch-up items by distance from the leader |

Expose the dial the creator would recognise as one control (`gm-tunables`) and keep the rest internal.

## Safety nets

The numbers for hidden rank and encounter assist are in `gm docs pattern adaptive-assist`, those for the last sliver and
mercy in `gm docs pattern last-stand-grace`. Hitbox bias and first-shot misses are in `gm-combat`
`references/player-bias.md`. Beyond combat:

- **Perceived odds:** players expect stated odds to favour them. Sid Meier (GDC 2010, "The Psychology of Game
  Design") changed Civilization Revolution's combat after players with 3:1 odds felt cheated by a loss. Shown
  percentages should resolve in the player's favour at least as often as shown.
- **Rubber banding in races and party games:** Mario Kart 8 Deluxe picks items by distance from the leader, not by
  place. Catch-up between human players changes who wins, so it is a creator decision (SKILL.md "Decisions").
- **Open assists:** Celeste's Assist Mode (game speed 50-100 % in 10 % steps, infinite stamina, invincibility) and
  Hades' God Mode show help can be visible and opt-in. Open help is a creator decision; where its switch lives
  follows `gm-ui-hud` and the preference `controller-layer`, never a new game-drawn button.

## Checks

- The game test plays scripted outcomes (always fail, always clear, alternate) and asserts: assist rises only after
  repeated fails and never past its cap, clears withdraw it, the wave budget never falls, and a scripted beginner
  path reaches the end of the first section (OGM research A2: "a scripted bot completes on beginner").
- `gm qa playtest --all-modes --seed <n>` across two or three seeds: no stuck state, invariants green.
- List every hidden rule in the PR and the playtest notes (`gm-playtest`).

## Sources

- Jenova Chen, *Flow in Games* (MFA thesis, USC, 2006-2007); Mihaly Csikszentmihalyi, *Flow* (1990).
- Sid Meier, "The Psychology of Game Design (Everything You Know Is Wrong)", GDC 2010 keynote.
- Super Mario Wiki, "Mario Kart 8 item probability distributions" (Deluxe uses distance from the leader).
- Celeste Assist Mode (Maddy Thorson, Extremely OK Games); Hades God Mode (Supergiant), via `gm-combat` sources.
