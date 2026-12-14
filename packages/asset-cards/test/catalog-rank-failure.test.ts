import { EventEmitter } from 'node:events';
import { expect, it, vi } from 'vitest';
import type { CardIndex } from '../src/types.js';

vi.mock('node:worker_threads', () => ({
  Worker: class extends EventEmitter {
    constructor() {
      super();
      setImmediate(() => this.emit('error', new Error('worker failed')));
    }
    ref() {}
    unref() {}
    postMessage() {}
    async terminate() {
      return 0;
    }
  },
}));

it('rejects when a worker fails immediately instead of hanging the refresh queue', async () => {
  const { prepareCatalogRanks } = await import('../src/catalog-rank.js');
  const index = { cards: [{}] } as CardIndex;
  await expect(prepareCatalogRanks(index)).rejects.toThrow('worker failed');
  await expect(prepareCatalogRanks(index)).rejects.toThrow('worker failed');
}, 30_000);
