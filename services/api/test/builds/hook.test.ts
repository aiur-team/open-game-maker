import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import type { AddressInfo } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { env } from 'node:process';

import { serve } from '@hono/node-server';
import { beforeRemove, beforeRun } from './hook-script-fixture.js';
import { StableIdSchema } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { describe, expect, it, vi } from 'vitest';

import { publishStaged } from '../../src/builds/publish.js';
import { findJob } from '../../src/jobs/repo.js';
import { createApp } from '../../src/app/app.js';
import { buildRoutes } from '../../src/builds/routes.js';
import { managedTicketAccess } from '../../src/internal/bundle.js';
import { builtFiles, completeRun, gamesHost, ids, jobState, REPO, SECRET, TICKET, world } from './fixtures.js';
import { FsBaseDocSource } from '../../src/design/base-doc.js';
import { releaseRuntimeFor } from '../../src/releases/routes.js';
import { RightsCheckUnavailable } from '../../src/releases/rights.js';

// aiur daemons run hooks with plain git; drop an agent workspace's git guard from PATH.
const HOOK_PATH = (env.PATH ?? '')
  .split(':')
  .filter((dir) => !dir.includes('/.aiur-runtime/'))
  .join(':');

const COPY_WEB = "import { cpSync } from 'node:fs';\ncpSync('web', 'dist', { recursive: true });\n";

// A workspace as the agent leaves it: a committed game repo whose `pnpm run build` (here `node build.mjs`) writes dist/.
function workspace(build = COPY_WEB, test = "node -e \"require('fs').accessSync('dist/index.html')\"") {
  const dir = mkdtempSync(join(tmpdir(), 'ogm-hook-build-ws-'));
  const built = builtFiles();
  mkdirSync(join(dir, 'web'));
  cpSync(join(built, 'index.html'), join(dir, 'web', 'index.html'));
  cpSync(join(built, 'assets'), join(dir, 'web', 'assets'), { recursive: true });
  cpSync(join(built, 'credits.json'), join(dir, 'web', 'credits.json'));
  cpSync(join(built, 'manifest.json'), join(dir, 'manifest.json'));
  cpSync(join(built, 'design'), join(dir, 'design'), { recursive: true });
  writeFileSync(join(dir, 'build.mjs'), build);
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify({
      name: 'fixture',
      private: true,
      packageManager: 'pnpm@10.33.0',
      scripts: { build: 'node build.mjs', test },
    }),
  );
  // A machine's global pnpm can differ from the pin above. Run the installed one; never download another mid-test.
  writeFileSync(join(dir, '.npmrc'), 'manage-package-manager-versions=false\n');
  writeFileSync(join(dir, '.gitignore'), 'dist/\n.gm/\n.test-bin/\n');
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'aiur/12');
  git('add', '-A');
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'double jump');
  return { dir, sha: git('rev-parse', 'HEAD') };
}

async function runHook(cwd: string, api: string, extra: Record<string, string> = {}, runBefore = false) {
  if (runBefore) {
    mkdirSync(join(cwd, '.claude/skills/gm-release-version'), { recursive: true });
    writeFileSync(join(cwd, '.claude/skills/gm-release-version/SKILL.md'), 'fixture');
  }
  const secretFile = join(mkdtempSync(join(tmpdir(), 'ogm-hook-secret-')), 'hook-secret');
  writeFileSync(secretFile, SECRET);
  const bin = mkdtempSync(join(tmpdir(), 'ogm-hook-bin-'));
  writeFileSync(
    join(bin, 'codex'),
    [
      '#!/usr/bin/env bash',
      'sandbox-helper || exit 42',
      'printf "%s\\0" "$@" >> "$(dirname "$0")/sandbox-arguments"',
      'for fd in /proc/$$/fd/*; do [[ "$(readlink "$fd" 2>/dev/null)" != "$PWD/.gm" ]] || exit 42; done',
      'inherit=core',
      'while [[ "$1" != -- ]]; do',
      '  [[ "$1" != \'shell_environment_policy.inherit="all"\' ]] || inherit=all',
      '  shift',
      'done',
      // The daemon's profile drops these build variables unless the launcher overrides inheritance.
      'if [[ "$inherit" = core ]]; then unset NODE_ENV OGM_BUILD_OUTPUT_DIR npm_config_cache; fi',
      'shift',
      'exec "$@"',
    ].join('\n'),
  );
  chmodSync(join(bin, 'codex'), 0o755);
  writeFileSync(join(bin, 'sandbox-helper'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const stager = join(bin, 'stage.mjs');
  const assets = join(bin, 'assets');
  const blobs = join(bin, 'blobs');
  mkdirSync(assets);
  mkdirSync(blobs);
  writeFileSync(
    stager,
    [
      'import { mkdirSync } from "node:fs";',
      'const expected = process.env.TEST_EXPECTED_STAGING_MODE;',
      'if (expected !== undefined && (process.argv[7] ?? "") !== expected) throw new Error("wrong staging mode");',
      'if (expected === "--standalone" && process.argv[5] !== "") throw new Error("standalone needs an empty blob root");',
      'if (expected === "" && !process.argv[5]) throw new Error("folder staging needs a blob root");',
      'mkdirSync(process.argv[3]+"/blob-store", { recursive: true });',
    ].join('\n'),
  );
  writeFileSync(
    join(bin, 'publish-release-notes-helper.js'),
    'process.stdout.write(JSON.stringify({baseReleaseId:null,baseSha:null,entries:[]}));',
  );
  const child = spawn('bash', ['-c', `${runBefore ? `${beforeRun()}\n` : ''}${beforeRemove()}`], {
    cwd,
    env: {
      HOME: cwd,
      // The hook runs `pnpm run build`; reuse corepack's cache rather than downloading pnpm into the fake HOME.
      COREPACK_HOME: env.COREPACK_HOME ?? join(homedir(), '.cache', 'node', 'corepack'),
      AIUR_HOOK_TICKET_IDENTIFIER: TICKET,
      OGM_HOOK_SECRET_FILE: secretFile,
      OGM_INTERNAL_URL: api,
      OGM_PUBLISH_STAGER: stager,
      OGM_PUBLISH_ASSETS: assets,
      OGM_PUBLISH_BLOBS: blobs,
      ...extra,
      PATH: `${extra.TEST_UNTRUSTED_BIN ? `${extra.TEST_UNTRUSTED_BIN}:` : ''}${bin}:${extra.PATH ?? HOOK_PATH}`,
    },
  });
  let stderr = '';
  child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString()));
  const status = await new Promise<number | null>((resolve) => child.on('close', resolve));
  const argsLog = join(bin, 'sandbox-arguments');
  const sandboxArgs = existsSync(argsLog) ? readFileSync(argsLog, 'utf8').split('\0').filter(Boolean) : [];
  rmSync(bin, { recursive: true, force: true });
  return { status, stderr, secretFile, sandboxArgs };
}

