import { expect, it } from 'vitest';

import { planInputCheck } from '../src/qa/input-check.js';

/** A new game is a copy of one of these, and nobody but its maker can play it while this is not declared (#5348). */
it.each(['game-2d', 'game-3d', 'game-multiplayer'])(
  '%s says how it starts and which keys play it',
  async (template) => {
    const { manifest } = (await import(`../../../templates/${template}/src/manifest.ts`)) as {
      manifest: Parameters<typeof planInputCheck>[0];
    };
    const { problems, bindings, tap } = planInputCheck(manifest);
    expect(problems).toEqual([]);
    expect(tap).toEqual([]);
    expect(Object.values(bindings)).toEqual(expect.arrayContaining(['move.left', 'move.right', 'jump']));
  },
);
