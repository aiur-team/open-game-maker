import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';

vi.mock('../src/browser.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/browser.js')>()),
  launch: async () => ({ close: async () => {} }),
  openGame: async () => {
    throw new Error('browser closed');
  },
}));
vi.mock('../src/browser-scope.js', () => ({ pageExceededMemory: async () => true }));

import { runVerify } from '../src/run.js';

it('reports a scope memory kill as a failed game', async () => {
  const root = mkdtempSync(join(tmpdir(), 'gm-run-oom-'));
  const { report } = await runVerify({
    url: 'http://127.0.0.1:1/',
    outDir: join(root, 'shots'),
    viewport: 'phone',
    frame: 'bare',
    tier: 'mobile',
    software: true,
    slots: { runtimeDir: root },
  });
  expect(report.verdict).toBe('fail');
  expect(report.error).toBe('page exceeded 4 GB');
});
