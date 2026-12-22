import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripVTControlCharacters } from 'node:util';

import { expect, inject, it } from 'vitest';

function runInPrivateTemp(args: string[], timeout: number) {
  const require = createRequire(import.meta.url);
  const vitest = join(dirname(require.resolve('vitest/package.json')), 'vitest.mjs');
  // A private temp root keeps other workers' publish directories out of this check.
  const root = mkdtempSync(join(inject('testTempRoot'), 'gm-publish-cleanup-check-'));
  try {
    const unrelated = mkdtempSync(join(root, 't-unrelated-'));
    const run = spawnSync(process.execPath, [vitest, 'run', ...args], {
      cwd: fileURLToPath(new URL('..', import.meta.url)),
      // The nested runner needs the parent test environment as well as its isolated temp root.
      // eslint-disable-next-line no-restricted-properties
      env: { ...process.env, TMPDIR: root, TMP: root, TEMP: root },
      encoding: 'utf8',
      timeout,
    });
    return {
      ...run,
      unrelatedSurvived: existsSync(unrelated),
      lateWriteObserved: existsSync(join(root, 'probe-late-write')),
      interruptReady: existsSync(join(root, 'probe-interrupt-ready')),
      suiteTeardownObserved: existsSync(join(root, 'probe-suite-teardown')),
      leftovers: readdirSync(root).filter(
        (name) =>
          ['publish-', 'gm-cli-', 'gm-lib-', 'ogm-api-blobs-', 'ogm-api-games-', 'ogm-api-private-', 't-'].some(
            (prefix) => name.startsWith(prefix),
          ) && name !== basename(unrelated),
      ),
    };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

it('leaves no temporary directories after the publish and blocklist test files run', () => {
  const run = runInPrivateTemp(
    ['test/assets-export.test.ts', 'test/publish-sandbox.test.ts', 'test/blocklist.test.ts'],
    480_000,
  );
  expect(run.error).toBeUndefined();
  expect(run.status, `${run.stdout}\n${run.stderr}`).toBe(0);
  expect(run.unrelatedSurvived).toBe(true);
  expect(run.leftovers).toEqual([]);
}, 500_000);

it('cleans up after failures, skips, and a failing nested teardown', () => {
  const run = runInPrivateTemp(['--config', 'test/temp-lifecycle-probe.config.ts'], 120_000);
  const output = stripVTControlCharacters(`${run.stdout}\n${run.stderr}`);
  expect(run.error).toBeUndefined();
  expect(run.status, output).toBe(1);
  expect(output).toContain('intentional lifecycle failure');
  expect(output).toContain('intentional teardown failure');
  expect(output).toContain('intentional suite teardown failure');
  expect(output).toContain('Test timed out');
  expect(output).toMatch(/Tests\s+3 failed \| 5 passed \| 1 skipped/);
  expect(output).not.toContain('Temporary test directories left behind');
  expect(run.suiteTeardownObserved).toBe(true);
  expect(run.unrelatedSurvived).toBe(true);
  expect(run.leftovers).toEqual([]);
}, 130_000);

it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
  'cleans up read-only directories after a timeout without following symlinks',
  () => {
    const run = runInPrivateTemp(['--config', 'test/temp-readonly-probe.config.ts'], 120_000);
    const output = stripVTControlCharacters(`${run.stdout}\n${run.stderr}`);
    expect(run.error).toBeUndefined();
    expect(run.status, output).toBe(1);
    expect(output).toContain('Test timed out');
    expect(output).toMatch(/Tests\s+1 failed \| 1 passed/);
    expect(output).not.toContain('Failed to clean temporary test directories');
    expect(run.unrelatedSurvived).toBe(true);
    expect(run.leftovers).toEqual([]);
  },
  130_000,
);

it.skipIf(process.platform === 'win32')(
  'cleans up after a failure, skip, and timed-out test with a late write',
  () => {
    const run = runInPrivateTemp(
      ['--config', 'test/publish-temp-probe.config.ts', 'test/publish-temp-probe.fixture.ts'],
      120_000,
    );
    const output = stripVTControlCharacters(`${run.stdout}\n${run.stderr}`);
    expect(run.error).toBeUndefined();
    expect(run.status, output).toBe(1);
    expect(output).toContain('intentional publish cleanup failure');
    expect(output).toContain('Test timed out');
    expect(output).toContain('Temporary test directories left behind');
    expect(output).toMatch(/Tests\s+2 failed \| 3 passed \| 1 skipped/);
    expect(run.unrelatedSurvived).toBe(true);
    expect(run.lateWriteObserved).toBe(true);
    expect(run.leftovers).toEqual([]);
  },
  130_000,
);

it('reports leaked test directories before removing the private session', () => {
  const run = runInPrivateTemp(['--config', 'test/temp-leak-probe.config.ts'], 120_000);
  const output = stripVTControlCharacters(`${run.stdout}\n${run.stderr}`);
  expect(run.error).toBeUndefined();
  expect(run.status, output).toBe(1);
  expect(output).toContain('Temporary test directories left behind');
  for (const prefix of ['publish-', 'gm-cli-', 'gm-lib-', 'ogm-api-blobs-', 'ogm-api-games-', 'ogm-api-private-']) {
    expect(output).toContain(prefix);
  }
  // A leak names the test file that made the directory and what came back in it.
  expect(output).toMatch(/ogm-api-games-\w+ from \S*temp-leak-probe\.fixture\.ts, holding late-game/u);
  expect(run.unrelatedSurvived).toBe(true);
  expect(run.leftovers).toEqual([]);
}, 130_000);

it.skipIf(process.platform === 'win32')(
  'cleans up when the nested runner is interrupted',
  () => {
    const run = runInPrivateTemp(
      ['--config', 'test/publish-temp-probe.config.ts', 'test/publish-temp-interrupt.fixture.ts'],
      120_000,
    );
    expect(run.error).toBeUndefined();
    expect(run.status).not.toBe(0);
    expect(run.interruptReady).toBe(true);
    expect(run.unrelatedSurvived).toBe(true);
    expect(run.leftovers).toEqual([]);
  },
  130_000,
);
