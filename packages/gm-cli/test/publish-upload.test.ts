import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';

import type { BuildUpload } from '@ogm/contracts';
import { expect, it, onTestFinished } from 'vitest';

import { saveState } from '../src/game-source/copy.js';
import { gm, tempDir } from './helpers.js';

const release = (seq: number, version: string) => ({
  ...{ id: `rel_${seq}`, gameId: 'g1', seq, version, buildId: `b_${seq}`, snapshotId: 's', gitTag: `v${version}` },
  ...{ kind: 'publish', publishedBy: 'u1', publishedAt: '2026-12-01T00:00:00.000Z' },
  changelog: { summary: `What ${version} brings`, items: [] },
});

/** A committed game whose build is a copy of `src`, and a `pnpm` that only does that. */
function game() {
  const cwd = tempDir('gm-upload-game-');
  const files = {
    'package.json': JSON.stringify({ scripts: { build: 'vite build' } }),
    'manifest.json': JSON.stringify({ title: 'Star Garden' }),
    'design/design.json': '{}',
    'assets.lock.json': '{"assets":[]}',
    '.gitignore': 'dist\nbin\n',
    'src/index.html': '<h1>Star Garden</h1>',
    'src/credits.json': '{}',
    'src/assets/game.js': 'play()',
    'src/.vite/manifest.json': '{}',
    'bin/pnpm': `#!/bin/sh\necho "$@ token=$OGM_AGENT_TOKEN" > "$PWD/bin/asked"\ncp -r src dist\n`,
  };
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(cwd, path)), { recursive: true });
    writeFileSync(join(cwd, path), content);
  }
  chmodSync(join(cwd, 'bin/pnpm'), 0o755);
  const git = (...args: string[]) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }).trim();
  git('init', '-q');
  git('add', '.');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'game');
  return { cwd, commit: git('rev-parse', 'HEAD') };
}

/** An app with one game, as `services/api/src/uploads/routes.ts` answers. */
async function app(over: Partial<BuildUpload> = {}) {
  const { cwd, commit } = game();
  const preview = '/g/g1/review-play-test?build=b_9';
  const upload: BuildUpload = { buildId: 'b_9', commit, state: 'checking', preview, ...over };
  const calls: string[] = [];
  const archives: Buffer[] = [];
  const next = { refuses: '' };
  const token = `oga1.agt_01KDN0000000000000000000A1.${randomBytes(32).toString('base64url')}`;
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      const line = `${request.method} ${request.url!.replace('/api/v1/games/', '')}`;
      const sent = Buffer.concat(chunks);
      const send = (code: number, body: unknown) => {
        response.writeHead(code, { 'content-type': 'application/json' });
        response.end(JSON.stringify(body));
      };
      if (request.headers.authorization !== `Bearer ${token}`) return send(401, { error: 'agent_credential_invalid' });
      if (line === 'POST g1/uploads') {
        archives.push(sent);
        calls.push(`${line} ${String(request.headers['x-gm-sha'])}`);
        if (next.refuses) return send(422, { error: next.refuses, message: '"assets/tool.sh"' });
        return send(201, upload);
      }
      if (request.method === 'POST') calls.push(`${line} ${sent.toString()}`);
      if (line === 'GET resolve/star-garden') return send(200, { game: { id: 'g1' } });
      if (line === 'GET g1/uploads/b_9') return send(200, upload);
      if (line === 'GET g1/uploads/b_9/pictures/mouse-failed.png') return response.end('picture');
      if (line === 'POST g1/publish') {
        if (next.refuses) return send(409, { error: next.refuses, message: 'merge the change' });
        Object.assign(upload, { state: 'released', version: '1.1.0' });
        return send(201, {});
      }
      if (line === 'GET g1/releases') return send(200, { releases: [release(1, '1.0.0'), release(2, '1.1.0')] });
      if (line === 'POST g1/rollback') return send(201, {});
      return send(404, { error: 'game_not_found' });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  onTestFinished(() => void (server.closeAllConnections(), server.close()));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  /* eslint-disable-next-line no-restricted-properties -- git and tar have to be found */
  const PATH = `${join(cwd, 'bin')}:${process.env.PATH ?? ''}`;
  const run = (...argv: string[]) =>
    gm(argv, { cwd, home: tempDir('gm-upload-home-'), env: { OGM_AGENT_TOKEN: token, OGM_APP_ORIGIN: origin, PATH } });
  return { upload, calls, archives, next, run, cwd, commit, origin };
}

