import { EventEmitter } from 'node:events';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

import { expect, it, vi } from 'vitest';

import { testTempDir } from '../../../scripts/test/temp-directories.js';

const ending = vi.hoisted(() => ({ event: '', value: undefined as unknown }));
vi.mock('node:worker_threads', () => ({
  Worker: class extends EventEmitter {
    constructor() {
      super();
      setImmediate(() => this.emit(ending.event, ending.value));
    }
    async terminate() {
      return 0;
    }
  },
}));

it.each([
  ['fails', 'error', new Error('no access'), 'no access'],
  ['stops early', 'exit', 1, 'library scan stopped early (1)'],
  ['reports only a part', 'message', { places: 0, files: [], cards: [] }, 'library scan incomplete'],
])('never passes a library when a thread %s', async (_, event, value, message) => {
  const root = testTempDir('library-scan-failure-');
  mkdirSync(join(root, 'packs/pack'), { recursive: true });
  Object.assign(ending, { event, value });
  const { scanLibrary } = await import('../src/library-scan.js');
  await expect(scanLibrary(root, new Set(), new Set())).rejects.toThrow(message);
});
