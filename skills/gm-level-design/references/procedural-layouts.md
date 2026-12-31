# Generated levels

Load when rooms, caves or a whole map are made by code during play. A level made once by an agent is
`gm-map-inspiration` and [layout](layout.md) instead. Terrain height and scattered props:
[noise and scatter](noise-and-scatter.md).

## The order

1. Seed: draw everything from `runtime.rng` (in a room, `gm.net.rng('shared')`); never Math.random, and not Phaser's
   generator beside it. A second stream makes the seed in a bug report useless.
2. Generate the space. 3. Prove that it can be played. 4. Place start, goal, keys, enemies and rewards. 5. Dress it.

Say what may differ between two runs and what must not. A player notices a new decision, not a new wall.

## Pick the method

| Want | Method | Know before you start |
|---|---|---|
| a classic dungeon | rooms and corridors: try rectangles, skip overlaps with one cell of margin, connect them | connect with a shortest tree, then put back 10-20 % of the other links, or it is all dead ends |
| even, orderly rooms | split the space in two again and again, one room in each part | looks like a building; stop at a smallest size |
| a winding cave that is always connected | a walker that digs until about 40 % is open | uneven; steer it lightly toward the far side |
| round caves | fill 45 % at random, then a cell is wall when 5 or more of its 9 cells (itself included) are wall, 4-5 times | leaves islands: keep the largest, or dig to the others |
| hand-made look | hand-made rooms joined at their doors | the best quality for the work; count how often a player meets the same room in ten runs |
| tiles that must fit | wave collapse, below | rules about neighbours only |

## Wave collapse

Each cell starts with every tile it could be. Fix the cell with the fewest left, chosen by weight; take away what no
longer fits around it; repeat.

- Neighbour rules go both ways: if A may stand left of B, then B may stand right of A. Build one from the other.
- A cell with nothing left is a dead end. Start again with the next seed, at most 10 times, then use a stored level.
- It knows nothing about the whole. Fix start, goal and the way between them first and let it fill the rest.

## Prove it before the player sees it

- Flood from the start: goal, keys and every required room are reached. Always, also when the method "can't fail".
- Keys and locks: write the result as a layout and run the same search as `gm maps check` in the test.
- Limits: size, number of rooms, shortest way, share of open floor. Reject and take the next seed; cap the attempts at 10.
- Every loop that places something has a limit. "Try until it fits" hangs on the one seed where it never does.
- In the test, generate 1,000 seeds, count the rejects and time the slowest one. Many rejects mean that the rules are
  wrong, not that the cap is too low.

## The same seed stays the same level

- Walk lists in a fixed order: sort keys and sets before drawing from them.
- One more draw early on changes everything after it. Give layout, enemies and loot their own streams, seeded from
  the run's seed.
- A change to the generator, or an update of a library, changes all old seeds. Pin the outcome of three seeds in a test,
  and save the level's data, not only its seed, when a run must survive an update (`gm-progression`
  [saves](../../gm-progression/references/saves-and-unlocks.md)).
- For chances the player sees, use a bag or bad-luck protection: `gm-progression`
  [rewards](../../gm-progression/references/rewards-and-economy.md).

Source: ideas from `procedural-gen` in gamedev-skills/awesome-gamedev-agent-skills@184b72be (Apache-2.0, Copyright 2026
Abhishek Barali; licence and list of changes in `vendor/gamedev/`), rewritten.
