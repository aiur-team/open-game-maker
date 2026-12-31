import type { ActionFrame, ActionValue } from '@ogm/contracts/input';

/**
 * For a wrapped engine that reads its controls once per drawn frame. After a slow frame the clock runs several steps at
 * once, so a short press would go down and up again before the engine looks (#4866). Such a press stays down for all
 * steps of the drawn frame it began in. Steps run outside `drawFrame`, such as a test's, are left alone.
 */
export function wholeFramePresses(): {
  drawFrame(now: number, advance: (ms: number) => void): void;
  mapFrame(frame: ActionFrame): ActionFrame;
} {
  type Held = Map<string, { value: ActionValue; began: number }>;
  const players = new Map<number, Held>();
  let drawn = 0;
  let drawing = false;
  let last: number | undefined;
  return {
    /** Advances the clock by the time since the last drawn frame, 50 ms at most. */
    drawFrame(now, advance) {
      drawn += 1;
      drawing = true;
      try {
        advance(last === undefined ? 0 : Math.min(50, Math.max(0, now - last)));
        last = now;
      } finally {
        drawing = false;
      }
    },
    mapFrame(frame) {
      const before = players.get(frame.playerIndex);
      const after: Held = new Map();
      const actions = { ...frame.actions };
      for (const [name, value] of Object.entries(actions)) {
        const press = before?.get(name);
        const down = typeof value === 'object' ? value.x !== 0 || value.y !== 0 : Boolean(value);
        if (down) after.set(name, { value, began: press?.began ?? drawn });
        else if (drawing && press?.began === drawn) {
          after.set(name, press);
          actions[name] = press.value;
        }
      }
      players.set(frame.playerIndex, after);
      return { ...frame, actions };
    },
  };
}
