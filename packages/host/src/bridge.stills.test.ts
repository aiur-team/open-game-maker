import { expect, it } from 'vitest';

import { harness, ready } from './bridge.fixture.js';

async function build(extra: object) {
  const game = harness(() => 'owner');
  const message = ready();
  game.inbound({ ...message, payload: { ...(message.payload as object), ...extra } });
  await game.bridge.whenReady;
  return game;
}

// An older build drops an offset it does not know without a reply, so the report would wait out the 55 s timeout.
it('never asks a build from before the fourth still for one', async () => {
  const { bridge, requests } = await build({ reportCaptureAsync: true });
  const missing: string[] = [];
  await expect(bridge.captureStill(15_000, (reason) => missing.push(reason))).resolves.toBeUndefined();
  expect(missing).toEqual(['not kept by this build']);
  expect(requests).toHaveLength(0);
  await expect(bridge.captureStill(10_000)).resolves.toBeDefined();
  bridge.close();
});

it('asks a build that keeps the fourth still for it', async () => {
  const { bridge, requests } = await build({ reportCaptureAsync: true, reportStillMaxMs: 15_000 });
  await expect(bridge.captureStill(15_000)).resolves.toBeDefined();
  expect(requests.at(-1)).toMatchObject({ t: 'capture.still', payload: { offsetMs: 15_000 } });
  bridge.close();
});

it('asks only a build that takes fresh pictures for one', async () => {
  const older = await build({ reportCaptureAsync: true });
  await expect(older.bridge.captureStill(0, undefined, true)).resolves.toBeUndefined();
  expect(older.requests).toHaveLength(0);
  older.bridge.close();
  const { bridge, requests } = await build({ reportCaptureAsync: true, freshStills: true });
  await expect(bridge.captureStill(0, undefined, true)).resolves.toBeDefined();
  expect(requests.at(-1)).toMatchObject({ t: 'capture.still', payload: { offsetMs: 0, fresh: true } });
  bridge.close();
});
