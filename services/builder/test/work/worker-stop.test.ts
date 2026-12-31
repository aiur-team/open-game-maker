import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';

import type { Runner } from '../../src/fleet/systemctl.js';
import { createWorkerStop } from '../../src/work/worker-stop.js';
import { runLogFixture } from './run-log-fixture.js';

const ref = { repo: 'owner/game', issue: 12 };
const UNIT = 'codex-core-12-20261218T110000Z';

function setup(code = 0, unit = UNIT) {
  const dir = runLogFixture();
  writeFileSync(join(dir, 'core-12/unit'), `${unit}\n`);
  // The other repository's ticket 12 has a worker too.
  writeFileSync(join(dir, 'og-12/unit'), 'codex-og-12-20261218T120000Z\n');
  const run = vi.fn<Runner>(async () => ({ code, stdout: '', stderr: 'Failed to stop unit' }));
  const log = vi.fn();
  return { run, log, stop: createWorkerStop(dir, log, run) };
}

it("stops the unit the launcher recorded for this repository's ticket, and no other worker", async () => {
  const { run, log, stop } = setup();
  expect(await stop(ref)).toBe(true);
  expect(run.mock.calls).toEqual([['systemctl', ['--user', 'stop', '--no-block', UNIT]]]);
  expect(await stop({ repo: 'owner/game', issue: 13 })).toBe(false);
  expect(run).toHaveBeenCalledOnce();
  expect(log).not.toHaveBeenCalled();
});

it('treats a worker that already ended as stopped', async () => {
  const { log, stop } = setup(5);
  expect(await stop(ref)).toBe(false);
  expect(log).not.toHaveBeenCalled();
});

it('reports a failed stop without failing the cancel', async () => {
  const { log, stop } = setup(1);
  await stop(ref);
  expect(log).toHaveBeenCalledWith(expect.objectContaining({ code: 'worker_stop_failed', unit: UNIT, exit: 1 }));
});

it.each(['ogm-api', '--all', 'codex-core-99-20261218T110000Z', 'codex-core-12-*'])(
  'never stops a unit that is not a worker of this ticket: %s',
  async (unit) => {
    const { run, stop } = setup(0, unit);
    await stop(ref);
    expect(run).not.toHaveBeenCalled();
  },
);
