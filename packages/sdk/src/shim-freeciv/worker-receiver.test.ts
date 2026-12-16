import { expect, it, vi } from 'vitest';

import { createFreecivWorkerBridge, type FreecivWorkerOptions } from './index.js';

class FakeWorker {
  onmessage: ((event: MessageEvent<unknown>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  onmessageerror: ((event: MessageEvent<unknown>) => void) | null = null;
  postMessage = vi.fn();
  terminate = vi.fn();
  send(data: unknown) {
    this.onmessage?.({ data } as MessageEvent<unknown>);
  }
}

it('preserves the options receiver when reporting an invalid save', () => {
  const worker = new FakeWorker();
  let correctReceiver = false;
  const options: FreecivWorkerOptions = {
    createWorker: () => worker as unknown as Worker,
    files: () => ({}),
    maxFilesBytes: 8,
    maxSaveBytes: 1,
    onSave: () => {},
    onError() {
      correctReceiver = this === options;
    },
  };
  const bridge = createFreecivWorkerBridge(options);
  expect(bridge.hooks.wgStartServer([])).toBe(true);
  worker.send({ type: 'saved', bytes: new Uint8Array(2) });
  expect(correctReceiver).toBe(true);
  bridge.dispose();
});
