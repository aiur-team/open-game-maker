import type { ActionFrame, GameManifest } from '@ogm/contracts';
import { expect, it, vi } from 'vitest';

import { createExternalInput } from '../external/input.js';
import { createCounterGame } from '../test/fixtures/counter-game.js';
import { createMgbaGameAdapter, mgbaAdapter } from './adapter.js';
import type { MgbaV1Config } from './prebuilt.js';

it('opens the host menu for START and sends one bounded START pulse after the menu closes', async () => {
  const config = { prebuilt: { canvasId: 'game' } } as MgbaV1Config;
  const manifest = mgbaAdapter.configureManifest(
    { ...createCounterGame().module.manifest, inputs: { actions: {} } } as GameManifest,
    config,
  );
  const received: ActionFrame[] = [];
  const engine = {
    startup: Promise.resolve(),
    setPaused: vi.fn(),
    setVolume: vi.fn(),
    dispatchInput: vi.fn(),
    captureSave: vi.fn(() => ({ saveSchemaVersion: 1, data: null })),
    dispose: vi.fn(),
  };
  const adapter = createMgbaGameAdapter(config, manifest, undefined, (_config, host) => {
    host.onInput((frame) => received.push(frame));
    return engine;
  });
  document.body.innerHTML = '<canvas id="game"></canvas>';
  const requestPause = vi.fn();
  const input = createExternalInput(manifest, adapter.input, requestPause, () => 0);
  await adapter.start({
    host: {
      capabilities: new Set(),
      viewport: {},
      settings: {},
      events: { emit() {} },
    } as never,
    attachCanvas() {},
    firstFrame() {},
    renderedFrame() {},
    progress() {},
    isPaused: () => false,
    signal: new AbortController().signal,
  });
  const start: ActionFrame = { tick: 1, source: 'gamepad', playerIndex: 0, actions: { start: true } };
  input.observeHost(start);
  input.observeHost(start);
  input.accept(start);
  expect(requestPause).toHaveBeenCalledOnce();
  expect(received).toEqual([]);
  input.menuResume();
  expect(received.at(-1)?.actions.start).toBe(true);
  for (let i = 0; i < 6; i++) input.step();
  expect(received.at(-1)?.actions.start).toBe(false);
  expect(received).toHaveLength(2);
  adapter.dispose();
  document.body.replaceChildren();
});
