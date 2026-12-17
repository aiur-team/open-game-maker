// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const smoke = fileURLToPath(new URL('../../test/openrct2-worker-smoke.mjs', import.meta.url));

it.each(['--fake-audio', '--failing-audio', '--queue-tests'])(
  'rejects %s when the host probe cannot exercise it',
  (option) => {
    const result = spawnSync(process.execPath, [smoke, '.', '--host-probe', option], {
      encoding: 'utf8',
      timeout: 5_000,
    });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('Invalid smoke options');
  },
);
