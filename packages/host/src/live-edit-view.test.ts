import type { Envelope } from '@ogm/contracts/bridge';
import { expect, it, vi } from 'vitest';

import type { ReadyPayload } from './bridge.js';
import { harness, ready } from './bridge.fixture.js';
import { liveEditFrameControls } from './live-edit.js';

async function open(editor: string[]) {
  const test = harness(() => 'owner');
  const frame = liveEditFrameControls(test.bridge, vi.fn(), vi.fn());
  const message = ready() as Envelope<'ready', ReadyPayload>;
  test.inbound({ ...message, payload: { ...message.payload, editor } });
  await test.bridge.whenReady;
  return { ...test, frame };
}

it("sends Hand's view, without a camera mode, and only to a build that names its camera", async () => {
  const old = await open(['track']);
  expect(old.frame.setView({ pan: [0.4, -0.7], zoom: 2.5 })).toBe(false);
  expect(old.sent).toEqual([]);

  const { frame, sent } = await open(['camera']);
  expect(frame.setView({ pan: [0.4, -0.7], zoom: 2.5 })).toBe(true);
  expect(sent).toEqual([expect.objectContaining({ t: 'editor.camera', payload: { pan: [0.4, -0.7], zoom: 2.5 } })]);
});
