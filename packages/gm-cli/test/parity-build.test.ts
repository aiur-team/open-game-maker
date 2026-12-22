import { execFileSync, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { buildFingerprint, runParityBuildCommand, verifyLocalBuild } from '../src/look/parity-build.js';

it('stops a detached-stdio descendant when a timed-out build parent exits', async () => {
  const root = mkdtempSync(join(tmpdir(), 'parity-build-descendant-'));
  let pid = 0;
  try {
    const child = `process.on('SIGTERM', () => {}); require('node:fs').writeFileSync(${JSON.stringify(join(root, 'child.pid'))}, String(process.pid)); setInterval(() => {}, 1000);`;
    const parent = `require('node:child_process').spawn(process.execPath, ['-e', ${JSON.stringify(child)}], {stdio:'ignore'}); setInterval(() => {}, 1000);`;
    await expect(
      runParityBuildCommand(process.execPath, ['-e', parent], root, 2_000, new AbortController().signal),
    ).rejects.toMatchObject({ code: 'ETIMEDOUT' });
    pid = Number(readFileSync(join(root, 'child.pid'), 'utf8'));
    await expect
      .poll(() => {
        try {
          process.kill(pid, 0);
          return (
            process.platform !== 'linux' || !readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1]?.startsWith('Z')
          );
        } catch {
          return false;
        }
      })
      .toBe(false);
  } finally {
    if (pid) {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        /* Already gone. */
      }
    }
    rmSync(root, { recursive: true, force: true });
  }
}, 20_000);

