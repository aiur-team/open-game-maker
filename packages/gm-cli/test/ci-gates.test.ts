import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { parse } from 'yaml';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const { jobs, on: triggers } = parse(readFileSync(join(root, '.github/workflows/ci.yml'), 'utf8'));
type Step = { id?: string; name?: string; run?: string };
const noShards = '{"include":[]}';
const someShards = '{"include":[{"shard":"web 1/2","suite":"web"}]}';
const commands = (job: string) => (jobs[job].steps as Step[]).map((step) => step.run ?? '').join('\n');

it('tests PR heads and restack pushes on all bases without rerunning on body edits', () => {
  expect(triggers.pull_request).toEqual({ types: ['opened', 'synchronize', 'reopened'] });
  // The queue run already tested the commit main moves to; a push run would test it twice.
  expect(triggers.push).toBeUndefined();
  expect(triggers.merge_group.branches).toEqual(['main']);
});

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
      for (const job of ['workspace', 'workspace_apps', 'workspace_web']) expect(commands(job)).not.toContain(gate);
    }
    // The workspace is built once, beside the gates; the heavy jobs wait for both and unpack that build (#3027, #3637).
    expect(jobs.build.needs).toBeUndefined();
    expect(commands('build')).toContain('run build');
    for (const job of ['browser', 'ops', 'workspace', 'workspace_apps', 'workspace_web']) {
      expect([jobs[job].needs].flat()).toEqual(expect.arrayContaining(['gates', 'build']));
      expect(commands(job)).not.toContain('run build');
      expect((jobs[job].steps as { uses?: string }[]).map((step) => step.uses)).toContain(
        './.github/actions/restore-build',
      );
    }
  });

  it('skips the path-filtered jobs at job level', () => {
    expect(jobs.voice_host.if).toBe("needs.changes.outputs.voice_host != 'false'");
    expect(jobs.handheld_runtime.if).toBe("needs.changes.outputs.handheld != 'false'");
    expect(jobs.browser.if).toBe(`needs.changes.outputs.browser_matrix != '${noShards}'`);
    expect(jobs.changes.outputs.game_typecheck).toBe('${{ steps.detect.outputs.game_typecheck }}');
    expect(jobs.game_typecheck.needs).toContain('changes');
    expect(jobs.game_typecheck.if).toBe("needs.changes.outputs.game_typecheck == 'true'");
  });

  it.each(['gm-cli', 'gm-verify'])('assigns every %s browser file to exactly one explicit shard', (name) => {
    const shards = JSON.parse(readFileSync(join(root, '.github/browser-shards.json'), 'utf8')) as {
      filter: string;
      test_files?: string;
      test_half?: string;
    }[];
    const listed = shards
      .filter((shard) => shard.filter === `--filter=@ogm/${name}` && shard.test_half !== '2')
      .flatMap((shard) => shard.test_files?.split(' ') ?? []);
    const files = readdirSync(join(root, 'packages', name, 'test'))
      .filter((file) => file.endsWith('.browser.test.ts'))
      .map((file) => `test/${file}`);
    expect(new Set(listed).size).toBe(listed.length);
    expect(listed.sort()).toEqual(files.sort());
    // A halved file runs both halves, on two runners.
    const half = (which: string) =>
      shards.filter((shard) => shard.test_half === which).map((shard) => shard.test_files);
    expect(half('1')).toEqual(half('2'));
    expect(commands('browser')).toContain('BROWSER_TEST_FILES');
    expect(commands('browser')).toContain('test_args=("${test_files[@]}")');
    expect(commands('browser')).not.toContain('test_args=(--');
  });

  it('installs the browser capture tools on CI and propagates installation failures', () => {
    const dir = mkdtempSync(join(tmpdir(), 'gm-browser-setup-'));
    const log = join(dir, 'calls');
    const setup = JSON.parse(readFileSync(join(root, 'packages/gm-cli/package.json'), 'utf8')).scripts[
      'pretest:browser'
    ] as string;
    try {
      writeFileSync(log, '');
      // The script's `--apt` call stands for the system package install; any other call is the browser install.
      writeFileSync(
        join(dir, 'bash'),
        '#!/bin/sh\nif [ "$2" = --apt ]; then printf "%s\\n" "$*" >> "$SETUP_LOG"; exit "$SETUP_STATUS"; fi\nprintf "playwright\\n" >> "$SETUP_LOG"\nexit "$PLAYWRIGHT_STATUS"\n',
        { mode: 0o755 },
      );
      const run = (ci: string, status = '0', playwrightStatus = '0') =>
        spawnSync('/bin/sh', ['-c', setup], {
          env: { PATH: dir, CI: ci, SETUP_LOG: log, SETUP_STATUS: status, PLAYWRIGHT_STATUS: playwrightStatus },
        });
      expect(run('').status).toBe(0);
      expect(readFileSync(log, 'utf8')).toBe('');
      expect(run('1').status).toBe(0);
      expect(readFileSync(log, 'utf8')).toContain('--apt ffmpeg=7:6.1.1-3ubuntu5');
      expect(run('1', '7').status).toBe(7);
      writeFileSync(log, '');
      expect(run('1', '0', '9').status).toBe(9);
      expect(readFileSync(log, 'utf8')).toBe('playwright\n');
      writeFileSync(join(dir, 'ffmpeg'), '#!/bin/sh\n', { mode: 0o755 });
      writeFileSync(log, '');
      expect(run('1').status).toBe(0);
      expect(readFileSync(log, 'utf8')).toContain('ffmpeg=7:6.1.1-3ubuntu5');
      writeFileSync(join(dir, 'ffprobe'), '#!/bin/sh\n', { mode: 0o755 });
      writeFileSync(log, '');
      expect(run('1').status).toBe(0);
      expect(readFileSync(log, 'utf8')).toBe('playwright\n');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('Open Games checkout', () => {
  const [preflight, coreCheckout, gamesCheckout] = jobs.game_typecheck.steps;

  it('allows a trusted branch with a configured read key', () => {
    expect(preflight.env).toEqual({
      FORK_PR:
        "${{ github.event_name == 'pull_request' && github.event.pull_request.head.repo.full_name != github.repository }}",
      OPEN_GAMES_READ_KEY_PRESENT: "${{ secrets.OPEN_GAMES_READ_KEY != '' }}",
    });
    const run = (fork: string, keyPresent: string) =>
      spawnSync('bash', ['-e', '-c', preflight.run], {
        encoding: 'utf8',
        env: { PATH: process.env.PATH, FORK_PR: fork, OPEN_GAMES_READ_KEY_PRESENT: keyPresent },
      });

    expect(run('false', 'true').status).toBe(0);
    const unconfigured = run('false', 'false');
    expect(unconfigured.status).toBe(1);
    expect(unconfigured.stdout).toContain('Configure OPEN_GAMES_READ_KEY');
    const fork = run('true', 'true');
    expect(fork.status).toBe(1);
    expect(fork.stdout).toContain('A maintainer must review');
  });

  it('gives the private checkout the read key and clears both checkout credentials', () => {
    expect(coreCheckout.uses).toMatch(/^actions\/checkout@/);
    expect(coreCheckout.with['persist-credentials']).toBe(false);
    expect(gamesCheckout.uses).toMatch(/^actions\/checkout@/);
    expect(gamesCheckout.with).toMatchObject({
      repository: 'its-everdred/open-games',
      'ssh-key': '${{ secrets.OPEN_GAMES_READ_KEY }}',
      'persist-credentials': false,
    });
    expect(gamesCheckout.with.token).toBeUndefined();
  });
});

describe('required', () => {
  const step = (jobs.required.steps as (Step & { env: Record<string, string> })[])[0];
  const script = step.run ?? '';
  // The step's own env block, as [variable, job it reads], so a miswired variable fails too.
  const env = Object.entries(step.env)
    .filter(([, value]) => value.includes('.result'))
    .map(([variable, value]) => [variable, /needs\.(\w+)\.result/.exec(value)?.[1] ?? '']);
  const needs: string[] = jobs.required.needs;
  const skippable = ['app_parity', 'voice_host', 'handheld_runtime'];
  const run = (overrides: Record<string, string>, { browserMatrix = someShards, gameTypecheck = 'true' } = {}) => {
    const results = Object.fromEntries(env.map(([variable, job]) => [variable, overrides[job] ?? 'success']));
    return spawnSync('bash', ['-e', '-c', script], {
      env: {
        PATH: process.env.PATH,
        BROWSER_MATRIX: browserMatrix,
        GAME_TYPECHECK_SELECTED: gameTypecheck,
        ...results,
      },
    }).status;
  };

  it('waits for every job, the design check included', () => {
    expect([...needs, 'required'].sort()).toEqual(Object.keys(jobs).sort());
    expect(run({ app_parity: 'failure' })).toBe(1);
    expect(run({ app_parity: 'skipped' })).toBe(0);
  });

  it('passes when only the path-filtered jobs are skipped', () => {
    expect(env.map(([, job]) => job).sort()).toEqual([...needs].sort());
    expect(needs).toContain('gates');
    expect(run({})).toBe(0);
    expect(run({ voice_host: 'skipped', handheld_runtime: 'skipped' })).toBe(0);
  });

  it('passes a browser skip only when detection selected no shard', () => {
    expect(run({ browser: 'skipped' }, { browserMatrix: noShards })).toBe(0);
    expect(run({ browser: 'skipped' })).toBe(1);
    expect(run({ browser: 'skipped', changes: 'failure' }, { browserMatrix: noShards })).toBe(1);
    expect(run({ browser: 'skipped' }, { browserMatrix: '' })).toBe(1);
  });

  it('passes a game typecheck skip only when detection excluded the change', () => {
    expect(needs).toContain('game_typecheck');
    expect(step.env.GAME_TYPECHECK_SELECTED).toBe('${{ needs.changes.outputs.game_typecheck }}');
    expect(run({ game_typecheck: 'success' })).toBe(0);
    expect(run({ game_typecheck: 'failure' })).toBe(1);
    expect(run({ game_typecheck: 'skipped' })).toBe(1);
    expect(run({ game_typecheck: 'skipped' }, { gameTypecheck: '' })).toBe(1);
    expect(run({ game_typecheck: 'skipped' }, { gameTypecheck: 'false' })).toBe(0);
  });

  it('fails on a failed gate or any other skipped or failed job', () => {
    expect(run({ gates: 'failure', workspace: 'skipped', browser: 'skipped', ops: 'skipped' })).toBe(1);
    for (const job of needs) expect(run({ [job]: 'failure' }), job).toBe(1);
    for (const job of needs.filter((id) => !skippable.includes(id))) expect(run({ [job]: 'skipped' }), job).toBe(1);
  });

  it('fails stacked PRs closed until the Executor enables the base-aware merge runner', () => {
    const rollout = jobs.required.steps[1];
    expect(rollout.env).toEqual({
      EVENT_NAME: '${{ github.event_name }}',
      PR_BASE: '${{ github.base_ref }}',
      STACKED_PR_CI: '${{ vars.OGM_STACKED_PR_CI }}',
    });
    const gate = (event: string, base: string, enabled: string) =>
      spawnSync('bash', ['-e', '-c', rollout.run], {
        env: { EVENT_NAME: event, PR_BASE: base, STACKED_PR_CI: enabled },
      }).status;
    expect(gate('pull_request', 'aiur/parent', '')).toBe(1);
    expect(gate('pull_request', 'aiur/parent', '1')).toBe(0);
    expect(gate('pull_request', 'main', '')).toBe(0);
    expect(gate('push', '', '')).toBe(0);
    expect(gate('merge_group', '', '')).toBe(0);
  });

  it('is read the same way by the core batch, which names the jobs it treats as red', () => {
    const batch = readFileSync(join(root, 'ops/executor/core-batch-github.ts'), 'utf8');
    // The browser matrix is matched by prefix there.
    for (const job of needs.filter((id) => id !== 'browser')) expect(batch).toContain(`'${jobs[job].name}'`);
  });
});

function writeDetectionFixtures(scratch: string) {
  cpSync(join(root, '.github/scripts'), join(scratch, '.github/scripts'), { recursive: true });
  cpSync(join(root, '.github/browser-shards.json'), join(scratch, '.github/browser-shards.json'));
  // The two packages with their own browser suite, and one in the packages suite.
  for (const [dir, name] of [
    ['apps/web', '@ogm/web'],
    ['packages/gm-cli', '@ogm/gm-cli'],
    ['packages/host', '@gm/host'],
  ]) {
    mkdirSync(join(scratch, dir), { recursive: true });
    writeFileSync(join(scratch, dir, 'package.json'), JSON.stringify({ name, scripts: { 'test:browser': 'x' } }));
  }
  mkdirSync(join(scratch, 'ops'));
  writeFileSync(join(scratch, 'ops/voice-paths'), 'services/voice-host/\n');
  writeFileSync(join(scratch, 'pnpm-workspace.yaml'), "packages:\n  - 'apps/*'\n  - 'packages/*'\n");
}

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

  writeDetectionFixtures(scratch);
  git('init', '-q', '-b', 'main');
  const base = commit('base');
  writeFileSync(join(scratch, 'notes.md'), 'docs only\n');
  const head = commit('docs only');
  mkdirSync(join(scratch, 'bin'));
  writeFileSync(join(scratch, 'bin/gh'), `#!/usr/bin/env bash\necho ${base}\n`);
  chmodSync(join(scratch, 'bin/gh'), 0o755);

  const detect = (event: string, headSha = head, baseSha = base) => {
    const output = join(scratch, 'bin', `${event}-${headSha}.out`);
    const script = (jobs.changes.steps as Step[]).find((step) => step.id === 'detect')?.run ?? '';
    execFileSync('bash', ['-e', '-o', 'pipefail', '-c', script], {
      cwd: scratch,
      env: {
        ...env,
        EVENT_NAME: event,
        PR_BASE_SHA: baseSha,
        PR_HEAD_SHA: headSha,
        MQ_BASE_SHA: baseSha,
        MQ_HEAD_SHA: headSha,
        GITHUB_SHA: headSha,
        GITHUB_OUTPUT: output,
      },
    });
    return Object.fromEntries(
      readFileSync(output, 'utf8')
        .trim()
        .split('\n')
        .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]),
    );
  };

  it('filters docs-only changes and runs every browser shard on a main push', () => {
    expect(detect('pull_request')).toMatchObject({
      browser_matrix: noShards,
      voice_host: 'false',
      handheld: 'false',
      game_typecheck: 'false',
    });
    const push = detect('push');
    expect(push).toMatchObject({ voice_host: 'true', handheld: 'true', game_typecheck: 'false' });
    expect(JSON.parse(push.browser_matrix!).include).toEqual(
      JSON.parse(readFileSync(join(root, '.github/browser-shards.json'), 'utf8')),
    );
  });

  it('selects only what each entry changes in the merge queue', () => {
    expect(detect('merge_group')).toMatchObject({ browser_matrix: noShards, voice_host: 'false', handheld: 'false' });
  });

  it('turns the path filters on for a pull request that touches those paths', () => {
    for (const path of ['services/voice-host', 'packages/handheld-runtime']) {
      mkdirSync(join(scratch, path), { recursive: true });
      writeFileSync(join(scratch, path, 'changed'), 'changed\n');
    }
    expect(detect('pull_request', commit('native change'))).toMatchObject({ voice_host: 'true', handheld: 'true' });
  });

  it('selects web browser shards and skips game typechecking for an app-only change', () => {
    const previous = git('rev-parse', 'HEAD');
    writeFileSync(join(scratch, 'apps/web/changed'), 'changed\n');
    const results = detect('pull_request', commit('web change'), previous);
    const shards = JSON.parse(results.browser_matrix!).include;
    expect(shards.map((shard: { shard: string }) => shard.shard)).toEqual(['web 1/4', 'web 2/4', 'web 3/4', 'web 4/4']);
    expect(results.game_typecheck).toBe('false');
  });

  it.each(['contracts', 'sdk', 'host', 'gm-cli'])('typechecks games for a change in packages/%s', (name) => {
    const previous = git('rev-parse', 'HEAD');
    const dir = join(scratch, 'packages', name, 'src');
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, name === 'gm-cli' ? 'legacy-publish-rights.ts' : 'mapping.ts'),
      'export type T = string;\n',
    );
    expect(detect('pull_request', commit(`${name} contract change`), previous).game_typecheck).toBe('true');
  });
});
