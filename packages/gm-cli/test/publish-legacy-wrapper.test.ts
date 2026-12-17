import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, it } from 'vitest';

import { tempDir } from './helpers.js';

it('reports an allowlisted check through the merge preflight and rejects inconsistent verdicts', () => {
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
        PATH: process.env.PATH ?? '/usr/bin:/bin',
        HOME: home,
        TMPDIR: home,
        TEST_VERDICT: typeof verdict === 'string' ? verdict : JSON.stringify(verdict),
        TEST_EXIT: String(exit),
        TEST_NOTICE: notice,
      },
    });
  for (const game of ['blobs', 'restorebound']) {
    const notice = `${game}: legacy rights allowlist applies to checks only; publishing remains blocked: ${migration}`;
    const accepted = run(game, rights, 0, notice);
    expect(accepted.status).toBe(0);
    expect(accepted.stdout).toContain('assets.inventory.json: inventory missing');
    expect(accepted.stdout).toContain(migration);
    const withWarning = run(game, rights, 0, `runtime warning\n${notice}`);
    expect(withWarning.status).toBe(0);
    expect(withWarning.stdout).toContain('runtime warning');
    expect(withWarning.stdout).toContain(migration);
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
    expect(run(game, rights, 1, notice).status).toBe(1);
  }
  const forged = `other: legacy rights allowlist applies to checks only; publishing remains blocked: ${migration}`;
  expect(run('other', rights, 0, forged).status).toBe(2);
});
