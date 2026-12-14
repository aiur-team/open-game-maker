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
  const results = ['CHANGES', 'PR_BODY', 'GATES', 'WORKSPACE', 'BROWSER', 'OPS', 'VOICE_HOST', 'HANDHELD'];
  const run = (overrides: Record<string, string>) => {
    const env = Object.fromEntries(results.map((name) => [`${name}_RESULT`, overrides[name] ?? 'success']));
    return spawnSync('bash', ['-e', '-c', script], { env: { PATH: process.env.PATH, ...env } }).status;
  };

  it('passes when only the path-filtered jobs are skipped', () => {
    expect(jobs.required.needs).toContain('gates');
    expect(run({})).toBe(0);
    expect(run({ VOICE_HOST: 'skipped', HANDHELD: 'skipped' })).toBe(0);
  });

  it('fails on a failed gate or any other skipped or failed job', () => {
    expect(run({ GATES: 'failure', WORKSPACE: 'skipped', BROWSER: 'skipped', OPS: 'skipped' })).toBe(1);
    for (const name of results) expect(run({ [name]: 'failure' }), name).toBe(1);
    for (const name of results.slice(0, -2)) expect(run({ [name]: 'skipped' }), name).toBe(1);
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

  const detect = (event: string) => {
    const output = join(scratch, 'bin', `${event}.out`);
    const script = (jobs.changes.steps as Step[]).find((step) => step.id === 'detect')?.run ?? '';
    execFileSync('bash', ['-e', '-o', 'pipefail', '-c', script], {
      cwd: scratch,
      env: { ...env, EVENT_NAME: event, PR_BASE_SHA: base, PR_HEAD_SHA: head, GITHUB_SHA: head, GITHUB_OUTPUT: output },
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
});
