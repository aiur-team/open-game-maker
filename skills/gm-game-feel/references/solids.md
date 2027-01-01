# Walls, platforms and other solid things

Load when a body has to stop at something: a wall, a shelf, a ledge, or whatever a person places in the editor.
`@gm/sdk/motion` has two small functions. They hold no state and use no clock, so replays, rewinding and online play go
the same way every time. Speed, acceleration and the jump stay the game's ([controls feel](controls-feel.md)).

## Seen from above: `slide`

```ts
import { isFree, slide, type Solids } from '@gm/sdk/motion';

const solids: Solids = {
  boxes: shelves.map(({ x, z }) => ({ x, y: z, width: 2, height: 1 })), // x and y are the middle
  circles: [{ x: 3, y: 4, radius: 0.5 }],
  closed: (x, y) => map[y]?.[x] !== '.', // whole cells of side 1, the middle of cell (2, 3) at (2, 3)
};
const to = slide({ x: player.x, y: player.z, radius: 0.4 }, { x: vx * dt, y: vz * dt }, solids);
```

- It slides along walls, is helped round a corner it only just touches, and never passes a thin wall, however long the
  frame. It stops less than a quarter of the radius before the wall.
- A body something was placed on can walk out of it.
- Each kind of solid is optional. Build the list from the same data the scene draws, so nothing solid is only a picture.
- `isFree(body, solids)` says whether it can stand there: for "Play from here" and `validatePlacement`.

## Seen from the side: `fall`

```ts
import { fall } from '@gm/sdk/motion';

const next = fall({ x: hero.x, y: hero.feet, width: 28, vy: hero.vy }, dt, {
  gravity: 900,
  platforms: design.platforms, // { x: middle, y: top, width }
  ground: 440,
});
hero.feet = next.y;
hero.vy = next.vy;
hero.canJump = next.grounded;
```

`y` grows downwards. Move the hero sideways first, then call it. One jumps through a platform from below and lands on it from
above. Walls seen from the side, slopes and moving platforms are not in it.

## When it is not enough

Bodies that push, stack, roll or hang need an engine: `createPhysics` of `@gm/sdk/three` (Rapier) or Phaser's own. A
ball that bounces off walls, and a car, are game rules or an engine, not `slide`.
