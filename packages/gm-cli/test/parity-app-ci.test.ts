import { execFileSync, spawnSync } from 'node:child_process';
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

it.each(['pr_body', 'app_parity'])('%s counts only the pull request, not what main changed after its base', (job) => {
  const all = jobs[job].steps as { name?: string; run?: string; env?: Record<string, string> }[];
  const step = all.find(({ name }) => name === 'Compare with the main this merge was made from')!;
  const used = all.findIndex(({ run }) => run?.includes('$PR_BASE'));
  expect(all.indexOf(step)).toBeLessThan(used);
  // A step's or a job's own PR_BASE would hide the one set here.
  expect([jobs[job], ...all].filter(({ env }) => env?.PR_BASE)).toEqual([]);

  const dir = mkdtempSync(join(tmpdir(), 'design-base-'));
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], {
      cwd: dir,
      encoding: 'utf8',
    }).trim();
  const commit = (file: string) => {
    writeFileSync(join(dir, file), file);
    git('add', file);
    git('commit', '-qm', file);
  };
  try {
    git('init', '-q', '-b', 'main');
    commit('start');
    git('checkout', '-qb', 'topic');
    commit('service.ts');
    git('checkout', '-q', 'main');
    commit('board.html');
    git('merge', '-q', '--no-ff', '-m', 'merge', 'topic');
    const env = { ...process.env, GITHUB_ENV: join(dir, 'env') };
    expect(spawnSync('bash', ['-e', '-c', step.run!], { cwd: dir, env }).status).toBe(0);
    const base = readFileSync(join(dir, 'env'), 'utf8').trim().replace('PR_BASE=', '');
    expect(git('diff', '--name-only', `${base}...HEAD`)).toBe('service.ts');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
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
