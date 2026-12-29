# Physics: through walls, jitter and unstable stacks

Load when something passes through a wall, trembles at rest, bursts apart or behaves differently after a change of the
step rate. The SDK runs the fixed step and the drawing between steps: [loop](loop-pool-warmup.md). Never start a second one.

## Through a wall

A body moves in jumps. It can miss a wall when `top speed / 60` is larger than the wall is thick. At 1200 px/s that is
20 px a step, more than a 16 px tile.

Fix it in this order:

1. Clamp the top speed, falling included (`gm-game-feel` [controls feel](../../gm-game-feel/references/controls-feel.md)).
2. Make the wall's collision body thicker than the picture, away from the player's side.
3. A fast shot is a line, not a body: test the way from the old place to the new one and stop at the first hit.
4. Only then use smaller steps, for that object alone.

Phaser's Arcade and Matter have no continuous collision, so 1-3 are all there is. Rapier (3D) has it per body:
`RigidBodyDesc.setCcdEnabled(true)` for the few fast ones.

A test: shoot at the thinnest wall at top speed from 20 distances that differ by one pixel. None gets through.

## Who hits whom

A category says what a body is, a mask what it collides with. In Phaser and Rapier both sides must agree: if the shot's mask
names the enemy but the enemy's mask does not name the shot, nothing happens. Keep one table for the whole game.

## Unstable

| What you see | Usual reason | Fix |
|---|---|---|
| a heavy thing sinks into a light one | masses more than 1 to 10 apart | bring them closer; show weight by speed, sound and dust |
| a heavier thing should fall faster | mass does not change how fast things fall | more gravity or less drag for that body |
| a stack trembles | too few solver rounds, or bodies that never sleep | Matter: `positionIterations` (6), `velocityIterations` (4), then `enableSleeping`; Arcade has no solver: don't stack there |
| a sleeping thing ignores its support being taken away | it sleeps | wake it when something near it changes |
| ropes and joints stretch | too few rounds | Matter: `constraintIterations` (2) |
| it slides after a teleport | old speed, or old place for drawing | set speed to 0 and both places to the new one |

More solver rounds cost time in every step. Measure before and after with the `stress` scenario.

## Changing the step rate

A drag written as "times 0.98 each step" changes with the rate. Write `speed *= keptPerSecond ** dt`. The same for every
"per step" value: spawn chances, timers, springs. The rate itself is the SDK's; leave it.

Source: ideas from `physics-tuning` in gamedev-skills/awesome-gamedev-agent-skills@184b72be (Apache-2.0, Copyright 2026
Abhishek Barali; licence and list of changes in `vendor/gamedev/`), rewritten.
