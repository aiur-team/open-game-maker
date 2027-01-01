import type { ActionValue, HostApi, SaveData } from '@ogm/contracts';
import { SeededRng, type StepListener } from '@gm/sdk/core';

import { DEFAULT_DESIGN, createGame, type GameSave } from '../src/game.js';

/** The game with its steps and its inputs in hand. */
export async function running(
  emit: (type: string, payload?: unknown) => void = () => undefined,
  { scenes, save, seed = 1 }: { scenes?: HostApi['scenes']; save?: SaveData<GameSave>; seed?: number } = {},
) {
  const inputs = new Map<string, (value: ActionValue) => void>();
  const host = {
    rng: new SeededRng(seed),
    scenes,
    events: { emit },
    input: {
      on: (action: string, listener: (value: ActionValue) => void) => [inputs.set(action, listener), () => {}][1],
    },
  } as unknown as HostApi;
  const controller = createGame();
  const instance = await controller.module.mount(host, structuredClone(DEFAULT_DESIGN), save);
  const listeners: StepListener[] = [];
  const step = () => {
    for (const listener of listeners) listener(1 / 60, []);
  };
  controller.attachSteps({
    onStep(listener) {
      listeners.push(listener);
      return () => undefined;
    },
  });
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
