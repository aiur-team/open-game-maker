import { spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, it } from 'vitest';

import { tempDir } from './helpers.js';

it('rejects rights refusals through the merge preflight, including inconsistent success exits', () => {
  const home = tempDir('legacy-wrapper-');
  const dist = join(home, 'ogm-stack/packages/gm-cli/dist');
  mkdirSync(dist, { recursive: true });
  writeFileSync(
    join(dist, 'index.js'),
    'console.log(process.env.TEST_VERDICT); if (process.env.TEST_NOTICE) console.error(process.env.TEST_NOTICE); process.exit(Number(process.env.TEST_EXIT));',
  );
  const script = fileURLToPath(new URL('../../../ops/patches/og-release-check.sh', import.meta.url));
  const migration = 'https://github.com/its-everdred/open-games/issues/1961';
  const rights = {
    allowed: false,
    reasons: [{ code: 'rights', path: 'assets.inventory.json', detail: 'inventory missing' }],
  };
  const run = (game: string, verdict: unknown, exit: number, notice = '') =>
    spawnSync('bash', [script, home, 'abc', 'private', game], {
      encoding: 'utf8',
      env: {
        PATH: `${dirname(process.execPath)}:/usr/bin:/bin`,
        HOME: home,
        TMPDIR: home,
        TEST_VERDICT: typeof verdict === 'string' ? verdict : JSON.stringify(verdict),
        TEST_EXIT: String(exit),
        TEST_NOTICE: notice,
      },
    });
  for (const game of ['blobs', 'restorebound']) {
    const notice = `${game}: legacy rights allowlist applies to checks only; publishing remains blocked: ${migration}`;
    expect(run(game, rights, 0, notice).status).toBe(2);
    expect(run(game, rights, 0, `runtime warning\n${notice}`).status).toBe(2);
    expect(run(game, rights, 0).status).toBe(2);
    expect(run(game, rights, 0, `${notice} altered`).status).toBe(2);
    expect(run(game, { allowed: false, reasons: [] }, 0, notice).status).toBe(2);
    expect(run(game, { allowed: false, reasons: [{ code: 'secret', detail: 'secret found' }] }, 0, notice).status).toBe(
      2,
    );
    expect(
      run(game, { allowed: false, reasons: [...rights.reasons, { code: 'secret', detail: 'secret found' }] }, 0, notice)
        .status,
    ).toBe(2);
    expect(run(game, '{invalid', 0, notice).status).toBe(2);
    const refused = run(game, rights, 1, notice);
    expect(refused.status).toBe(1);
    expect(refused.stdout).toContain('assets.inventory.json: inventory missing');
  }
  const forged = `other: legacy rights allowlist applies to checks only; publishing remains blocked: ${migration}`;
  expect(run('other', rights, 0, forged).status).toBe(2);
});

it('cleans a timed-out release check and retries it', () => {
  const home = tempDir('publish-wrapper-timeout-');
  const dist = join(home, 'ogm-stack/packages/gm-cli/dist');
  const scratch = join(home, 'scratch');
  mkdirSync(dist, { recursive: true });
  mkdirSync(scratch);
  writeFileSync(
    join(dist, 'index.js'),
    "const fs = require('node:fs'); fs.mkdirSync(process.env.TMPDIR + '/gm-publish-source-fixture'); setInterval(() => {}, 1000);",
  );
  const script = fileURLToPath(new URL('../../../ops/patches/og-release-check.sh', import.meta.url));
  const result = spawnSync('bash', [script, home, 'abc', 'private', 'blobs'], {
    encoding: 'utf8',
    env: {
      PATH: `${dirname(process.execPath)}:/usr/bin:/bin`,
      HOME: home,
      TMPDIR: scratch,
      OG_PUBLISH_CHECK_TIMEOUT: '0.2s',
    },
  });
  expect(result.status).toBe(2);
  expect(readdirSync(scratch)).toEqual([]);
});
