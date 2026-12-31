import type { Envelope } from '@ogm/contracts/bridge';
import type { EditorRing } from '@ogm/contracts/game';
import { expect, it, vi } from 'vitest';

import type { ReadyPayload } from './bridge.js';
import { harness, ready } from './bridge.fixture.js';
import { liveEditFrameControls } from './live-edit.js';

const ring: EditorRing = { id: 'brute', state: 'selected', width: 75.6, height: 30.6, line: 3, color: '#4da3ff' };

async function open(editor: string[]) {
  const test = harness(() => 'owner');
  const frame = liveEditFrameControls(test.bridge, vi.fn(), vi.fn());
  const message = ready() as Envelope<'ready', ReadyPayload>;
  test.inbound({ ...message, payload: { ...message.payload, editor } });
  await test.bridge.whenReady;
  return { ...test, frame };
}

it('sends no rings to a build that does not name them', async () => {
  const { frame, sent } = await open(['track']);
  expect(frame.drawRings([ring])).toBeUndefined();
  expect(sent).toEqual([]);
});

it('hands a build that names them the rings, and returns whether it drew them', async () => {
  const { frame, sent, bridge } = await open(['rings', 'track']);
  const ask = vi.spyOn(bridge, 'ask').mockResolvedValue({ drawn: true } as never);
  await expect(frame.drawRings([ring])).resolves.toBe(true);
  expect(ask).toHaveBeenCalledWith('editor.rings', { rings: [ring] }, 'editor.ringsDrawn', 1_000);
  expect(sent).toEqual([]);
  ask.mockRestore();
  await expect(frame.drawRings([{ ...ring, color: 'blue' }])).rejects.toThrow('invalid editor.rings');
});
