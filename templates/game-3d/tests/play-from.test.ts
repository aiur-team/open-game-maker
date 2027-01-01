import { expect, it } from 'vitest';

import { running } from './running.js';

it('starts the player where the creator points, standing still, and refuses a spot outside the walls', async () => {
  const { controller, instance, wait, run, jump } = await running();
  const at = () => controller.state().players.player_0!;
  run(5);
  jump();
  wait(5);
  const before = at();
  expect(before.position[1]).toBeGreaterThan(1);
  for (const spot of [
    [6.3, 0, 0],
    [0, 0, -6.2],
    [99, 0, 99],
  ] as const)
    expect(instance.playFrom!([...spot])).toEqual({ ok: false, reason: 'Outside the level' });
  expect(at()).toEqual(before);

  expect(instance.playFrom!([4, 0, -3])).toEqual({ ok: true });
  wait(30);
  expect(at()).toMatchObject({ position: [4, 1, -3], velocity: [0, 0, 0] });
  run(10);
  expect(at().position[0], 'play goes on from there').toBeGreaterThan(4);
  instance.dispose();
});