it('binds the whole build tree and refuses symlinks', () => {
  const root = mkdtempSync(join(tmpdir(), 'parity-build-'));
  try {
    mkdirSync(join(root, 'assets'));
    writeFileSync(join(root, 'assets', 'game.js'), 'one');
    const before = buildFingerprint(root);
    writeFileSync(join(root, 'assets', 'game.js'), 'two');
    expect(buildFingerprint(root)).not.toBe(before);
    symlinkSync('game.js', join(root, 'assets', 'link.js'));
    expect(() => buildFingerprint(root)).toThrow('non-file');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('accepts only a dist that matches a clean source rebuild', async () => {
  const root = mkdtempSync(join(tmpdir(), 'parity-rebuild-'));
  try {
    const git = (...args: string[]) =>
      execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', ...args], {
        cwd: root,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim();
    mkdirSync(join(root, 'dist'));
    /* A relative store resolves inside the scratch copy, so only a pinned install reaches the source's store. */
    writeFileSync(join(root, '.gitignore'), 'dist/\nworker-store/\n');
    writeFileSync(join(root, 'package.json'), JSON.stringify({ scripts: { build: 'node build.mjs' } }));
    writeFileSync(join(root, 'pnpm-workspace.yaml'), 'packages: []\nstoreDir: ./worker-store\n');
    symlinkSync('package.json', join(root, 'alias.json'));
    writeFileSync(join(root, 'pnpm-lock.yaml'), "lockfileVersion: '9.0'\nimporters:\n  .: {}\n");
    writeFileSync(
      join(root, 'build.mjs'),
      `import {writeFileSync} from 'node:fs'; import {join} from 'node:path'; const out=process.argv[process.argv.indexOf('--outDir')+1]; writeFileSync('mutated.txt','scratch'); writeFileSync(join(out,'index.html'),'built');`,
    );
    writeFileSync(join(root, 'dist/index.html'), 'built');
    git('init');
    git('add', '-A');
    git('commit', '-m', 'fixture');
    const head = git('rev-parse', 'HEAD');
    expect(await verifyLocalBuild(root, root, join(root, 'dist'), head)).toEqual({
      fingerprint: buildFingerprint(join(root, 'dist')),
    });
    expect(existsSync(join(root, 'mutated.txt'))).toBe(false);
    expect(existsSync(join(root, 'worker-store'))).toBe(true);
    writeFileSync(join(root, 'dist/index.html'), 'stale');
    expect(await verifyLocalBuild(root, root, join(root, 'dist'), head)).toEqual({
      fingerprint: null,
      error: 'dist differs from the isolated build: index.html',
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 180_000);

it('reports why the offline install failed, so parity.json names the cause', async () => {
  const root = mkdtempSync(join(tmpdir(), 'parity-install-'));
  try {
    const git = (...args: string[]) =>
      execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', ...args], {
        cwd: root,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim();
    mkdirSync(join(root, 'dist'));
    writeFileSync(join(root, '.gitignore'), 'dist/\n');
    writeFileSync(join(root, 'package.json'), JSON.stringify({ dependencies: { 'left-pad': '1.3.0' } }));
    writeFileSync(join(root, 'pnpm-workspace.yaml'), 'packages: []\n');
    writeFileSync(join(root, 'pnpm-lock.yaml'), "lockfileVersion: '9.0'\nimporters:\n  .: {}\n");
    writeFileSync(join(root, 'dist/index.html'), 'built');
    git('init');
    git('add', '-A');
    git('commit', '-m', 'fixture');
    const { fingerprint, error } = await verifyLocalBuild(root, root, join(root, 'dist'), git('rev-parse', 'HEAD'));
    expect(fingerprint).toBeNull();
    expect(error).toMatch(/^offline dependency install failed: [\s\S]*ERR_PNPM_OUTDATED_LOCKFILE/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 180_000);

/** A git fixture whose build writes `index.html` and `game.js` from tracked sources into --outDir; its prebuild fails. */
function fixture(prefix: string) {
  const root = mkdtempSync(join(tmpdir(), prefix));
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', ...args], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  mkdirSync(join(root, 'dist'));
  writeFileSync(join(root, '.gitignore'), 'dist/\n');
  /* Like Blobs' thumbnail step, the prebuild needs a blob store the scratch copy doesn't have. */
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({ scripts: { prebuild: 'node -e "process.exit(1)"', build: 'node build.mjs' } }),
  );
  writeFileSync(join(root, 'pnpm-workspace.yaml'), 'packages: []\n');
  writeFileSync(join(root, 'pnpm-lock.yaml'), "lockfileVersion: '9.0'\nimporters:\n  .: {}\n");
  writeFileSync(join(root, 'game.src'), 'game v1');
  writeFileSync(
    join(root, 'build.mjs'),
    `import {copyFileSync, writeFileSync} from 'node:fs'; import {join} from 'node:path'; const out=process.argv[process.argv.indexOf('--outDir')+1]; if (process.env.PARITY_BUILD_CWD) writeFileSync(process.env.PARITY_BUILD_CWD, process.cwd()); writeFileSync(join(out,'index.html'),'built'); copyFileSync('game.src', join(out,'game.js'));`,
  );
  writeFileSync(join(root, 'dist/index.html'), 'built');
  writeFileSync(join(root, 'dist/game.js'), 'game v1');
  git('init');
  git('add', '-A');
  git('commit', '-m', 'fixture');
  return { root, dist: join(root, 'dist'), head: git('rev-parse', 'HEAD') };
}

it('passes a dist that also holds outputs from inputs outside git, as a Blobs prebuild writes', async () => {
  /* Blobs' prebuild stages blob-store art and asset-library builds into public/ (gitignored), so the CI dist holds
     media/ and a/ files a scratch copy of HEAD can never build; every PR failed parity on them (#2122). */
  const { root, dist, head } = fixture('parity-extra-');
  try {
    mkdirSync(join(dist, 'media'));
    writeFileSync(join(dist, 'media', 'thumbnail.png'), 'blob art');
    mkdirSync(join(dist, 'a'));
    writeFileSync(join(dist, 'a', 'abc.mp3'), 'library audio');
    expect(await verifyLocalBuild(root, root, dist, head)).toEqual({ fingerprint: buildFingerprint(dist) });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 180_000);

it('fails a dist built from other source, naming the files that differ or are missing', async () => {
  /* The gate exists to prove the captured build is HEAD's: a stale bundle or a dropped file must still fail, and the
     error (written to parity.json) must say which files, so a held PR can be diagnosed without rerunning. */
  const { root, dist, head } = fixture('parity-stale-');
  try {
    writeFileSync(join(dist, 'game.js'), 'game v0');
    expect(await verifyLocalBuild(root, root, dist, head)).toEqual({
      fingerprint: null,
      error: 'dist differs from the isolated build: game.js',
    });
    rmSync(join(dist, 'index.html'));
    expect((await verifyLocalBuild(root, root, dist, head)).error).toBe(
      'dist differs from the isolated build: game.js, index.html',
    );
    /* A wholesale mismatch keeps the error (and parity.json) short: ten names, then a count. */
    writeFileSync(
      join(root, 'build.mjs'),
      `import {writeFileSync} from 'node:fs'; import {join} from 'node:path'; const out=process.argv[process.argv.indexOf('--outDir')+1]; for (let i = 10; i < 22; i++) writeFileSync(join(out, 'chunk-' + i + '.js'), 'new');`,
    );
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', 'commit', '-qam', 'chunks'], {
      cwd: root,
    });
    const chunks = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
    expect((await verifyLocalBuild(root, root, dist, chunks)).error).toBe(
      `dist differs from the isolated build: ${Array.from({ length: 10 }, (_, i) => `chunk-${i + 10}.js`).join(', ')} (+2 more)`,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 180_000);

it('rebuilds under TMPDIR, so the host can keep the multi-GB scratch copy off RAM-backed /tmp', async () => {
  const { root, dist, head } = fixture('parity-tmpdir-');
  const scratch = mkdtempSync(join(tmpdir(), 'parity-scratch-'));
  try {
    vi.stubEnv('TMPDIR', scratch);
    vi.stubEnv('PARITY_BUILD_CWD', join(root, 'build-cwd.txt'));
    expect((await verifyLocalBuild(root, root, dist, head)).fingerprint).not.toBeNull();
    expect(readFileSync(join(root, 'build-cwd.txt'), 'utf8').startsWith(join(scratch, 'gm-parity-build-'))).toBe(true);
  } finally {
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
    rmSync(scratch, { recursive: true, force: true });
  }
}, 180_000);

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Start a slow build (its process runs `trap` first), SIGTERM the run mid-build, and check nothing is left. */
async function killMidBuild(prefix: string, trap: string) {
  const { root, dist } = fixture(prefix);
  const scratch = mkdtempSync(join(tmpdir(), 'parity-scratch-'));
  const started = join(root, 'started.txt');
  writeFileSync(
    join(root, 'build.mjs'),
    `import {writeFileSync} from 'node:fs'; ${trap} writeFileSync(${JSON.stringify(started)}, String(process.pid)); setInterval(() => {}, 1000);`,
  );
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', 'commit', '-qam', 'slow build'], {
    cwd: root,
  });
  const slow = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
  const kill = process.kill.bind(process);
  const reraised: unknown[] = [];
  /* The re-raise would end the test worker; record it instead. Every other kill is real, including the SIGTERM below. */
  const spy = vi.spyOn(process, 'kill').mockImplementation((pid, signal) => {
    if (pid === process.pid && signal === 'SIGTERM') return reraised.push(signal) > 0;
    return kill(pid, signal);
  });
  try {
    vi.stubEnv('TMPDIR', scratch);
    const run = verifyLocalBuild(root, root, dist, slow);
    await vi.waitFor(() => expect(existsSync(started)).toBe(true), { timeout: 60_000, interval: 100 });
    expect(readdirSync(scratch).filter((name) => name.startsWith('gm-parity-build-'))).toHaveLength(1);
    kill(process.pid, 'SIGTERM');
    expect((await run).fingerprint).toBeNull();
    expect(readdirSync(scratch).filter((name) => name.startsWith('gm-parity-build-'))).toEqual([]);
    expect(reraised).toEqual(['SIGTERM']);
    await vi.waitFor(() => expect(alive(Number(readFileSync(started, 'utf8')))).toBe(false), { timeout: 10_000 });
  } finally {
    spy.mockRestore();
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
    rmSync(scratch, { recursive: true, force: true });
  }
}

it('removes its scratch copy and stops the build when SIGTERM lands mid-build, then re-raises the signal', async () => {
  /* Workers run parity under `timeout 590`; a kill during a slow Blobs rebuild left 4.7 GB per run behind (#2130). */
  await killMidBuild('parity-kill-', '');
}, 180_000);

it('kills a build that ignores SIGTERM, so cleanup still runs', async () => {
  /* Without the SIGKILL follow-up the step never closes, and the run hangs holding its scratch copy. */
  await killMidBuild('parity-trap-', "process.on('SIGTERM', () => {});");
}, 180_000);

it('sweeps only scratch dirs over an hour old whose owner process is gone', async () => {
  /* A SIGKILL skips every handler, so the next run collects what it left. A live run's dir, a recent one, and a dir
     from before owner files existed (the Executor purges those by hand) must survive. */
  const { root, dist, head } = fixture('parity-sweep-');
  const scratch = mkdtempSync(join(tmpdir(), 'parity-scratch-'));
  const dead = spawnSync('true').pid;
  const hoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000);
  const leftover = (name: string, owner: number | undefined, old: boolean) => {
    const path = join(scratch, name);
    mkdirSync(join(path, 'source'), { recursive: true });
    if (owner !== undefined) writeFileSync(join(path, 'owner.pid'), String(owner));
    if (old) utimesSync(path, hoursAgo, hoursAgo);
  };
  leftover('gm-parity-build-abandoned', dead, true);
  leftover('gm-parity-build-running', process.pid, true);
  leftover('gm-parity-build-recent', dead, false);
  leftover('gm-parity-build-legacy', undefined, true);
  leftover('other-abandoned', dead, true);
  try {
    vi.stubEnv('TMPDIR', scratch);
    expect((await verifyLocalBuild(root, root, dist, head)).fingerprint).not.toBeNull();
    expect(
      readdirSync(scratch)
        .filter((name) => name !== 'node-compile-cache')
        .sort(),
    ).toEqual(['gm-parity-build-legacy', 'gm-parity-build-recent', 'gm-parity-build-running', 'other-abandoned']);
  } finally {
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
    rmSync(scratch, { recursive: true, force: true });
  }
}, 180_000);

it('copies only the root files, vendor, packages and the game, not the other games or review media', async () => {
  /* The full open-games tree is 2 GB archived plus 2.7 GB extracted per run; the game's build reads none of the rest. */
  const root = mkdtempSync(join(tmpdir(), 'parity-sparse-'));
  const report = mkdtempSync(join(tmpdir(), 'parity-seen-'));
  try {
    const git = (...args: string[]) =>
      execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', ...args], {
        cwd: root,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim();
    const write = (path: string, text: string) => {
      mkdirSync(join(root, path, '..'), { recursive: true });
      writeFileSync(join(root, path), text);
    };
    write('.gitignore', 'dist/\n');
    write('package.json', JSON.stringify({ private: true }));
    write('pnpm-workspace.yaml', "packages:\n  - 'games/*'\n  - 'packages/*'\n");
    write('pnpm-lock.yaml', "lockfileVersion: '9.0'\nimporters:\n  .: {}\n  games/a: {}\n  games/b: {}\n");
    write('tsconfig.base.json', '{}');
    write('vendor/core/abc/sdk.txt', 'sdk');
    write('packages/shared/index.txt', 'shared');
    write('review/1/clip.mp4', 'media');
    write('games/b/package.json', JSON.stringify({ name: 'b' }));
    write('games/a/package.json', JSON.stringify({ name: 'a', scripts: { build: 'node build.mjs' } }));
    const seen = ['tsconfig.base.json', 'vendor/core/abc/sdk.txt', 'packages/shared/index.txt', 'review', 'games/b'];
    write(
      'games/a/build.mjs',
      `import {existsSync, writeFileSync} from 'node:fs'; import {join} from 'node:path'; const out=process.argv[process.argv.indexOf('--outDir')+1]; writeFileSync(process.env.PARITY_SEEN, JSON.stringify(${JSON.stringify(seen)}.filter((p) => existsSync(join('../..', p))))); writeFileSync(join(out,'index.html'),'built');`,
    );
    write('games/a/dist/index.html', 'built');
    git('init');
    git('add', '-A');
    git('commit', '-m', 'fixture');
    vi.stubEnv('PARITY_SEEN', join(report, 'seen.json'));
    const game = join(root, 'games/a');
    expect(await verifyLocalBuild(root, game, join(game, 'dist'), git('rev-parse', 'HEAD'))).toEqual({
      fingerprint: buildFingerprint(join(game, 'dist')),
    });
    expect(JSON.parse(readFileSync(join(report, 'seen.json'), 'utf8'))).toEqual(seen.slice(0, 3));
  } finally {
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
    rmSync(report, { recursive: true, force: true });
  }
}, 180_000);

it('rebuilds a root-registered overlay with its upstream files and its own lockfile', async () => {
  const root = mkdtempSync(join(tmpdir(), 'parity-overlay-'));
  const overlay = join(root, 'ogm');
  try {
    const git = (...args: string[]) =>
      execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', ...args], {
        cwd: root,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim();
    mkdirSync(join(root, 'game'));
    mkdirSync(join(overlay, 'dist'), { recursive: true });
    // The upstream package is deliberately uninstalled and has no lockfile. Its dependencies must never be selected.
    writeFileSync(
      join(root, 'package.json'),
      JSON.stringify({ dependencies: { 'left-pad': '1.3.0' }, scripts: { build: 'exit 42' } }),
    );
    writeFileSync(join(root, 'pnpm-workspace.yaml'), "packages: ['game/*']\n");
    writeFileSync(join(root, 'game/input.txt'), 'upstream bytes');
    writeFileSync(join(overlay, '.gitignore'), 'dist/\nworker-store/\nnode_modules/\n');
    writeFileSync(join(overlay, '.npmrc'), 'ignore-workspace=true\nstore-dir=./worker-store\n');
    writeFileSync(join(overlay, 'gm.manifest.json'), '{}');
    writeFileSync(join(overlay, 'package.json'), JSON.stringify({ scripts: { build: 'node build.mjs' } }));
    writeFileSync(join(overlay, 'pnpm-lock.yaml'), "lockfileVersion: '9.0'\nimporters:\n  .: {}\n");
    writeFileSync(
      join(overlay, 'build.mjs'),
      `import {copyFileSync} from 'node:fs'; import {join} from 'node:path'; const out=process.argv[process.argv.indexOf('--outDir')+1]; copyFileSync('../game/input.txt', join(out,'index.html'));`,
    );
    writeFileSync(join(overlay, 'dist/index.html'), 'upstream bytes');
    git('init');
    git('add', '-A');
    git('commit', '-m', 'overlay fixture');
    const head = git('rev-parse', 'HEAD');
    const dist = join(overlay, 'dist');
    expect(await verifyLocalBuild(root, overlay, dist, head)).toEqual({ fingerprint: buildFingerprint(dist) });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 180_000);
