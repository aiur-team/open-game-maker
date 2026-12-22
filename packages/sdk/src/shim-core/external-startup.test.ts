import { webcrypto } from 'node:crypto';

import { unpackImportedSave } from '@ogm/contracts/browser';
import { expect, it, onTestFinished, vi } from 'vitest';

import { bridge, launch, manifest, message } from '../external/boot-test-fixture.js';
import { storageConfig } from '../external/storage/test-fixture.js';
import { createExternalShim } from './external.js';

it('persists a checkpoint reported synchronously during shim startup', async () => {
  vi.stubGlobal('crypto', webcrypto);
  const adapter = createExternalShim({
    actions: ['go', 'start'],
    storage: { config: { ...storageConfig, indexedDB: undefined, memfs: undefined } },
    waitForCheckpoint: true,
    start(context, _host, checkpoint) {
      context.storage!.localStorage!.setItem('save', 'started');
      checkpoint();
      return { runtime: { setPaused() {}, dispose() {} } };
    },
  });
  const runtime = await launch(adapter, true, { ...manifest(), saves: true });
  onTestFinished(() => runtime.dispose());
  message('lifecycle.resume', {});
  const write = await vi.waitFor(() => {
    const packet = bridge.send.mock.calls.map(([value]) => value).find((value) => value.t === 'save.write');
    expect(packet).toBeDefined();
    return packet;
  });
  const bundle = await unpackImportedSave(write.payload.data);
  expect(JSON.parse(new TextDecoder().decode(bundle.files[0]!.bytes))).toEqual([['save', 'started']]);
});
