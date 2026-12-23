import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';

import { createWorkerWake } from '../../src/work/worker-wake.js';

it('leaves the file the host watches for, and reports a failure without failing the queued ticket', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'worker-wake-'));
  const log = vi.fn();
  await createWorkerWake(dir, log)();
  // The same name as in ops/systemd/ogm-app-wake.path.
  expect(existsSync(join(dir, 'app-wake'))).toBe(true);
  expect(log).not.toHaveBeenCalled();

  await createWorkerWake(join(dir, 'missing'), log)();
  expect(log).toHaveBeenCalledWith(expect.objectContaining({ event: 'admin-alert', code: 'worker_wake_failed' }));
});