async function serveApi(app: ReturnType<typeof world>['app']) {
  const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 });
  await new Promise((resolve) => server.once('listening', resolve));
  return {
    base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

function hookWorld() {
  const fixture = world();
  fixture.deps.sqlite.prepare('UPDATE games SET github_path = ? WHERE id = ?').run('', ids.game);
  return fixture;
}

describe('before_remove hook to a playable build', () => {
  it('denies canonical host asset stores and allows the staged copies', async () => {
    const { app } = hookWorld();
    const api = await serveApi(app);
    const { dir } = workspace(
      'import { accessSync } from "node:fs";\naccessSync(process.env.OGM_BLOB_ROOT);\n' + COPY_WEB,
    );
    const stores = mkdtempSync(join(tmpdir(), 'ogm-hook-store-roots-'));
    const assets = join(stores, 'assets');
    const blobs = join(stores, 'blobs');
    const assetsAlias = join(stores, 'assets-alias');
    const blobsAlias = join(stores, 'blobs-alias');
    try {
      mkdirSync(assets);
      mkdirSync(blobs);
      symlinkSync(assets, assetsAlias);
      symlinkSync(blobs, blobsAlias);
      const hook = await runHook(dir, api.base, {
        OGM_PUBLISH_ASSETS: assetsAlias,
        OGM_PUBLISH_BLOBS: blobsAlias,
        TEST_EXPECTED_STAGING_MODE: '--standalone',
      });
      expect(hook.sandboxArgs).toContain(`permissions.gamebuilder.filesystem.${JSON.stringify(assets)}="deny"`);
      expect(hook.sandboxArgs).toContain(`permissions.gamebuilder.filesystem.${JSON.stringify(blobs)}="deny"`);
      const history = join(dirname(hook.secretFile), 'generated-asset-history');
      expect(hook.sandboxArgs).toContain(`permissions.gamebuilder.filesystem.${JSON.stringify(history)}="deny"`);
      expect(hook.sandboxArgs).toContainEqual(expect.stringMatching(/\/\.gm\/publish-assets\.[^"]+"="write"$/u));
      expect(hook.stderr).toContain('build upload: HTTP 202');
    } finally {
      await api.close();
      rmSync(dir, { recursive: true, force: true });
      rmSync(stores, { recursive: true, force: true });
    }
  }, 120_000);

  it('keeps both versions and uploads when a generated asset changes during the build', async () => {
    const { app } = hookWorld();
    const api = await serveApi(app);
    const { dir } = workspace(
      "import {cpSync,mkdirSync,writeFileSync} from 'node:fs'; mkdirSync('public/a',{recursive:true}); writeFileSync('public/a/asset','current'); cpSync('web','dist',{recursive:true});",
    );
    try {
      writeFileSync(join(dir, '.gitignore'), 'dist/\n.gm/\npublic/a/\n');
      execFileSync('git', ['-C', dir, 'add', '.gitignore']);
      execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'ignore output']);
      mkdirSync(join(dir, 'public/a'), { recursive: true });
      writeFileSync(join(dir, 'public/a/asset'), 'previous');
      const hook = await runHook(dir, api.base);
      expect(hook.stderr).toContain('previous generated assets retained on the daemon host');
      expect(hook.stderr).toContain('build upload: HTTP 202');
      expect(readFileSync(join(dir, 'public/a/asset'), 'utf8')).toBe('current');
      const historyRoot = join(dirname(hook.secretFile), 'generated-asset-history');
      const stash = readdirSync(historyRoot)[0]!;
      expect(readFileSync(join(historyRoot, stash, 'files/public/a/asset'), 'utf8')).toBe('previous');
    } finally {
      await api.close();
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);

  it('passes the preview base and mode to a standalone pnpm build', async () => {
    const { app } = hookWorld();
    const api = await serveApi(app);
    const { dir } = workspace(
      'if (!process.argv.includes("--base=./") || !process.argv.includes("--mode=published")) throw Error("missing preview options");\n' +
        COPY_WEB,
    );
    try {
      const hook = await runHook(dir, api.base);
      expect(hook.stderr).toContain('build upload: HTTP 202');
    } finally {
      await api.close();
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);

  it('leaves generated files untouched when durable backup storage is unavailable', async () => {
    const { app } = hookWorld();
    const api = await serveApi(app);
    const { dir } = workspace("throw new Error('build must not run')");
    const daemonDir = mkdtempSync(join(tmpdir(), 'ogm-hook-backup-unavailable-'));
    const secretFile = join(daemonDir, 'hook-secret');
    writeFileSync(secretFile, SECRET);
    writeFileSync(join(daemonDir, 'generated-asset-history'), 'not a directory');
    try {
      writeFileSync(join(dir, '.gitignore'), 'dist/\n.gm/\npublic/a/\n');
      execFileSync('git', ['-C', dir, 'add', '.gitignore']);
      execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'ignore output']);
      mkdirSync(join(dir, 'public/a'), { recursive: true });
      writeFileSync(join(dir, 'public/a/asset'), 'previous');
      const hook = await runHook(dir, api.base, { OGM_HOOK_SECRET_FILE: secretFile });
      expect(hook.stderr).toContain('persistent generated asset backup unavailable');
      expect(hook.stderr).not.toContain('build upload: HTTP 202');
      expect(readFileSync(join(dir, 'public/a/asset'), 'utf8')).toBe('previous');
    } finally {
      await api.close();
      rmSync(dir, { recursive: true, force: true });
      rmSync(daemonDir, { recursive: true, force: true });
    }
  }, 120_000);

  it('keeps the original outside the workspace even when the build does not regenerate it', async () => {
    const { app } = hookWorld();
    const api = await serveApi(app);
    const { dir } = workspace();
    try {
      writeFileSync(join(dir, '.gitignore'), 'dist/\n.gm/\npublic/a/\n');
      execFileSync('git', ['-C', dir, 'add', '.gitignore']);
      execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'ignore output']);
      mkdirSync(join(dir, 'public/a'), { recursive: true });
      writeFileSync(join(dir, 'public/a/asset'), 'previous');
      const hook = await runHook(dir, api.base);
      expect(hook.stderr).toContain('build upload: HTTP 202');
      const historyRoot = join(dirname(hook.secretFile), 'generated-asset-history');
      const stash = readdirSync(historyRoot)[0]!;
      rmSync(dir, { recursive: true, force: true });
      expect(readFileSync(join(historyRoot, stash, 'files/public/a/asset'), 'utf8')).toBe('previous');
    } finally {
      await api.close();
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);

  it('retains tracked source if a hook build changes it and refuses upload', async () => {
    const { app } = hookWorld();
    const api = await serveApi(app);
    const { dir } = workspace(
      "import {writeFileSync} from 'node:fs'; writeFileSync('public/assets/source', 'changed');",
    );
    try {
      mkdirSync(join(dir, 'public/assets'), { recursive: true });
      writeFileSync(join(dir, 'public/assets/source'), 'original');
      execFileSync('git', ['-C', dir, 'add', 'public/assets/source']);
      execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'track asset']);
      const hook = await runHook(dir, api.base);
      expect(hook.stderr).not.toContain('build upload: HTTP 202');
      const historyRoot = join(dirname(hook.secretFile), 'generated-asset-history');
      const stash = readdirSync(historyRoot)[0]!;
      rmSync(dir, { recursive: true, force: true });
      expect(readFileSync(join(historyRoot, stash, 'tracked/public/assets/source'), 'utf8')).toBe('original');
      expect(readFileSync(join(historyRoot, stash, 'changed-tracked/public/assets/source'), 'utf8')).toBe('changed');
    } finally {
      await api.close();
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);

  it('does not archive tracked asset changes through a linked parent', async () => {
    const { app } = hookWorld();
    const api = await serveApi(app);
    const { dir } = workspace(
      "import { renameSync, symlinkSync } from 'node:fs';\n" +
        "renameSync('public/assets', 'public/previous');\n" +
        "symlinkSync('../alternate', 'public/assets');\n" +
        COPY_WEB,
    );
    try {
      mkdirSync(join(dir, 'public/assets'), { recursive: true });
      mkdirSync(join(dir, 'alternate'));
      writeFileSync(join(dir, 'public/assets/source'), 'original');
      writeFileSync(join(dir, 'alternate/source'), 'other fixture');
      execFileSync('git', ['-C', dir, 'add', 'public/assets/source', 'alternate/source']);
      execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'track assets']);
      const hook = await runHook(dir, api.base);
      expect(hook.stderr).not.toContain('build upload: HTTP 202');
      const historyRoot = join(dirname(hook.secretFile), 'generated-asset-history');
      const stash = readdirSync(historyRoot)[0]!;
      expect(readFileSync(join(historyRoot, stash, 'tracked/public/assets/source'), 'utf8')).toBe('original');
      expect(existsSync(join(historyRoot, stash, 'changed-tracked/public/assets/source'))).toBe(false);
    } finally {
      await api.close();
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);

  it('stages and publishes an npm fork job at the reviewed source revision', async () => {
    const { deps, app } = hookWorld();
    const api = await serveApi(app);
    const { dir } = workspace();
    const protectedDir = mkdtempSync(join(tmpdir(), 'ogm-hook-lock-target-'));
    try {
      const npm = join(dirname(realpathSync(process.execPath)), 'npm');
      const store = join(protectedDir, 'store');
      const home = join(protectedDir, 'home');
      const repoHash = createHash('sha256').update(REPO.toLowerCase()).digest('hex');
      const config = join(home, '.config', 'ogm');
      const seed = join(config, 'npm-cache');
      const daemonDir = join(config, 'daemons', 'castle-game');
      const secretFile = join(daemonDir, 'hook-secret');
      const scopedCache = join(seed, repoHash, 'castle-game');
      const unscopedCache = join(seed, 'castle-game');
      const sharedCache = join(store, 'npm-cache', repoHash, 'castle-game');
      mkdirSync(scopedCache, { recursive: true });
      mkdirSync(unscopedCache, { recursive: true });
      mkdirSync(sharedCache, { recursive: true });
      mkdirSync(daemonDir, { recursive: true });
      writeFileSync(secretFile, SECRET);
      writeFileSync(join(scopedCache, 'package-marker'), 'own-cache');
      writeFileSync(join(unscopedCache, 'package-marker'), 'unscoped-cache');
      writeFileSync(join(sharedCache, 'package-marker'), 'shared-cache');
      writeFileSync(join(protectedDir, 'pnpm'), '#!/bin/sh\nprintf "%s\\n" "$TEST_PNPM_STORE"\n', { mode: 0o755 });
      writeFileSync(join(dir, '.ogm-build.json'), '{"version":1,"packageManager":"npm"}');
      writeFileSync(join(dir, 'ogm-manifest.json'), readFileSync(join(dir, 'manifest.json')));
      writeFileSync(join(dir, 'ogm-design.json'), readFileSync(join(dir, 'design/design.json')));
      writeFileSync(join(dir, 'manifest.json'), '{"upstream":true}');
      writeFileSync(join(dir, 'design/design.json'), '{"upstream":true}');
      // Imported repositories need not have OGM's scratch paths in their .gitignore.
      writeFileSync(
        join(dir, '.gitignore'),
        '.test-bin/\n.claude/\nsettings.local\npublic/a/\npublic/assets/*\n!public/assets/upstream.txt\n',
      );
      mkdirSync(join(dir, 'public/assets'), { recursive: true });
      writeFileSync(join(dir, 'public/assets/upstream.txt'), 'upstream source');
      writeFileSync(
        join(dir, 'build.mjs'),
        [
          "import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';",
          "if (existsSync('public/a/asset')) throw Error('stale generated asset');",
          "if (readFileSync('public/assets/upstream.txt', 'utf8') !== 'upstream source') throw Error('lost source');",
          "if (readFileSync(process.env.npm_config_cache + '/package-marker', 'utf8') !== 'own-cache') throw Error('wrong npm cache');",
          "if (process.env.NODE_ENV !== 'production') throw Error('wrong build environment');",
          "mkdirSync('public/a', { recursive: true });",
          "mkdirSync('public/assets', { recursive: true });",
          "writeFileSync('public/a/asset', 'previous generation');",
          "writeFileSync('public/assets/manifest.json', 'generated');",
          'const out = process.env.OGM_BUILD_OUTPUT_DIR;',
          "cpSync('web', out, { recursive: true });",
          "mkdirSync(out + '/design', { recursive: true });",
          "cpSync('ogm-manifest.json', out + '/manifest.json');",
          "cpSync('ogm-design.json', out + '/design/design.json');",
        ].join('\n'),
      );
      rmSync(join(dir, 'manifest.json'));
      execFileSync(
        npm,
        ['install', '--package-lock-only', '--ignore-scripts', '--offline', '--no-audit', '--no-fund'],
        {
          cwd: dir,
          env: { PATH: `${dirname(npm)}:${HOOK_PATH}`, HOME: dir },
        },
      );
      execFileSync('git', ['-C', dir, 'add', '-A']);
      execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'npm fork']);
      const sha = execFileSync('git', ['-C', dir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
      mkdirSync(join(dir, '.claude/skills/gm-core'), { recursive: true });
      writeFileSync(join(dir, '.claude/skills/gm-core/SKILL.md'), 'injected skill');
      mkdirSync(join(dir, '.gm/context'), { recursive: true });
      writeFileSync(join(dir, '.gm/context/preview.json'), '{}');
      writeFileSync(join(dir, '.git/info/exclude'), 'logs/\n.aiur-runtime/\n.claude/settings.local.json\n');
      mkdirSync(join(dir, 'logs'));
      mkdirSync(join(dir, '.aiur-runtime'));
      writeFileSync(join(dir, 'logs/worker.log'), 'workspace log');
      writeFileSync(join(dir, '.aiur-runtime/state'), 'workspace state');
      writeFileSync(join(dir, '.claude/settings.local.json'), '{}');
      const protectedFile = join(protectedDir, 'keep');
      writeFileSync(protectedFile, 'do not truncate');
      symlinkSync(protectedFile, join(dir, '.gm/fork-build.lock'));
      writeFileSync(join(dir, 'settings.local'), 'uncommitted build input');
      const dirty = await runHook(dir, api.base, { PATH: `${dirname(npm)}:${HOOK_PATH}` });
      expect(dirty.stderr).toContain('game source is not clean');
      expect(dirty.stderr).not.toContain('build upload: HTTP 202');
      rmSync(join(dir, 'settings.local'));
      mkdirSync(join(dir, 'public/a'), { recursive: true });
      writeFileSync(join(dir, 'public/a/asset'), 'previous generation');
      const localBin = join(dir, 'node_modules/.bin');
      mkdirSync(localBin, { recursive: true });
      writeFileSync(join(localBin, 'codex'), '#!/bin/sh\nexit 42\n', { mode: 0o755 });
      writeFileSync(join(localBin, 'sandbox-helper'), '#!/bin/sh\nexit 42\n', { mode: 0o755 });
      const hook = await runHook(dir, api.base, {
        HOME: home,
        OGM_HOOK_SECRET_FILE: secretFile,
        TEST_EXPECTED_STAGING_MODE: '--standalone',
        TEST_PNPM_STORE: store,
        TEST_UNTRUSTED_BIN: localBin,
        PATH: `${protectedDir}:${dirname(npm)}:${HOOK_PATH}`,
      });
      expect(hook.stderr).toContain('build upload: HTTP 202');
      expect(hook.sandboxArgs).toContain(`permissions.gamebuilder.filesystem.${JSON.stringify(config)}="deny"`);
      const history = join(daemonDir, 'generated-asset-history');
      expect(hook.sandboxArgs).not.toContain(`permissions.gamebuilder.filesystem.${JSON.stringify(history)}="deny"`);
      expect(readFileSync(protectedFile, 'utf8')).toBe('do not truncate');
      expect(readFileSync(join(dir, 'public/a/asset'), 'utf8')).toBe('previous generation');
      completeRun(deps);
      const outcome = await publishStaged(deps, ids.job);
      expect(outcome?.state).toBe('done');
      const buildId = outcome?.state === 'done' ? outcome.buildId : '';
      expect(deps.sqlite.prepare('SELECT git_sha FROM builds WHERE id = ?').get(buildId)).toEqual({ git_sha: sha });
      expect(
        JSON.parse(readFileSync(join(deps.config.gamesRoot, ids.game, buildId, 'manifest.json'), 'utf8')),
      ).toMatchObject({ id: 'fixture' });
    } finally {
      await api.close();
      rmSync(dir, { recursive: true, force: true });
      rmSync(protectedDir, { recursive: true, force: true });
    }
  }, 120_000);

  it('rejects a standalone build that leaves only the npm install output', async () => {
    const { deps, app } = hookWorld();
    const api = await serveApi(app);
    const { dir } = workspace();
    const bin = mkdtempSync(join(tmpdir(), 'ogm-hook-npm-install-output-'));
    try {
      writeFileSync(
        join(bin, 'npm'),
        '#!/bin/sh\ncase "$1 $2" in\n  "ci --offline") cp -R web dist && cp -R manifest.json design dist ;;\n  "run build") exit 0 ;;\n  "run test") test -f dist/index.html ;;\n  *) exit 1 ;;\nesac\n',
        { mode: 0o755 },
      );
      writeFileSync(join(dir, '.ogm-build.json'), '{"version":1,"packageManager":"npm"}');
      writeFileSync(join(dir, 'package-lock.json'), '{}');
      execFileSync('git', ['-C', dir, 'add', '-A']);
      execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'npm fork']);
      const sha = execFileSync('git', ['-C', dir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
      const hook = await runHook(dir, api.base, { PATH: `${bin}:${HOOK_PATH}` });
      expect(hook.stderr).not.toContain('build upload:');
      const record = deps.sqlite.prepare('SELECT checks_json FROM publish_checks WHERE git_sha = ?').get(sha) as {
        checks_json: string;
      };
      expect(JSON.parse(record.checks_json)).toEqual(
        expect.arrayContaining([
          { name: 'dependency install', result: 'passed' },
          { name: 'npm run build', result: 'passed' },
          { name: 'production snapshot', result: 'failed' },
        ]),
      );
    } finally {
      await api.close();
      rmSync(dir, { recursive: true, force: true });
      rmSync(bin, { recursive: true, force: true });
    }
  }, 120_000);

  it.each(['npm', 'pnpm'])(
    'keeps standalone %s smoke reports out of the source check',
    async (manager) => {
      const { app } = hookWorld();
      const api = await serveApi(app);
      const { dir } = workspace(COPY_WEB, 'gm test');
      const bin = mkdtempSync(join(tmpdir(), 'ogm-hook-smoke-test-'));
      try {
        if (manager === 'npm') {
          writeFileSync(join(dir, '.ogm-build.json'), '{"version":1,"packageManager":"npm"}');
          writeFileSync(join(dir, 'package-lock.json'), '{}');
          const packageFile = join(dir, 'package.json');
          const pkg = JSON.parse(readFileSync(packageFile, 'utf8'));
          pkg.scripts['ogm:test-build'] = 'node build.mjs';
          writeFileSync(packageFile, JSON.stringify(pkg));
        }
        writeFileSync(
          join(bin, manager),
          [
            '#!/bin/sh',
            'case "$1 $2" in',
            '  "ci --offline") exit 0 ;;',
            '  "run build") mkdir -p dist && cp -R web/. manifest.json design dist/ ;;',
            '  "run ogm:test-build"|"exec vite") [ ! -e dist ] && mkdir dist && cp -R web/. manifest.json design dist/ ;;',
            '  "run test")',
            '    shift 2',
            `    if [ "$#" -gt 0 ] && [ "${manager}" = npm ]; then [ "$1" = -- ] || exit 1; shift; fi`,
            '    exec gm test "$@" ;;',
            '  *) exit 1 ;;',
            'esac',
          ].join('\n'),
          { mode: 0o755 },
        );
        writeFileSync(
          join(bin, 'gm'),
          [
            '#!/bin/sh',
            '[ "$1" = test ] || exit 1',
            'shift',
            'out=shots/test',
            'if [ "$#" -gt 0 ]; then',
            '  [ "$#" -eq 2 ] && [ "$1" = --out ] && [ -f "$TMPDIR/loopback-ready" ] || exit 1',
            '  out=$2',
            'fi',
            'mkdir -p "$out" && printf "fixture report\n" > "$out/gate.json"',
          ].join('\n'),
          { mode: 0o755 },
        );
        writeFileSync(
          join(bin, 'unshare'),
          '#!/bin/sh\n[ "$1" = -rn ] || exit 1\nshift\nexport TEST_LOOPBACK_NAMESPACE=ready\nexec "$@"\n',
          { mode: 0o755 },
        );
        writeFileSync(
          join(bin, 'ip'),
          '#!/bin/sh\n[ "$TEST_LOOPBACK_NAMESPACE" = ready ] && [ "$*" = "link set lo up" ] && touch "$TMPDIR/loopback-ready"\n',
          { mode: 0o755 },
        );
        writeFileSync(join(dir, '.gitignore'), 'dist/\n.gm/\nshots/\n');
        execFileSync('git', ['-C', dir, 'add', '-A']);
        execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'smoke test']);
        const hook = await runHook(dir, api.base, { PATH: `${bin}:${HOOK_PATH}` });
        expect(hook.stderr).toContain('build upload: HTTP 202');
        expect(existsSync(join(dir, 'shots'))).toBe(false);
        expect(hook.sandboxArgs.filter((arg) => arg === 'permissions.gamebuilder.network.enabled=true')).toHaveLength(
          1,
        );
        expect(hook.sandboxArgs.filter((arg) => arg === '--sandbox-state-disable-network')).toHaveLength(
          manager === 'npm' ? 3 : 2,
        );
      } finally {
        await api.close();
        rmSync(dir, { recursive: true, force: true });
        rmSync(bin, { recursive: true, force: true });
      }
    },
    120_000,
  );

  it('rejects an npm test build that leaves no fresh output', async () => {
    const { deps, app } = hookWorld();
    const api = await serveApi(app);
    const { dir } = workspace(COPY_WEB, 'gm test');
    const bin = mkdtempSync(join(tmpdir(), 'ogm-hook-test-bin-'));
    try {
      const npmDir = dirname(realpathSync(process.execPath));
      writeFileSync(join(bin, 'gm'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
      writeFileSync(join(dir, '.ogm-build.json'), '{"version":1,"packageManager":"npm"}');
      writeFileSync(
        join(dir, 'package-lock.json'),
        JSON.stringify({ name: 'fixture', lockfileVersion: 3, requires: true, packages: { '': { name: 'fixture' } } }),
      );
      const packageFile = join(dir, 'package.json');
      const pkg = JSON.parse(readFileSync(packageFile, 'utf8'));
      pkg.scripts['ogm:test-build'] = 'node -e ""';
      writeFileSync(packageFile, JSON.stringify(pkg));
      execFileSync('git', ['-C', dir, 'add', '-A']);
      execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'npm fork']);
      const sha = execFileSync('git', ['-C', dir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
      const hook = await runHook(dir, api.base, { PATH: `${bin}:${npmDir}:${HOOK_PATH}` });
      expect(hook.stderr).not.toContain('build upload:');
      const record = deps.sqlite.prepare('SELECT checks_json FROM publish_checks WHERE git_sha = ?').get(sha) as {
        checks_json: string;
      };
      expect(JSON.parse(record.checks_json)).toContainEqual({ name: 'test-mode build', result: 'failed' });
    } finally {
      await api.close();
      rmSync(dir, { recursive: true, force: true });
      rmSync(bin, { recursive: true, force: true });
    }
  }, 120_000);

  it('authorizes the upload with its real ticket grant and removes it afterwards', async () => {
    const { deps } = world();
    deps.sqlite
      .prepare('UPDATE games SET github_owner = ?, github_repo = ?, github_path = ? WHERE id = ?')
      .run('everdred-games', 'gm-g2', '', ids.game);
    const home = mkdtempSync(join(tmpdir(), 'ogm-grant-home-'));
    const daemonDir = join(home, '.config/ogm/daemons/shared-daemon');
    mkdirSync(daemonDir, { recursive: true });
    const secretFile = join(daemonDir, 'hook-secret');
    writeFileSync(secretFile, SECRET);
    deps.db
      .insert(schema.gameDaemons)
      .values({
        slug: 'shared-daemon',
        repo: REPO,
        checkoutPath: '/fixture',
        unit: 'fixture',
        envFile: '/fixture',
        port: 4101,
        status: 'running',
        createdAt: '2026-11-01T00:00:00Z',
      })
      .run();
    const access = managedTicketAccess(home);
    let captured: [string, string, string, string] | undefined;
    const app = createApp(deps);
    app.route(
      '/internal',
      buildRoutes({
        daemonForSecret: async (secret) => (secret === SECRET ? REPO : null),
        gameForSecret: async () => ({ repo: REPO, slug: 'shared-daemon' }),
        ticketAccess: async (token, hash, repo, ticket, requestDeps) => {
          captured = [token, hash, repo, ticket];
          return access(token, hash, repo, ticket, requestDeps);
        },
      }),
    );
    const api = await serveApi(app);
    const { dir } = workspace();
    try {
      const hook = await runHook(dir, api.base, { OGM_HOOK_SECRET_FILE: secretFile });
      expect(hook.stderr).toContain('build upload: HTTP 202');
      expect(captured).toBeDefined();
      expect(await access(...captured!, deps)).toBeNull();
    } finally {
      await api.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
  it('does not automatically release when its job is cancelled during release preparation', async () => {
    const { deps, app } = hookWorld();
    deps.sqlite.prepare("UPDATE games SET visibility = 'listed' WHERE id = ?").run(ids.game);
    const runtime = releaseRuntimeFor(deps);
    runtime.source = new FsBaseDocSource(deps.config.gamesRoot);
    runtime.commit.execute = async (op) => {
      if (op.kind === 'release') deps.sqlite.prepare("UPDATE jobs SET state = 'cancelled' WHERE id = ?").run(ids.job);
      return { ok: true, sha: 'c'.repeat(40) };
    };
    const api = await serveApi(app);
    const { dir } = workspace();
    try {
      await runHook(dir, api.base);
      completeRun(deps);
      await publishStaged(deps, ids.job);
      expect(jobState(deps)).toBe('cancelled');
      expect(deps.db.select().from(schema.releases).all()).toEqual([]);
    } finally {
      await api.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
  it('logs the missing rights checker path when auto-publish fails', async () => {
    const { deps, app } = hookWorld();
    deps.sqlite.prepare("UPDATE games SET visibility = 'listed' WHERE id = ?").run(ids.game);
    const runtime = releaseRuntimeFor(deps);
    runtime.source = new FsBaseDocSource(deps.config.gamesRoot);
    runtime.checkRights = async () => {
      throw new RightsCheckUnavailable('missing', '/checkout/gm.js');
    };
    const log = vi.spyOn(deps, 'log');
    const api = await serveApi(app);
    const { dir } = workspace();
    try {
      await runHook(dir, api.base);
      completeRun(deps);
      expect(await publishStaged(deps, ids.job)).toMatchObject({ state: 'failed', reason: 'auto_publish_failed' });
      expect(log).toHaveBeenCalledWith(
        expect.objectContaining({ event: 'build_auto_publish_failed', cliPath: '/checkout/gm.js' }),
      );
    } finally {
      await api.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
  it('logs which release gate refused an auto-publish, with its verdict', async () => {
    const { deps, app } = hookWorld();
    deps.sqlite.prepare("UPDATE games SET visibility = 'listed' WHERE id = ?").run(ids.game);
    const runtime = releaseRuntimeFor(deps);
    runtime.source = new FsBaseDocSource(deps.config.gamesRoot);
    runtime.checkRights = async () => [{ code: 'rights', detail: 'not redistributable' }];
    const log = vi.spyOn(deps, 'log');
    const api = await serveApi(app);
    const { dir } = workspace();
    try {
      await runHook(dir, api.base);
      completeRun(deps);
      expect(await publishStaged(deps, ids.job)).toMatchObject({ state: 'failed', reason: 'auto_publish_failed' });
      expect(log).toHaveBeenCalledWith(
        expect.objectContaining({
          event: 'build_auto_publish_failed',
          reason: 'ReleaseError',
          code: 'rights',
          rights: [{ code: 'rights', detail: 'not redistributable' }],
        }),
      );
    } finally {
      await api.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
  // #1786: restorebound failed 47 times printing only auto_publish_failed; the refused files were in the log alone.
  it('returns and stores each refused file when the rights gate blocks an auto-publish', async () => {
    const { deps, app } = hookWorld();
    deps.sqlite.prepare("UPDATE games SET visibility = 'listed' WHERE id = ?").run(ids.game);
    const runtime = releaseRuntimeFor(deps);
    runtime.source = new FsBaseDocSource(deps.config.gamesRoot);
    runtime.checkRights = async () => [
      { code: 'rights', path: 'games/blobs/card.png', detail: 'blobs/card: locked asset file is missing' },
    ];
    const api = await serveApi(app);
    const { dir } = workspace();
    try {
      await runHook(dir, api.base);
      completeRun(deps);
      const errors = ['games/blobs/card.png: blobs/card: locked asset file is missing'];
      expect(await publishStaged(deps, ids.job)).toEqual({ state: 'failed', reason: 'auto_publish_failed', errors });
      expect(findJob(deps.db, ids.job).failureReasons).toEqual(errors);
    } finally {
      await api.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
  it('publishes a listed game after its checks and records the candidate SHA', async () => {
    const { deps, app } = hookWorld();
    deps.sqlite.prepare("UPDATE games SET visibility = 'listed' WHERE id = ?").run(ids.game);
    releaseRuntimeFor(deps).source = new FsBaseDocSource(deps.config.gamesRoot);
    const api = await serveApi(app);
    const { dir, sha } = workspace();
    try {
      await runHook(dir, api.base);
      completeRun(deps);
      const outcome = await publishStaged(deps, ids.job);
      expect(outcome?.state).toBe('done');
      const game = deps.sqlite.prepare('SELECT published_release_id FROM games WHERE id = ?').get(ids.game) as {
        published_release_id: string | null;
      };
      expect(game.published_release_id).not.toBeNull();
      expect(StableIdSchema.safeParse(deps.db.select().from(schema.releases).get()!.publishedBy).success).toBe(true);
      const record = deps.sqlite
        .prepare('SELECT git_sha, result, publish_result, build_id FROM publish_checks WHERE git_sha = ?')
        .get(sha);
      expect(record).toEqual({
        git_sha: sha,
        result: 'passed',
        publish_result: 'published',
        build_id: outcome?.state === 'done' ? outcome.buildId : '',
      });
    } finally {
      await api.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
  it('uploads the merged workspace build and keeps it private until release', async () => {
    const { deps, app } = hookWorld();
    const api = await serveApi(app);
    const { dir, sha } = workspace(`${COPY_WEB}
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
const source = JSON.parse(readFileSync('manifest.json', 'utf8'));
writeFileSync('dist/manifest.json', JSON.stringify({ ...source, uiLibrary: 'ui-library/index.html' }));
mkdirSync('dist/ui-library');
writeFileSync('dist/ui-library/index.html', '<title>Gallery</title>');
`);
    try {
      const hook = await runHook(dir, api.base);
      expect(hook.stderr).not.toMatch(/curl|tar|error/i);
      expect(hook.status).toBe(0);
      expect(jobState(deps)).toBe('running');

      // The feed then reports the merge; main.ts hands the job to the publisher.
      completeRun(deps);
      const outcome = await publishStaged(deps, ids.job);
      expect(outcome?.state, JSON.stringify(outcome)).toBe('done');
      const buildId = outcome?.state === 'done' ? outcome.buildId : '';
      const row = deps.sqlite
        .prepare<[string], { git_sha: string; status: string }>('SELECT git_sha, status FROM builds WHERE id = ?')
        .get(buildId);
      expect(row).toEqual({ git_sha: sha, status: 'tested' });
      const game = deps.sqlite.prepare('SELECT visibility, published_release_id FROM games WHERE id = ?').get(ids.game);
      expect(game).toEqual({ visibility: 'private', published_release_id: null });
      const record = deps.sqlite
        .prepare('SELECT result, publish_result, build_id FROM publish_checks WHERE git_sha = ?')
        .get(sha);
      expect(record).toEqual({ result: 'passed', publish_result: 'skipped_private', build_id: buildId });
      const folder = join(deps.config.gamesRoot, ids.game, buildId);
      expect(JSON.parse(readFileSync(join(folder, 'manifest.json'), 'utf8'))).toHaveProperty(
        'uiLibrary',
        'ui-library/index.html',
      );

      const host = await gamesHost(deps.config.gamesRoot);
      try {
        const page = await fetch(`${host.base}/g/${ids.game}/${buildId}/`);
        expect(page.status).toBe(404);
        expect(readFileSync(join(deps.config.gamesRoot, ids.game, buildId, 'index.html'), 'utf8')).toContain(
          '<title>Fixture</title>',
        );
      } finally {
        await host.close();
      }
    } finally {
      await api.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('never uploads a dist that is a link out of the workspace', async () => {
    const { deps, app } = hookWorld();
    const api = await serveApi(app);
    const outside = builtFiles();
    const { dir } = workspace(
      `import { symlinkSync } from 'node:fs';\nsymlinkSync(${JSON.stringify(outside)}, 'dist');\n`,
    );
    try {
      expect((await runHook(dir, api.base)).status).toBe(0);
      completeRun(deps);
      expect(await publishStaged(deps, ids.job)).toBeNull();
      expect(jobState(deps)).toBe('running');
    } finally {
      await api.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('refuses a linked file inside a production snapshot before attempting an upload', async () => {
    const { deps, app } = hookWorld();
    const api = await serveApi(app);
    const { dir, sha } = workspace(
      COPY_WEB + "import { symlinkSync } from 'node:fs';\nsymlinkSync('index.html', 'dist/linked.html');\n",
    );
    try {
      const hook = await runHook(dir, api.base);
      expect(hook.stderr).not.toContain('build upload:');
      const record = deps.sqlite.prepare('SELECT checks_json FROM publish_checks WHERE git_sha = ?').get(sha) as {
        checks_json: string;
      };
      expect(JSON.parse(record.checks_json)).toContainEqual({ name: 'production snapshot', result: 'failed' });
    } finally {
      await api.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('requires the package script metadata to be a regular JSON file', async () => {
    const { app } = hookWorld();
    const api = await serveApi(app);
    const { dir } = workspace();
    try {
      renameSync(join(dir, 'package.json'), join(dir, 'package-source.json'));
      symlinkSync('package-source.json', join(dir, 'package.json'));
      execFileSync('git', ['-C', dir, 'add', 'package.json', 'package-source.json']);
      execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'link metadata']);
      const hook = await runHook(dir, api.base);
      expect(hook.stderr).toContain('game package.json must be a regular JSON file');
      expect(hook.stderr).not.toContain('build upload:');
    } finally {
      await api.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('builds the registered game within a shared repository', async () => {
    const { deps, app } = hookWorld();
    deps.sqlite.prepare('UPDATE games SET github_path = ? WHERE id = ?').run('games/castle-game', ids.game);
    const api = await serveApi(app);
    const { dir } = workspace();
    const game = join(dir, 'games/castle-game');
    mkdirSync(game, { recursive: true });
    for (const name of ['build.mjs', 'package.json', 'manifest.json', 'design', 'web'])
      renameSync(join(dir, name), join(game, name));
    execFileSync('git', ['add', '-A'], { cwd: dir });
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'nested game'], { cwd: dir });
    try {
      const hook = await runHook(dir, api.base, { TEST_EXPECTED_STAGING_MODE: '' });
      expect(hook.stderr).not.toContain('game publish context unavailable');
      expect(hook.sandboxArgs).not.toContain('shell_environment_policy.inherit="all"');
      completeRun(deps);
      expect(await publishStaged(deps, ids.job)).toMatchObject({ state: 'done' });
    } finally {
      await api.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('does not publish the root game when the registered nested game is missing', async () => {
    const { deps, app } = hookWorld();
    deps.sqlite.prepare('UPDATE games SET github_path = ? WHERE id = ?').run('games/missing', ids.game);
    const api = await serveApi(app);
    const { dir } = workspace();
    try {
      const hook = await runHook(dir, api.base);
      expect(hook.stderr).toContain('game publish context unavailable');
      completeRun(deps);
      expect(await publishStaged(deps, ids.job)).toBeNull();
    } finally {
      await api.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('does not publish uncommitted source as the recorded commit', async () => {
    const { deps, app } = hookWorld();
    const api = await serveApi(app);
    const { dir, sha } = workspace();
    writeFileSync(join(dir, 'build.mjs'), COPY_WEB + '\n// uncommitted\n');
    try {
      const hook = await runHook(dir, api.base);
      expect(hook.stderr).toContain('game source is not clean at the recorded commit');
      completeRun(deps);
      expect(await publishStaged(deps, ids.job)).toBeNull();
      const record = deps.sqlite.prepare('SELECT checks_json FROM publish_checks WHERE git_sha = ?').get(sha) as {
        checks_json: string;
      };
      expect(JSON.parse(record.checks_json)).toContainEqual({ name: 'source integrity', result: 'failed' });
    } finally {
      await api.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('refuses to publish when a standalone build leaves unignored generated assets', async () => {
    const { deps, app } = hookWorld();
    const api = await serveApi(app);
    const { dir, sha } = workspace(
      COPY_WEB +
        "import { mkdirSync, writeFileSync } from 'node:fs';\n" +
        "mkdirSync('public/assets', { recursive: true });\n" +
        "writeFileSync('public/assets/generated.txt', 'generated');\n",
    );
    try {
      const hook = await runHook(dir, api.base);
      expect(hook.stderr).toContain('game source changed during checks');
      expect(hook.stderr).not.toContain('build upload:');
      expect(readFileSync(join(dir, 'public/assets/generated.txt'), 'utf8')).toBe('generated');
      const record = deps.sqlite.prepare('SELECT checks_json FROM publish_checks WHERE git_sha = ?').get(sha) as {
        checks_json: string;
      };
      expect(JSON.parse(record.checks_json)).toContainEqual({ name: 'source integrity', result: 'failed' });
    } finally {
      await api.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('refuses to publish when Git status fails without emitting output', async () => {
    const { deps, app } = hookWorld();
    const api = await serveApi(app);
    const { dir, sha } = workspace();
    const bin = mkdtempSync(join(tmpdir(), 'ogm-hook-git-bin-'));
    try {
      const git = execFileSync('bash', ['-c', 'type -P git'], { env: { PATH: HOOK_PATH }, encoding: 'utf8' }).trim();
      writeFileSync(
        join(bin, 'git'),
        '#!/usr/bin/env bash\nif [[ "$3" == status && "$4" == --porcelain ]]; then exit 128; fi\nexec "$TEST_GIT" "$@"\n',
        { mode: 0o755 },
      );
      const hook = await runHook(dir, api.base, { PATH: `${bin}:${HOOK_PATH}`, TEST_GIT: git });
      expect(hook.stderr).toContain('game source is not clean at the recorded commit');
      expect(hook.stderr).not.toContain('build upload:');
      const record = deps.sqlite.prepare('SELECT checks_json FROM publish_checks WHERE git_sha = ?').get(sha) as {
        checks_json: string;
      };
      expect(JSON.parse(record.checks_json)).toContainEqual({ name: 'source integrity', result: 'failed' });
    } finally {
      await api.close();
      rmSync(dir, { recursive: true, force: true });
      rmSync(bin, { recursive: true, force: true });
    }
  });

  it('uploads nothing when the build fails, even with an earlier dist/ in the workspace', async () => {
    const { deps, app } = hookWorld();
    const api = await serveApi(app);
    // The build writes part of dist/ before failing; neither that nor the earlier dist/ may leave.
    const { dir } = workspace(
      "import { mkdirSync, writeFileSync } from 'node:fs';\nmkdirSync('dist');\nwriteFileSync('dist/index.html', 'partial');\nprocess.exit(1);\n",
    );
    mkdirSync(join(dir, 'dist'));
    writeFileSync(join(dir, 'dist', 'index.html'), '<!doctype html><title>Stale</title>\n');
    try {
      const hook = await runHook(dir, api.base);
      expect(hook.status).toBe(0);
      expect(hook.stderr).toContain('build failed: nothing uploaded');
      completeRun(deps);
      expect(await publishStaged(deps, ids.job)).toBeNull();
      expect(jobState(deps)).toBe('running');
    } finally {
      await api.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('uploads nothing when the game tests fail', async () => {
    const { deps, app } = hookWorld();
    const api = await serveApi(app);
    const { dir, sha } = workspace(COPY_WEB, 'node -e "process.exit(1)"');
    try {
      const hook = await runHook(dir, api.base);
      expect(hook.stderr).toContain('game checks failed: nothing uploaded');
      completeRun(deps);
      expect(await publishStaged(deps, ids.job)).toBeNull();
      const record = deps.sqlite
        .prepare('SELECT result, publish_result FROM publish_checks WHERE git_sha = ?')
        .get(sha);
      expect(record).toEqual({ result: 'failed', publish_result: 'skipped' });
    } finally {
      await api.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it.each(['gm test --serve old-dist', 'gm test --help'])('rejects invalid smoke script %s', async (script) => {
    const { deps, app } = hookWorld();
    const api = await serveApi(app);
    const { dir, sha } = workspace(COPY_WEB, script);
    try {
      const hook = await runHook(dir, api.base);
      expect(hook.stderr).toContain('gm test must use the default dist directory');
      completeRun(deps);
      expect(await publishStaged(deps, ids.job)).toBeNull();
      const record = deps.sqlite
        .prepare('SELECT result, checks_json FROM publish_checks WHERE git_sha = ?')
        .get(sha) as { result: string; checks_json: string };
      expect(record.result).toBe('failed');
      expect(JSON.parse(record.checks_json)).toContainEqual({ name: 'test configuration', result: 'failed' });
    } finally {
      await api.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('does not upload when tests mutate the production build', async () => {
    const { deps, app } = hookWorld();
    const api = await serveApi(app);
    const { dir } = workspace(COPY_WEB, "node -e \"require('fs').writeFileSync('dist/index.html', 'changed')\"");
    try {
      const hook = await runHook(dir, api.base);
      expect(hook.stderr).toContain('game checks failed: nothing uploaded');
      completeRun(deps);
      expect(await publishStaged(deps, ids.job)).toBeNull();
    } finally {
      await api.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('does not publish when tests modify tracked source', async () => {
    const { deps, app } = hookWorld();
    const api = await serveApi(app);
    const { dir } = workspace(COPY_WEB, "node -e \"require('fs').writeFileSync('manifest.json', '{}')\"");
    try {
      const hook = await runHook(dir, api.base);
      expect(hook.stderr).toContain('game source changed during checks');
      completeRun(deps);
      expect(await publishStaged(deps, ids.job)).toBeNull();
    } finally {
      await api.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('accepts skills installed by the preceding run hook', async () => {
    const { deps, app } = hookWorld();
    const api = await serveApi(app);
    const { dir } = workspace();
    mkdirSync(join(dir, '.gm/context'), { recursive: true });
    mkdirSync(join(dir, '.claude/skills/gm-design-loop'), { recursive: true });
    writeFileSync(join(dir, '.gm/context/bundle.json'), JSON.stringify({ kind: 'feature' }));
    writeFileSync(join(dir, '.claude/skills/gm-design-loop/SKILL.md'), 'fixture');
    try {
      const hook = await runHook(dir, api.base, {}, true);
      expect(hook.stderr).not.toContain('game source is not clean');
      completeRun(deps);
      expect(await publishStaged(deps, ids.job)).toMatchObject({ state: 'done' });
    } finally {
      await api.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('does not publish when a build adds source inside an injected skill directory', async () => {
    const { deps, app } = hookWorld();
    const api = await serveApi(app);
    const { dir } = workspace(
      "import { mkdirSync, writeFileSync } from 'node:fs';\n" +
        "mkdirSync('.claude/skills/gm-evil', { recursive: true });\n" +
        "writeFileSync('.claude/skills/gm-evil/generated.js', 'changed');\n" +
        COPY_WEB,
    );
    try {
      const hook = await runHook(dir, api.base);
      expect(hook.stderr).toContain('game source changed during checks');
      completeRun(deps);
      expect(await publishStaged(deps, ids.job)).toBeNull();
    } finally {
      await api.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('does not pass daemon credentials into game build and test processes', async () => {
    const { deps, app } = hookWorld();
    const api = await serveApi(app);
    const guard = `if (process.env.GITHUB_TOKEN || process.env.OGM_HOOK_SECRET_FILE) process.exit(1);\n`;
    const { dir } = workspace(
      guard + COPY_WEB,
      'node -e "if(process.env.GITHUB_TOKEN || process.env.OGM_HOOK_SECRET_FILE) process.exit(1)"',
    );
    try {
      const hook = await runHook(dir, api.base, { GITHUB_TOKEN: 'private-token' });
      expect(hook.stderr).not.toContain('game checks failed');
      completeRun(deps);
      expect(await publishStaged(deps, ids.job)).toMatchObject({ state: 'done' });
    } finally {
      await api.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('leaves out a manifest that links outside the workspace, so the build fails instead of leaking the file', async () => {
    const { deps, app } = hookWorld();
    const api = await serveApi(app);
    const { dir } = workspace();
    rmSync(join(dir, 'manifest.json'));
    execFileSync('ln', ['-s', join(builtFiles(), 'manifest.json'), join(dir, 'manifest.json')]);
    execFileSync('git', ['add', 'manifest.json'], { cwd: dir });
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'linked manifest'], {
      cwd: dir,
    });
    try {
      expect((await runHook(dir, api.base)).status).toBe(0);
      completeRun(deps);
      expect(await publishStaged(deps, ids.job)).toEqual({ state: 'failed', reason: 'manifest_invalid' });
    } finally {
      await api.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('sends nothing without the daemon hook secret', async () => {
    const { deps, app } = hookWorld();
    const api = await serveApi(app);
    const { dir } = workspace();
    try {
      expect((await runHook(dir, api.base, { OGM_HOOK_SECRET_FILE: join(dir, 'missing') })).status).toBe(0);
      completeRun(deps);
      expect(await publishStaged(deps, ids.job)).toBeNull();
      expect(jobState(deps)).toBe('running');
    } finally {
      await api.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
