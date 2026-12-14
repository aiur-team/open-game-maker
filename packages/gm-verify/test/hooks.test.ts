import type { Page } from 'playwright';
import { afterEach, expect, it, vi } from 'vitest';

import { HookDriver } from '../src/hooks.js';

afterEach(() => vi.unstubAllGlobals());

it('drives a published replay through the host bridge without exposing window.__gm', async () => {
  const replay = {
    advanceTime: vi.fn(async () => undefined),
    inject: vi.fn(async () => undefined),
    renderAt: vi.fn(async () => undefined),
    restore: vi.fn(async () => undefined),
    setSeed: vi.fn(async () => undefined),
    text: vi.fn(async () => ({ coords: 'grid', tick: 4, mode: 'play' as const, state: { score: 2 }, players: [] })),
  };
  vi.stubGlobal('window', { __ogmReplayFrame: replay });
  const page = {
    evaluate: vi.fn(async (callback: (argument?: unknown) => unknown, argument?: unknown) => callback(argument)),
  } as unknown as Page;
  const hooks = await HookDriver.attach(page);
  const frame = { playerIndex: 0, tick: 4, source: 'keyboard' as const, actions: { jump: true } };

  await hooks.setSeed(9);
  await hooks.restore({ score: 0 }, 40);
  await hooks.advanceTime(50);
  await hooks.inject(frame);
  await hooks.renderAt(100);

  expect(await hooks.text()).toMatchObject({ tick: 4, state: { score: 2 } });
  expect(replay.setSeed).toHaveBeenCalledWith(9, undefined);
  expect(replay.restore).toHaveBeenCalledWith({ score: 0 }, 40);
  expect(replay.advanceTime).toHaveBeenCalledWith(50);
  expect(replay.inject).toHaveBeenCalledWith(frame);
  expect(replay.renderAt).toHaveBeenCalledWith(100);
});
