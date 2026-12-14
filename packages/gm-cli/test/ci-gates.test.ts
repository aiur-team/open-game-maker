import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { parse } from 'yaml';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const { jobs } = parse(readFileSync(join(root, '.github/workflows/ci.yml'), 'utf8'));
type Step = { id?: string; name?: string; run?: string };
const commands = (job: string) => (jobs[job].steps as Step[]).map((step) => step.run ?? '').join('\n');

describe('job graph', () => {
  it('runs the static gates before the heavy jobs start', () => {
    for (const gate of [
      'source-size.mjs',
      'run lint',
      'prettier --check',
      'check-ignore',
      'check-host-names',
      'ui-lint',
    ]) {
      expect(commands('gates')).toContain(gate);
      expect(commands('workspace')).not.toContain(gate);
    }
    for (const job of ['browser', 'ops', 'workspace']) expect([jobs[job].needs].flat()).toContain('gates');
  });

  it('skips the path-filtered jobs at job level', () => {
    expect(jobs.voice_host.if).toBe("needs.changes.outputs.voice_host != 'false'");
    expect(jobs.handheld_runtime.if).toBe("needs.changes.outputs.handheld != 'false'");
  });
});

describe('required', () => {
  const script = (jobs.required.steps as Step[])[0].run ?? '';
  // The step's own env block, as [variable, job it reads], so a miswired variable fails too.
  const env = Object.entries((jobs.required.steps as { env: Record<string, string> }[])[0].env).map(
    ([variable, value]) => [variable, /needs\.(\w+)\.result/.exec(value)?.[1] ?? ''],
  );
  const needs: string[] = jobs.required.needs;
  const skippable = ['voice_host', 'handheld_runtime'];
  const run = (overrides: Record<string, string>) => {
    const results = Object.fromEntries(env.map(([variable, job]) => [variable, overrides[job] ?? 'success']));
    return spawnSync('bash', ['-e', '-c', script], { env: { PATH: process.env.PATH, ...results } }).status;
  };

  it('passes when only the path-filtered jobs are skipped', () => {
    expect(env.map(([, job]) => job).sort()).toEqual([...needs].sort());
    expect(needs).toContain('gates');
    expect(run({})).toBe(0);
    expect(run({ voice_host: 'skipped', handheld_runtime: 'skipped' })).toBe(0);
  });

  it('fails on a failed gate or any other skipped or failed job', () => {
    expect(run({ gates: 'failure', workspace: 'skipped', browser: 'skipped', ops: 'skipped' })).toBe(1);
    for (const job of needs) expect(run({ [job]: 'failure' }), job).toBe(1);
    for (const job of needs.filter((id) => !skippable.includes(id))) expect(run({ [job]: 'skipped' }), job).toBe(1);
  });

  it('is read the same way by the core batch, which names the jobs it treats as red', () => {
    const batch = readFileSync(join(root, 'ops/executor/core-batch-github.ts'), 'utf8');
    // The browser matrix is matched by prefix there.
    for (const job of needs.filter((id) => id !== 'browser')) expect(batch).toContain(`'${jobs[job].name}'`);
  });
});

describe('change detection', () => {
  const scratch = mkdtempSync(join(tmpdir(), 'ogm-ci-changes-'));
  afterAll(() => rmSync(scratch, { recursive: true, force: true }));
  const env = {
    PATH: `${join(scratch, 'bin')}${delimiter}${process.env.PATH}`,
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'CI test',
    GIT_AUTHOR_EMAIL: 'ci-test@example.invalid',
    GIT_COMMITTER_NAME: 'CI test',
    GIT_COMMITTER_EMAIL: 'ci-test@example.invalid',
    GITHUB_REPOSITORY: 'example/project',
  };
  const git = (...args: string[]) => execFileSync('git', args, { cwd: scratch, env, encoding: 'utf8' }).trim();
  const commit = (message: string) => {
    git('add', '.');
    git('commit', '-qm', message);
    return git('rev-parse', 'HEAD');
  };

  cpSync(join(root, '.github/scripts'), join(scratch, '.github/scripts'), { recursive: true });
  mkdirSync(join(scratch, 'ops'));
  writeFileSync(join(scratch, 'ops/voice-paths'), 'services/voice-host/\n');
  writeFileSync(join(scratch, 'pnpm-workspace.yaml'), "packages:\n  - 'packages/*'\n");
  git('init', '-q', '-b', 'main');
  const base = commit('base');
  writeFileSync(join(scratch, 'notes.md'), 'docs only\n');
  const head = commit('docs only');
  mkdirSync(join(scratch, 'bin'));
  writeFileSync(join(scratch, 'bin/gh'), `#!/usr/bin/env bash\necho ${base}\n`);
  chmodSync(join(scratch, 'bin/gh'), 0o755);

  const detect = (event: string, headSha = head) => {
    const output = join(scratch, 'bin', `${event}-${headSha}.out`);
    const script = (jobs.changes.steps as Step[]).find((step) => step.id === 'detect')?.run ?? '';
    execFileSync('bash', ['-e', '-o', 'pipefail', '-c', script], {
      cwd: scratch,
      env: {
        ...env,
        EVENT_NAME: event,
        PR_BASE_SHA: base,
        PR_HEAD_SHA: headSha,
        GITHUB_SHA: headSha,
        GITHUB_OUTPUT: output,
      },
    });
    return Object.fromEntries(
      readFileSync(output, 'utf8')
        .trim()
        .split('\n')
        .map((line) => line.split('=')),
    );
  };

  it('filters a docs-only pull request but runs every job on a main push', () => {
    expect(detect('pull_request')).toMatchObject({ voice_host: 'false', handheld: 'false' });
    expect(detect('push')).toMatchObject({ browser: 'true', voice_host: 'true', handheld: 'true' });
  });

  it('turns the path filters on for a pull request that touches those paths', () => {
    for (const path of ['services/voice-host', 'packages/handheld-runtime']) {
      mkdirSync(join(scratch, path), { recursive: true });
      writeFileSync(join(scratch, path, 'changed'), 'changed\n');
    }
    expect(detect('pull_request', commit('native change'))).toMatchObject({ voice_host: 'true', handheld: 'true' });
  });
});
