import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { parse } from 'yaml';

const { jobs } = parse(readFileSync(new URL('../../../.github/workflows/ci.yml', import.meta.url), 'utf8'));
const steps: { id?: string; if?: string; run?: string; 'continue-on-error'?: boolean }[] = jobs.pr_body.steps;
const scope = steps.find((step) => step.id === 'app_parity_scope');

it('compares the selected screens with their designs even when PR body validation fails', () => {
  expect(scope?.if).toContain('!cancelled()');
  // An explicit status check overrides implicit success(). The selector still needs a compiled CLI.
  const compile = steps.find((step) => step.run === 'pnpm --filter @ogm/gm-cli exec tsc -b');
  expect(compile?.id).toBeTruthy();
  expect(scope?.if).toContain(`steps.${compile?.id}.conclusion == 'success'`);

  expect(jobs.app_parity.needs).toBe('pr_body');
  expect(jobs.app_parity.if).toContain('!cancelled()');
  expect(jobs.app_parity.if).toContain("needs.pr_body.outputs.app_parity_screens != ''");
  expect(jobs.app_parity.if).toContain("needs.pr_body.outputs.app_parity_screens != '[]'");
  expect(jobs.required.needs).toContain('pr_body');
  expect(jobs.required.needs).toContain('app_parity');
  // A pull request has no switch to turn its own check into a warning (#3945).
  expect(jobs.app_parity['continue-on-error']).toBeUndefined();
  expect(scope).not.toHaveProperty('continue-on-error');
});

it('reserves time for the selection beyond the original ten-minute PR body deadline', () => {
  const timeout = scope?.run?.match(/\btimeout --kill-after=(\d+)s (\d+)s\b/);
  expect(timeout).toBeTruthy();
  const selectorSeconds = Number(timeout?.[1]) + Number(timeout?.[2]);
  expect(jobs.pr_body['timeout-minutes'] * 60 - 10 * 60).toBeGreaterThan(selectorSeconds);
});

it.each([
  ['red', 1],
  ['green', 0],
])('makes the job %s when the check exits with %i', (_, status) => {
  const decide = (jobs.app_parity.steps as { name?: string; run: string }[]).find((step) => step.name === 'Decide')!;
  const dir = mkdtempSync(join(tmpdir(), 'design-decide-'));
  const stub = (name: string, body: string) => {
    writeFileSync(join(dir, name), `#!/bin/sh\n${body}\n`);
    chmodSync(join(dir, name), 0o755);
  };
  try {
    stub('gh', 'exit 0');
    stub('node', `echo judged; echo judged > "$RUNNER_TEMP/design.md"; exit ${status}`);
    const env = { PATH: `${dir}${delimiter}/usr/bin${delimiter}/bin`, RUNNER_TEMP: dir };
    // GitHub runs a step without a `shell` as `bash -e`, which doesn't see a failure on the left of a pipe.
    const run = spawnSync('bash', ['-e', '-c', decide.run], {
      env: { ...env, GITHUB_REPOSITORY: 'o/r', PR_NUMBER: '1', GITHUB_STEP_SUMMARY: join(dir, 'summary.md') },
      encoding: 'utf8',
    });
    expect(run.stdout).toContain('judged');
    expect(run.status).toBe(status);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it('compares three screens at a time, each at its own sizes, and goes on when one differs', () => {
  const compare = (jobs.app_parity.steps as { name?: string; run: string }[]).find((step) =>
    step.name?.startsWith('Compare the touched screens'),
  )!;
  const dir = mkdtempSync(join(tmpdir(), 'design-compare-'));
  try {
    // Each comparison waits for two others: one after another, none of them would write its line.
    writeFileSync(
      join(dir, 'node'),
      `#!/bin/sh
touch "$RUNNER_TEMP/started-$6"
for _ in $(seq 50); do
  [ "$(ls "$RUNNER_TEMP" | grep -c '^started-')" -ge 3 ] && { echo "$6 $8" >> "$RUNNER_TEMP/compared"; exit 1; }
  sleep 0.1
done
`,
    );
    chmodSync(join(dir, 'node'), 0o755);
    const run = spawnSync('bash', ['-e', '-c', compare.run], {
      cwd: fileURLToPath(new URL('../../..', import.meta.url)),
      env: {
        PATH: [dir, '/usr/local/bin', '/usr/bin', '/bin'].join(delimiter),
        RUNNER_TEMP: dir,
        SCREENS: JSON.stringify(
          ['sign-in', 'game-page-landscape', 'settings'].map((screen) => ({ app: true, screen })),
        ),
      },
      encoding: 'utf8',
    });
    expect(run.status, run.stderr).toBe(0);
    expect(readFileSync(join(dir, 'compared'), 'utf8').trim().split('\n').sort()).toEqual([
      'game-page-landscape 844x390',
      'settings 390x844',
      'sign-in 390x844',
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 30_000);
