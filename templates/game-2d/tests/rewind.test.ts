import type { HostApi } from '@ogm/contracts';
import { expect, it } from 'vitest';

import { defaultDesign, game, getGameContext } from '../src/game.js';

const moveFrame = { playerIndex: 0, tick: 1, source: 'keyboard' as const };

it('goes back to the exact moment and goes on from it the same way, for "Again" in the editor', async () => {
  const instance = await game.mount({} as HostApi, defaultDesign);
  expect(instance.rewinds).toBe(true);
  const run = (steps: number, jump = false) => {
    for (let tick = 0; tick < steps; tick += 1)
      getGameContext().advance(1 / 60, [{ ...moveFrame, actions: { move: 1, jump: jump && tick === 0 } }]);
    return instance.serialize();
  };
  const inTheAir = run(10, true);
  const later = run(120);
  expect(later).not.toEqual(inTheAir);

  instance.restore(structuredClone(inTheAir));
  expect(instance.serialize()).toEqual(inTheAir);
  expect(run(120)).toEqual(later);

  /* A setting that was changed since stays as it is now. */
  const faster = { ...defaultDesign, globals: { ...defaultDesign.globals, 'player.speed': 400 } };
  instance.applyDesign(faster, [{ op: 'replace', path: ['globals', 'player.speed'], value: 400 }]);
  instance.restore(structuredClone(inTheAir));
  expect(run(120).data.players[0]!.pos.x).toBeGreaterThan(later.data.players[0]!.pos.x);
});