it('builds here, and uploads the finished files with their commit', async () => {
  const { run, calls, archives, commit, origin, cwd } = await app();
  const { code, out, err } = await run('publish', 'star-garden');
  expect(code).toBe(75);
  /* The fixture's manifest says nothing of how it is played, and whoever publishes it reads that before anybody else. */
  expect(err[0]).toContain('players will not get this build');
  expect(err.join('\n')).toContain('the manifest does not say how the game starts');
  expect(err.join('\n')).toContain('controlBindings names no key');
  expect(out.slice(1)).toEqual([
    `preview, for the game's editors only: ${origin}/g/g1/review-play-test?build=b_9`,
    'the app checks it now; nobody else gets it before you release it:',
    'gm publish star-garden --build b_9',
  ]);
  expect(calls).toEqual([`POST g1/uploads ${commit}`]);
  const names = execFileSync('tar', ['-tf', '-'], { input: gunzipSync(archives[0]!), encoding: 'utf8' }).trim();
  expect(names.split('\n')).toEqual([
    ...['./assets.lock.json', './assets/game.js', './credits.json', './design/design.json', './index.html'],
    './manifest.json',
  ]);
  /* The game's own scripts do not get the sign-in. */
  expect(readFileSync(join(cwd, 'bin/asked'), 'utf8')).toBe('run build --base=./ --mode=published token=\n');
  /* The same build again is the same archive, so an upload that broke off can be run again. */
  await run('publish', 'star-garden');
  expect(archives[1]!.equals(archives[0]!)).toBe(true);
});

/* Only the real pnpm shows what it hands on: with a `--` before them, Vite ignored the options (#5297). */
it('builds a game that sets no base of its own with the real pnpm and Vite', async () => {
  const { run, cwd } = await app();
  const vite = fileURLToPath(new URL('../../../templates/game-2d/node_modules/vite/bin/vite.js', import.meta.url));
  const files = {
    'package.json': JSON.stringify({ private: true, scripts: { build: `node ${vite} build` } }),
    'index.html': '<script type="module" src="/main.js"></script>',
    'main.js': 'document.title = import.meta.env.MODE;',
    'public/credits.json': '{}',
    'public/design/design.json': '{}',
  };
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(cwd, path)), { recursive: true });
    writeFileSync(join(cwd, path), content);
  }
  renameSync(join(cwd, 'bin/pnpm'), join(cwd, 'bin/unused'));
  const git = (...args: string[]) => execFileSync('git', ['-C', cwd, ...args]);
  git('add', '.');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'a Vite game');
  const { code, out, err } = await run('publish', 'star-garden', '--dry-run');
  expect([code, out.join()], err.join('\n')).toEqual([0, expect.stringContaining('not uploaded')]);
  expect(readFileSync(join(cwd, 'dist/index.html'), 'utf8')).toContain('src="./assets/');
  const [script] = readdirSync(join(cwd, 'dist/assets'));
  expect(readFileSync(join(cwd, 'dist/assets', script!), 'utf8')).toContain('published');
}, 60_000);

it('uploads nothing that is in no commit, and nothing with --dry-run', async () => {
  const { run, calls, cwd } = await app();
  expect((await run('publish', 'star-garden', '--dry-run')).out.join()).toContain('not uploaded');
  writeFileSync(join(cwd, 'src/new.js'), 'new');
  const { code, err } = await run('publish', 'star-garden');
  expect([code, err.join('\n')]).toEqual([1, expect.stringContaining('src/new.js')]);
  expect(calls).toEqual([]);
});

