import type { ActionValue, HostApi } from '@ogm/contracts';
import { SeededRng, type Runtime, type StepListener } from '@gm/sdk/core';

import { DEFAULT_DESIGN, createGame, type GameSave, type LevelDesign } from '../src/game.js';

/** The game with its physics, its steps and its inputs in hand. */
export async function running(emit: (type: string, payload?: unknown) => void = () => undefined) {
  const inputs = new Map<string, (value: ActionValue) => void>();
  const host = {
    rng: new SeededRng(1),
    events: { emit },
    input: {
      on: (action: string, listener: (value: ActionValue) => void) => [inputs.set(action, listener), () => {}][1],
    },
  } as unknown as HostApi;
  const controller = createGame();
  const instance = await controller.module.mount(host, structuredClone(DEFAULT_DESIGN));
  const listeners: StepListener[] = [];
  const step = () => {
    for (const listener of listeners) listener(1 / 60, []);
  };
  await controller.attachPhysics({
    onStep: (listener: StepListener) => [listeners.push(listener), () => {}][1],
  } as unknown as Runtime<LevelDesign, GameSave>);
  const wait = (count: number) => {
    for (let tick = 0; tick < count; tick += 1) step();
  };
  const run = (count: number) => {
    for (let tick = 0; tick < count; tick += 1) {
      inputs.get('move')!({ x: 0.5, y: -0.25 });
      step();
    }
    return instance.serialize();
  };
  return { controller, instance, wait, run, jump: () => inputs.get('jump')!(true) };
}
