# Editor arena integration

The game-owned arena contract is documented in the [gm-tunables skill](../../skills/gm-tunables/SKILL.md#declare-the-editor).

## One test run

`testRun` of `@gm/sdk/core` does the phases and counts the tries. The game says how to set up, start and clear a test. A
driving game with a row of cones:

```ts
import { testRun } from '@gm/sdk/core';

const run = testRun(host, {
  setUp(layout) {
    car.toStart();
    cones = layout.map(({ id, position }) => ({ id, position }));
  },
  start: () => car.go(),
  clear: () => void (cones = []),
});

// in the game instance
editorArena: run.editorArena,

// in the game's step
if (run.running && car.hits(cones)) {
  run.end('fail', 'cone');
  run.again();
} else if (run.running && car.isPast(cones)) run.end('complete');
```

- `setUp` gets a copy of the layout for `edit`, `reset` and every try. It may be empty.
- `start` is optional. It runs after `setUp` when a try begins.
- A try begins with Play or `again()` when something is placed. Reset, edit, close or another Play ends a running one as
  `quit`.
- `end(outcome, by)` reports the try once; `by` names what decided it. It does not start the next one: call `again()` at
  once, or after the game's own lost screen. After Reset or close, a late `again()` does nothing.

## Resetting and rooms

To reset a playtest with a controller, hold Back/Select and Start/Menu together for one second.

Arena playtests are available outside multiplayer rooms. If a room attaches during a test, the game returns to its pre-arena state before joining.
