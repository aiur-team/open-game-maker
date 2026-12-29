# Jump reach: gaps and ledges the hero can make

Load when a level has jumps. Take the numbers from the game's tunables, never from another game.

## The sums

With run speed `r`, launch speed `v` and gravity `g`, all in px and seconds:

| What | Sum | With r 240, v 420, g 980 |
|---|---|---|
| highest ledge | `v² / 2g` | 90 px |
| time in the air, same height | `2v / g` | 0.86 s |
| longest gap, same height | `r × time` | 206 px |

- **On the critical path** a gap is at most 0.7 of the longest one (here 144 px). Up to 0.95 is for an optional reward
  only. The same shares hold for ledge height.
- A landing above the start shortens the reach, one below lengthens it: time to a landing `d` higher is
  `(v + √(v² − 2gd)) / g`. Sideways reach is always run speed × that time.
- The sums are for one constant gravity and a full run-up. A heavier fall, a jump cut, air control or a short run-up all
  take distance away, so measure.

## Measure, then build

1. Make a scenario with a ladder: gaps in steps of half a tile, and ledges in steps of a quarter.
2. Play it with a scripted jump (`gm run --inputs`) from a full run and from standing. Write down the last step that works.
3. Set the 0.7 and 0.95 limits from the measured value, in tiles, next to the tunables.
4. Add a test that fails when a jump tunable changes and a gap on the critical path is above the limit.

A player who takes off late still has coyote time (`gm-game-feel` [controls feel](../../gm-game-feel/references/controls-feel.md)).
That is their margin, not the level's: never count it into a gap.

## Abilities as keys

An ability that opens a way (double jump, dash, hook) is a key in the layout file, so `gm maps check` finds a level that
can't be finished. It knows neither pixels nor keys that are used up: for a jump, check each gap against the reach *with
the abilities the player has there*; for keys that are spent, search over place and keys in hand together, or let every
key open one named door.

Source: ideas from `level-design` in gamedev-skills/awesome-gamedev-agent-skills@184b72be (Apache-2.0, Copyright 2026
Abhishek Barali; licence and list of changes in `vendor/gamedev/`), rewritten.
