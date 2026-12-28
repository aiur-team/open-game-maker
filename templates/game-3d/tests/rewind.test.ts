import type { ActionValue, HostApi } from '@ogm/contracts';
import { SeededRng, type Runtime, type StepListener } from '@gm/sdk/core';
import { expect, it } from 'vitest';

import { DEFAULT_DESIGN, createGame, type GameSave, type LevelDesign } from '../src/game.js';

/** The game with its physics, its steps and its inputs in hand. */
async function running() {
  const inputs = new Map<string, (value: ActionValue) => void>();
  const host = {
    rng: new SeededRng(1),
    input: {
      on: (action: string, listener: (value: ActionValue) => void) => [inputs.set(action, listener), () => {}][1],
    },
  } as unknown as HostApi;
  const controller = createGame();
  const instance = await controller.module.mount(host, structuredClone(DEFAULT_DESIGN));
  let step: StepListener = () => undefined;
  await controller.attachPhysics({
    onStep: (listener: StepListener) => [(step = listener), () => {}][1],
  } as unknown as Runtime<LevelDesign, GameSave>);
  const run = (count: number) => {
    for (let tick = 0; tick < count; tick += 1) {
      inputs.get('move')!({ x: 0.5, y: -0.25 });
      step(1 / 60, []);
    }
    return instance.serialize();
  };
  return { instance, run, jump: () => inputs.get('jump')!(true) };
}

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
  const slower = { ...structuredClone(DEFAULT_DESIGN), globals: { 'player.speed': 1, 'level.size': 12 } };
  instance.applyDesign(slower, [{ op: 'replace', path: ['globals', 'player.speed'], value: 1 }]);
  instance.restore(structuredClone(inTheAir));
  expect(run(120).data.players.player_0!.position[0]).toBeLessThan(later.data.players.player_0!.position[0]);
  instance.dispose();
});
