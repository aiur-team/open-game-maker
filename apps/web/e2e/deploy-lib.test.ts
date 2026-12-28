// @vitest-environment node
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP_ABILITIES } from '@ogm/contracts';
import { afterEach, describe, expect, it } from 'vitest';

const lib = fileURLToPath(new URL('../tools/deploy-lib.sh', import.meta.url));
const deploy = fileURLToPath(new URL('../tools/deploy.sh', import.meta.url));
const deployState = fileURLToPath(new URL('../tools/deploy-state.sh', import.meta.url));
const PATH = `${dirname(process.execPath)}:/usr/bin:/bin`;
const scratch: string[] = [];

async function dir(): Promise<string> {
  const path = await mkdtemp(join(tmpdir(), 'ogm-deploy-lib-'));
  scratch.push(path);
  return path;
}

function bash(script: string, env: Record<string, string> = {}) {
  return spawnSync('bash', ['-c', `set -euo pipefail; source "$LIB"; ${script}`], {
    encoding: 'utf8',
    env: { PATH, HOME: tmpdir(), LIB: lib, ...env },
  });
}

afterEach(async () => {
  await Promise.all(scratch.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

it('distinguishes a frame check host problem from a product failure', () => {
  const script = readFileSync(deploy, 'utf8');
  const start = script.indexOf('if timed frame-check ');
  const end = script.indexOf('\n# Run the real role/device matrix', start);
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);
  const section = script.slice(start, end);
  for (const [code, record, message] of [
    [75, 'frame-check-host-incomplete:failed', 'check/host problem'],
    [1, 'frame-check:failed', 'the frame check on the app domains failed'],
  ]) {
    const result = bash(
      `ROOT=/unused; timed(){ return ${code}; }; record_check(){ printf 'record:%s:%s\\n' "$1" "$2"; }; report_attention(){ printf 'attention:%s\\n' "$1"; }; ${section}`,
    );
    expect(result.status).toBe(0);
    expect(result.stdout).toContain(`record:${record}`);
    expect(result.stdout).toContain(message);
  }
});

it('writes a validated build identity into the staged payload', async () => {
  const [root, sha] = [await dir(), 'a'.repeat(40)];
  expect(bash('write_build_marker "$ROOT" "$SHA"', { ROOT: root, SHA: sha }).status).toBe(0);
  const abilities = [...APP_ABILITIES];
  expect(JSON.parse(await readFile(join(root, 'ogm-build.json'), 'utf8'))).toEqual({ sha, abilities });
  expect(bash('write_build_marker "$ROOT" "$SHA"', { ROOT: root, SHA: 'invalid' }).status).not.toBe(0);
});

// A deploy under load spent most of its time rebuilding the town and prototype art from unchanged inputs (#1264).
describe('deploy build cache', () => {
  async function build(root: string) {
    const run = bash(
      'cached "$ROOT/cache" town "$(inputs_key --public "$ROOT/src")" "$ROOT/out" -- bash -c \'cp "$ROOT/src/a" "$ROOT/out"; echo ran >>"$ROOT/runs"\'',
      { ROOT: root },
    );
    expect([run.status, run.stderr]).toEqual([0, '']);
    return run.stdout;
  }

  async function runs(root: string): Promise<number> {
    return (await readFile(join(root, 'runs'), 'utf8')).split('\n').filter(Boolean).length;
  }

  it('skips a step whose inputs and outputs are unchanged and reruns it when either changes', async () => {
    const root = await dir();
    await mkdir(join(root, 'src'));
    await writeFile(join(root, 'src', 'a'), 'one');

    expect(await build(root)).toMatch(/^deploy step: town \d+s\n$/);
    expect(await build(root)).toBe('deploy step: town unchanged, skipped\n');
    expect(await runs(root)).toBe(1);

    await writeFile(join(root, 'src', 'a'), 'two!');
    await build(root);
    expect(await runs(root)).toBe(2);

    await rm(join(root, 'out'));
    await build(root);
    expect(await runs(root)).toBe(3);
    expect(await build(root)).toContain('skipped');
  });

  // A manual town.sh run without --public adds licensed music to the outputs; only rerunning the step removes it.
  it('reruns a step whose outputs changed outside it, even with unchanged inputs', async () => {
    const root = await dir();
    await mkdir(join(root, 'src'));
    await writeFile(join(root, 'src', 'a'), 'one');
    await build(root);

    await writeFile(join(root, 'out'), 'licensed track');
    await build(root);
    expect(await runs(root)).toBe(2);
    expect(await readFile(join(root, 'out'), 'utf8')).toBe('one');
  });

  it('keys on arguments and on file times, so a flag change or a re-extracted file rebuilds', async () => {
    const root = await dir();
    const deep = join(root, 'packs', 'kenney-x', '1.0', 'extracted', 'PNG', 'a.png');
    await mkdir(join(deep, '..'), { recursive: true });
    await writeFile(deep, 'same');
    const key = (flag: string) => bash(`inputs_key ${flag} "$ROOT/packs"`, { ROOT: root }).stdout;

    const before = key('--public');
    expect(key('--public')).toBe(before);
    expect(key('--all')).not.toBe(before);
    await utimes(deep, new Date(2001, 1, 1), new Date(2001, 1, 1));
    expect(key('--public')).not.toBe(before);
  });

  // Listing every pack file took 89 s at load ~38, and other tools write cards and analysis beside the packs all day.
  it('keys --packs on each extracted folder, so only an install or re-extract rebuilds', async () => {
    const root = await dir();
    const pack = join(root, 'packs', 'kenney-x');
    const deep = join(pack, '1.0', 'extracted', 'PNG', 'a.png');
    await mkdir(join(deep, '..'), { recursive: true });
    await mkdir(join(pack, 'cards'), { recursive: true });
    await writeFile(deep, 'same');
    const key = () => bash('inputs_key --packs "$ROOT/packs"', { ROOT: root }).stdout;

    const before = key();
    await writeFile(join(pack, 'cards', 'new.card.json'), '{}');
    await writeFile(join(pack, 'pack.json'), '{}');
    await mkdir(join(pack, '1.0', 'analysis'));
    expect(key()).toBe(before);

    await mkdir(join(pack, '1.1', 'extracted'), { recursive: true });
    expect(key()).not.toBe(before);
  });

  it('still keys a tree that holds a dangling link', async () => {
    const root = await dir();
    await symlink(join(root, 'missing'), join(root, 'link'));
    const run = bash('inputs_key "$ROOT"', { ROOT: root });
    expect([run.status, run.stdout]).toEqual([0, expect.stringMatching(/^[0-9a-f]{64}\n$/)]);
  });

  it('does not record a key when the step fails, so the next deploy retries it', async () => {
    const root = await dir();
    const failed = bash('cached "$ROOT/cache" proto k "$ROOT" -- false', { ROOT: root });
    expect(failed.status).not.toBe(0);
    const retried = bash('cached "$ROOT/cache" proto k "$ROOT" -- true', { ROOT: root });
    expect(retried.stdout).toMatch(/^deploy step: proto \d+s\n$/);
  });

  it('forgets the last good key when a run with new inputs fails', async () => {
    const root = await dir();
    const step = (key: string, command: string) =>
      bash(`cached "$ROOT/cache" proto ${key} "$ROOT/cache" -- ${command}`, { ROOT: root });
    expect(step('a', 'true').status).toBe(0);
    expect(step('b', 'false').status).not.toBe(0);
    expect(step('a', 'true').stdout).toMatch(/^deploy step: proto \d+s\n$/);
  });
});

// CI's workspace job already typechecked the merged sha, so the deploy only runs tsc when that is not proven.
describe('ci_typechecked', () => {
  async function repo(): Promise<string> {
    const root = await dir();
    const git = (...args: string[]) => spawnSync('git', ['-C', root, ...args], { encoding: 'utf8' });
    git('init', '-q');
    await writeFile(join(root, 'a'), 'a');
    git('add', 'a');
    git('-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-qm', 'a');
    return root;
  }

  async function fakeGh(output: string, status = 0): Promise<string> {
    const bin = await dir();
    await writeFile(
      join(bin, 'gh'),
      `#!/usr/bin/env bash\nprintf '%s\\n' "$*" >"${bin}/args"\nprintf '${output}'\nexit ${status}\n`,
      {
        mode: 0o755,
      },
    );
    return bin;
  }

  const check = (root: string, bin: string) =>
    bash('ci_typechecked "$ROOT"', { ROOT: root, PATH: `${bin}:${PATH}` }).status;

  it('passes only when the workspace check succeeded on this exact clean commit', async () => {
    const root = await repo();
    const sha = spawnSync('git', ['-C', root, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim();

    const passed = await fakeGh('1');
    expect(check(root, passed)).toBe(0);
    expect(readFileSync(join(passed, 'args'), 'utf8')).toContain(`commits/${sha}/check-runs?check_name=workspace`);

    expect(check(root, await fakeGh('0'))).toBe(1);
    expect(check(root, await fakeGh('', 1))).toBe(1);

    await writeFile(join(root, 'a'), 'edited');
    expect(check(root, passed)).toBe(1);
  });
});

// The load recording no longer gates the upload, so a failure after it must reach the Executor's attention file.
describe('post-upload checks', () => {
  it.each([
    { label: 'records passed after successful QA', healthStatus: 0, reviewStatus: 0, preflight: 0, verdict: 'passed' },
    {
      label: 'records failed after red game health',
      healthStatus: 1,
      reviewStatus: 0,
      preflight: 0,
      verdict: 'failed',
    },
    { label: 'records failed after red app review', healthStatus: 0, reviewStatus: 1, preflight: 0, verdict: 'failed' },
    {
      label: 'uses the configured HS_ATTENTION before the first game-health run',
      healthStatus: 0,
      reviewStatus: 0,
      preflight: 0,
      configuredAttention: true,
      verdict: 'passed',
    },
    {
      label: 'records passed when game health only skipped games without a QA invite',
      healthStatus: 3,
      reviewStatus: 0,
      preflight: 0,
      verdict: 'passed',
    },
    {
      label: 'keeps a catalogue queue failure separate from the synchronous QA verdict',
      healthStatus: 0,
      reviewStatus: 0,
      preflight: 0,
      queueStatus: 1,
      verdict: 'passed',
    },
    {
      label: 'leaves the daily slot open on failed provider preflight',
      healthStatus: 0,
      reviewStatus: 0,
      preflight: 1,
    },
  ])('$label', async ({ healthStatus, reviewStatus, preflight, configuredAttention, queueStatus, verdict }) => {
    const root = await dir();
    const bin = join(root, 'ops', 'bin');
    const web = join(root, 'apps', 'web');
    const sha = 'a'.repeat(40);
    const epoch = '1797080400';
    const reviewLog = join(root, 'review-args');
    const attention = join(root, 'attention.log');
    await Promise.all([mkdir(bin, { recursive: true }), mkdir(web, { recursive: true })]);
    await Promise.all([
      writeFile(join(bin, 'ogm-qa-catalogue-queue'), '#!/usr/bin/env bash\nexit "$QUEUE_STATUS"\n', { mode: 0o755 }),
      writeFile(
        join(bin, 'ogm-qa-review-hook'),
        '#!/usr/bin/env bash\nprintf "%s\\n" "$@" > "$APP_REVIEW_CALLS"\nexit "$APP_REVIEW_STATUS"\n',
        { mode: 0o755 },
      ),
      writeFile(join(web, '.netlify-site-id'), 'fixture'),
    ]);
    if (configuredAttention) {
      const envDir = join(root, '.config', 'ogm', 'env');
      await mkdir(envDir, { recursive: true });
      await writeFile(join(envDir, 'web-deploy.env'), `OGM_EXECUTOR_DIR="${root}"\nHS_ATTENTION="${attention}"\n`);
    }
    const source = readFileSync(deploy, 'utf8');
    const recordStart = source.indexOf('record_check() {');
    const recordEnd = source.indexOf('\ncleanup() {', recordStart);
    const publishStart = source.indexOf('# Energy counts production deploys');
    expect(recordStart).toBeGreaterThan(-1);
    expect(recordEnd).toBeGreaterThan(recordStart);
    expect(publishStart).toBeGreaterThan(recordEnd);

    const result = bash(
      `source "$STATE_LIB"
      BUILD_GIT_SHA=$SHA
      CHECKS_FILE="$ROOT/checks"
      DEPLOY_DIR="$ROOT/payload"
      WEB_QA_RESULT=passed
      PUBLISH_RESULT=skipped
      web_deploy_lock
      date() { if [[ $1 == +%s ]]; then printf '%s\\n' "$EPOCH"; else command date "$@"; fi; }
      total() { :; }
      report_attention() { :; }
      source_unchanged() { return 0; }
      netlify_published_deploy() { return "$PREFLIGHT_STATUS"; }
      netlify() { tail -n 1 "$OGM_EXECUTOR_DIR/.last-web-deploy" > "$ROOT/at-upload"; }
      timed() {
        case "$1" in
          upload|app-review) shift; "$@" ;;
          load-check) tail -n 1 "$OGM_EXECUTOR_DIR/.last-web-deploy" > "$ROOT/at-qa" ;;
          frame-check) return 0 ;;
          game-health)
            if [[ -n "$EXPECTED_ATTENTION" && $(printenv OGM_QA_ATTENTION) != "$EXPECTED_ATTENTION" ]]; then
              return 2
            fi
            return "$HEALTH_STATUS"
            ;;
          *) return 1 ;;
        esac
      }
      ${source.slice(recordStart, recordEnd)}
      ${source.slice(publishStart)}`,
      {
        HOME: root,
        ROOT: root,
        SHA: sha,
        EPOCH: epoch,
        PREFLIGHT_STATUS: String(preflight),
        HEALTH_STATUS: String(healthStatus),
        EXPECTED_ATTENTION: configuredAttention ? attention : '',
        QUEUE_STATUS: String(queueStatus ?? 0),
        APP_REVIEW_STATUS: String(reviewStatus),
        APP_REVIEW_CALLS: reviewLog,
        STATE_LIB: deployState,
        OGM_EXECUTOR_DIR: root,
        OGM_NETLIFY_DEPLOY_LOG: join(root, 'netlify.log'),
      },
    );
    const receipt = join(root, '.last-web-deploy');
    if (preflight) {
      expect(result.status).toBe(1);
      await expect(readFile(receipt, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });
      await expect(readFile(join(root, 'at-upload'), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });
      return;
    }
    expect([result.status, result.stderr]).toEqual([0, '']);
    expect(await readFile(join(root, 'at-upload'), 'utf8')).toBe('uploading\n');
    expect(await readFile(join(root, 'at-qa'), 'utf8')).toBe('pending\n');
    expect(await readFile(reviewLog, 'utf8')).toContain(`--repo\n${root}\n`);
    expect(await readFile(receipt, 'utf8')).toBe(`${epoch}\n${sha}\n${verdict}\n`);
    if (queueStatus) {
      expect(await readFile(join(root, 'checks'), 'utf8')).toContain('"name":"catalogue-queued","result":"failed"');
    }
  });

  it('appends a failure to the attention file the QA hook remembered', async () => {
    const root = await dir();
    const attention = join(root, 'attention.log');
    await writeFile(join(root, 'attention-path'), `${attention}\n`);

    const run = bash('report_attention "load check did not report town-ready"', { OGM_QA_ROOT: root });

    expect(run.status).toBe(0);
    expect(await readFile(attention, 'utf8')).toMatch(/^\S+Z web deploy: load check did not report town-ready\n$/);
  });

  it('uploads before the load recording and does not fail the deploy on it', () => {
    const source = readFileSync(deploy, 'utf8');
    const upload = source.indexOf('netlify deploy --prod');
    const lastLoad = source.lastIndexOf('load_check');

    expect(upload).toBeGreaterThan(0);
    expect(lastLoad).toBeGreaterThan(upload);
    expect(source.slice(upload)).toMatch(
      /if timed load-check load_check; then[\s\S]*?else[\s\S]*?report_attention[\s\S]*?fi/,
    );
  });

  it('queues catalogue QA after the web upload with the built commit', () => {
    const source = readFileSync(deploy, 'utf8');
    const upload = source.indexOf('netlify deploy --prod');
    const queue = source.indexOf('ops/bin/ogm-qa-catalogue-queue');
    expect(upload).toBeGreaterThan(0);
    expect(queue).toBeGreaterThan(upload);
    expect(source.slice(queue)).toMatch(/--sha "\$BUILD_GIT_SHA"/);
  });
});

// A payload that fails its post-upload load check must not stay live (core #1659): the deploy that was serving
// before the upload is published again.
describe('restore the previous deploy after a red load check', () => {
  const previous = 'a'.repeat(24);

  async function fakeNetlify(getSite: string): Promise<{ bin: string; calls: string }> {
    const root = await dir();
    const bin = join(root, 'bin');
    const calls = join(root, 'calls');
    await mkdir(bin);
    await writeFile(
      join(bin, 'netlify'),
      `#!/bin/bash\nprintf '%s\\n' "$*" >> "${calls}"\n[[ "$2" == getSite ]] && printf '%s' '${getSite}'\nexit 0\n`,
      { mode: 0o755 },
    );
    return { bin, calls };
  }

  it('reads the id of the deploy the site is serving, and refuses anything that is not one', async () => {
    const good = await fakeNetlify(JSON.stringify({ published_deploy: { id: previous } }));
    const read = bash('netlify_published_deploy site-1', { PATH: `${good.bin}:${PATH}` });
    expect(read.status).toBe(0);
    expect(read.stdout).toBe(previous);
    expect(await readFile(good.calls, 'utf8')).toBe('api getSite --data {"site_id":"site-1"}\n');

    for (const body of ['not json', JSON.stringify({ published_deploy: { id: 'x","deploy_id":"y' } }), '{}']) {
      const bad = await fakeNetlify(body);
      expect(bash('netlify_published_deploy site-1', { PATH: `${bad.bin}:${PATH}` }).status).not.toBe(0);
    }
  }, 30_000);

  it('rejects a production site whose published deploy is locked', async () => {
    const netlify = await fakeNetlify(JSON.stringify({ published_deploy: { id: previous, locked: true } }));
    const run = bash('netlify_published_deploy site-1', { PATH: `${netlify.bin}:${PATH}` });
    expect([run.status, run.stdout]).toEqual([2, '']);
  });

  it('publishes the saved deploy again, and never sends a malformed id', async () => {
    const netlify = await fakeNetlify('{}');
    const env = { PATH: `${netlify.bin}:${PATH}` };
    expect(bash(`netlify_restore_deploy site-1 ${previous}`, env).status).toBe(0);
    expect(bash('netlify_restore_deploy site-1 "x\\"y"', env).status).not.toBe(0);
    expect(await readFile(netlify.calls, 'utf8')).toBe(
      `api restoreSiteDeploy --data {"site_id":"site-1","deploy_id":"${previous}"}\n`,
    );
  });

  function loadCheckSection(): string {
    const script = readFileSync(deploy, 'utf8');
    const start = script.indexOf('if timed load-check load_check; then', script.indexOf('netlify deploy --prod'));
    const end = script.indexOf('\n# Every app domain must frame', start);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    return script.slice(start, end);
  }

  function runSection(load: number, restore: number, prev: string) {
    return bash(
      `timed(){ return ${load}; }; netlify_restore_deploy(){ printf 'restore:%s:%s\\n' "$1" "$2"; return ${restore}; }; record_check(){ printf 'record:%s:%s\\n' "$1" "$2"; }; report_attention(){ printf 'attention:%s\\n' "$1"; }; SITE_ID=site-1; PREVIOUS_DEPLOY='${prev}'; ${loadCheckSection()}`,
    );
  }

  it('restores the previous deploy only when the load check fails', () => {
    const red = runSection(1, 0, previous);
    expect(red.status).toBe(0);
    expect(red.stdout).toContain(`restore:site-1:${previous}`);
    expect(red.stdout).toContain('record:web-restore:passed');
    expect(red.stdout).toContain(`restored the previous deploy ${previous}`);

    const green = runSection(0, 0, previous);
    expect(green.stdout).not.toContain('restore:');
    expect(green.stdout).toContain('record:load-check:passed');
  });

  it('says so when there is nothing to restore or the restore fails', () => {
    for (const [restore, prev] of [
      [0, ''],
      [1, previous],
    ] as const) {
      const run = runSection(1, restore, prev);
      expect(run.status).toBe(0);
      expect(run.stdout).toContain('record:web-restore:failed');
      expect(run.stdout).toContain('could not be restored');
    }
  });
});

describe('deploy source integrity', () => {
  it('accepts only the pinned clean commit and rejects source edits or a new head', async () => {
    const root = await dir();
    const git = (...args: string[]) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' }).trim();
    git('init', '-q', '-b', 'main');
    await writeFile(join(root, 'source.txt'), 'one');
    git('add', 'source.txt');
    git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'initial');
    const sha = git('rev-parse', 'HEAD');
    const check = () => bash('source_unchanged "$ROOT" "$SHA"', { ROOT: root, SHA: sha }).status;
    expect(check()).toBe(0);
    await writeFile(join(root, 'source.txt'), 'changed');
    expect(check()).not.toBe(0);
    git('add', 'source.txt');
    git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'next');
    expect(check()).not.toBe(0);
  });

  // Hosts provide deploy.sh's licensed assets and venvs as symlinks; a directory-only ignore made every deploy fail (#1569).
  it('ignores the host-local asset and venv paths when they are symlinks', async () => {
    const root = await dir();
    const target = await dir();
    const git = (...args: string[]) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' }).trim();
    git('init', '-q', '-b', 'main');
    await writeFile(join(root, '.gitignore'), readFileSync(new URL('../../../.gitignore', import.meta.url)));
    git('add', '.gitignore');
    git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'initial');
    for (const path of [
      'assets-local',
      'prototypes/ui-v0/site/assets',
      'scripts/audio/.venv',
      'scripts/drive-sync/.venv',
      'scripts/py/audio/.venv',
    ]) {
      await mkdir(dirname(join(root, path)), { recursive: true });
      await symlink(target, join(root, path));
    }
    const sha = git('rev-parse', 'HEAD');
    expect(git('status', '--porcelain', '--untracked-files=all')).toBe('');
    expect(bash('source_unchanged "$ROOT" "$SHA"', { ROOT: root, SHA: sha }).status).toBe(0);
  });
});