it('names the commit on main in a folder of gm game open, where git has only commits of its own', async () => {
  const { run, calls, cwd, commit, origin } = await app();
  const onMain = 'a'.repeat(40);
  const state = { v: 1, app: origin, gameId: 'g1', slug: 'star-garden', commit: onMain, source: commit } as const;
  saveState({ gitDir: join(cwd, '.git') }, state);
  expect((await run('publish', 'star-garden')).code).toBe(75);
  expect(calls).toEqual([`POST g1/uploads ${onMain}`]);
  writeFileSync(join(cwd, 'src/new.js'), 'new');
  const git = (...args: string[]) => execFileSync('git', ['-C', cwd, ...args]);
  git('add', '.');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'not on main');
  const early = await run('publish', 'star-garden');
  expect([early.code, early.err.join()]).toEqual([
    2,
    expect.stringMatching(/not on main.*gm change submit.*gm game open/u),
  ]);
  expect(calls).toHaveLength(1);
});

it('says where an upload is, and releases it once it has passed', async () => {
  const { run, calls, upload } = await app();
  const go = async (...flags: string[]) => {
    const { code, out } = await run('publish', 'star-garden', '--build', 'b_9', ...flags);
    return [code, out.at(-1)];
  };
  expect(await go()).toEqual([75, 'the app is still checking it']);
  upload.state = 'ready';
  expect(await go('--dry-run')).toEqual([0, expect.stringContaining('it passed')]);
  expect(calls).toEqual([]);
  expect(await go()).toEqual([0, 'published as 1.1.0']);
  expect(await go()).toEqual([0, 'published as 1.1.0']);
  expect(calls).toEqual(['POST g1/publish {"buildId":"b_9"}']);
});

it('names the check that refused an upload and keeps its picture', async () => {
  const refusal = { check: 'input check', detail: 'mouse: nothing moved', pictures: ['mouse-failed.png', '../x.png'] };
  const { run, calls, cwd } = await app({ state: 'refused', refusal });
  const { code, err } = await run('publish', 'star-garden', '--build', 'b_9');
  const picture = join('.gm', 'upload-b_9', 'mouse-failed.png');
  expect([code, err]).toEqual([
    1,
    ['refused by the check "input check"', '  mouse: nothing moved', `  picture: ${picture}`],
  ]);
  expect(readFileSync(join(cwd, picture), 'utf8')).toBe('picture');
  expect(existsSync(join(cwd, '.gm/x.png'))).toBe(false);
  expect(calls).toEqual([]);
});

it('passes on why the app refuses', async () => {
  const { run, next } = await app({ state: 'ready' });
  next.refuses = 'commit_not_on_main';
  const late = await run('publish', 'star-garden', '--build', 'b_9');
  expect([late.code, late.err.join('\n')]).toEqual([
    1,
    expect.stringContaining('commit_not_on_main: merge the change'),
  ]);
  next.refuses = 'file_type_not_allowed';
  expect((await run('publish', 'star-garden')).err.join('\n')).toContain('file_type_not_allowed: "assets/tool.sh"');
});

it('lists the versions newest first and goes back to one of them', async () => {
  const { run, calls } = await app();
  expect((await run('versions', 'star-garden')).out).toEqual([
    '1.1.0  2026-12-01  publish  What 1.1.0 brings',
    '1.0.0  2026-12-01  publish  What 1.0.0 brings',
  ]);
  expect((await run('rollback', 'star-garden', '9.9.9')).code).toBe(2);
  expect(calls).toEqual([]);
  expect(await run('rollback', 'star-garden', '1.0.0')).toEqual({ code: 0, err: [], out: ['players get 1.0.0 again'] });
  expect(calls).toEqual(['POST g1/rollback {"releaseId":"rel_1"}']);
});
