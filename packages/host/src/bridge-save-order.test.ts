import { expect, it, vi } from 'vitest';

import { harness, ready } from './bridge.fixture.js';

it('passes binary save ordering through the host capture and write callbacks', async () => {
  const order = { stream: 'frame-a', sequence: 3 };
  const save = { saveSchemaVersion: 1, data: new Uint8Array([1]), _ogmOrder: order };
  const { bridge, inbound } = harness(() => 'player', {}, false, {
    v: 1,
    id: 'captured',
    t: 'save.captured',
    payload: { save },
  });
  const onSave = vi.fn();
  bridge.on('save.write', onSave);
  inbound(ready());
  inbound({ v: 1, id: 'write', t: 'save.write', payload: save });
  expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ _ogmOrder: order }));
  expect(await bridge.captureSave()).toMatchObject({ _ogmOrder: order });
  bridge.close();
});
