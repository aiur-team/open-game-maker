import { expect, it } from 'vitest';

import { DEFAULT_DESIGN } from '../src/game.js';
import { running } from './running.js';

it('goes back to the exact moment and goes on from it the same way, for "Again" in the editor', async () => {
  const { instance, run, jump } = await running();
  expect(instance.rewinds).toBe(true);
  jump();
  const inTheAir = run(10);
  const later = run(120);
  expect(later).not.toEqual(inTheAir);

  instance.restore(structuredClone(inTheAir));
  expect(instance.serialize()).toEqual(inTheAir);
  expect(run(120)).toEqual(later);

  /* A setting that was changed since stays as it is now. */
  const slower = { ...structuredClone(DEFAULT_DESIGN), globals: { ...DEFAULT_DESIGN.globals, 'player.speed': 1 } };
  instance.applyDesign(slower, [{ op: 'replace', path: ['globals', 'player.speed'], value: 1 }]);
  instance.restore(structuredClone(inTheAir));
  expect(run(120).data.players.player_0!.position[0]).toBeLessThan(later.data.players.player_0!.position[0]);
  instance.dispose();
});

/* The player is asked about a save that can't be opened, but only when the game says so by throwing. */
it('throws on a save it cannot read, and leaves the run as it is', async () => {
  const { instance } = await running();
  const before = instance.serialize();
  for (const data of [null, {}])
    expect(() => instance.restore({ saveSchemaVersion: 1, data } as never)).toThrow('no save of this game');
  expect(instance.serialize()).toEqual(before);
  instance.dispose();
});
