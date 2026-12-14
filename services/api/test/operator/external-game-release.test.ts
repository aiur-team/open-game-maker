import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { serve } from '@hono/node-server';
import { ROOT_GAME_PATH, type CommitOp } from '@ogm/contracts';
import { expect, it } from 'vitest';

import { releaseRuntimeFor, setReleaseRuntime } from '../../src/releases/routes.js';
import { createApp as createGamesHost } from '../../../games-host/src/server.js';
import { X, seededApp } from '../admin-fixture.js';
import { signIn } from '../auth-helpers.js';
import { builtFiles, manifest } from '../builds/fixtures.js';
import { asUser, INTERNAL_TOKEN } from '../helpers.js';

const slug = 'colour-clock-fixture';
const operator = `/internal/operator/games/${slug}`;
const operatorHeaders = { 'x-ogm-internal': INTERNAL_TOKEN, 'content-type': 'application/json' };

function fixtureFork(root: string) {
  const fork = join(root, 'fork');
  mkdirSync(fork);
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', fork, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', ...args]);
  git('init', '-q', '-b', 'main');
  writeFileSync(join(fork, 'gm.manifest.json'), JSON.stringify({ ...manifest(), id: slug, title: 'Colour Clock' }));
  writeFileSync(
    join(fork, 'index.html'),
    '<!doctype html><meta charset="utf-8"><title>Colour Clock</title><main>Clock colour: <output id="clock"></output></main><script src="./assets/main.js" defer></script>\n',
  );

  return {
    fork,
    revise(colour: string) {
      writeFileSync(join(fork, 'game.js'), `document.querySelector('#clock').textContent = '${colour}';\n`);
      git('add', 'game.js', 'gm.manifest.json', 'index.html');
      git('commit', '-qm', `Clock turns ${colour}`);
      return git('rev-parse', 'HEAD').toString().trim();
    },
    archive(sha: string, credits = true) {
      const output = builtFiles(join(root, sha), { credits });
      writeFileSync(join(output, 'index.html'), git('show', `${sha}:index.html`));
      writeFileSync(join(output, 'manifest.json'), git('show', `${sha}:gm.manifest.json`));
      writeFileSync(join(output, 'assets', 'main.js'), git('show', `${sha}:game.js`));
      return execFileSync('tar', ['--format=ustar', '-czf', '-', '-C', output, '.']);
    },
  };
}

it('installs a pinned standalone build, keeps the last good release on failure, and restores an earlier artifact', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ogm-external-release-'));
  const { app, deps } = await seededApp();
  deps.config.artifactReleaseGate = true;
  deps.config.requireGameGrants = true;
  const operations: CommitOp[] = [];
  const restoredSha = 'f'.repeat(40);
  setReleaseRuntime(deps, {
    ...releaseRuntimeFor(deps),
    // The GitHub commit transport and project rights review belong to the Executor's host proof.
    checkRights: async () => [],
    commit: {
      async execute(op) {
        operations.push(op);
        if (op.kind === 'restore_game') return { ok: true, sha: restoredSha };
        if (op.kind === 'release') return { ok: true, sha: op.sha };
        throw new Error(`unexpected commit operation: ${op.kind}`);
      },
    },
  });

  const api = serve({ hostname: '127.0.0.1', port: 0, fetch: app.fetch });
  try {
    await once(api, 'listening');
    const games = createGamesHost({
      root: deps.config.gamesRoot,
      appOrigin: deps.config.appOrigin,
      version: 'test',
      workerScript: '',
      artifactProofSecret: deps.config.artifactProofSecret,
      releaseGate: true,
      requireGameGrants: true,
    });
    const host = serve({ hostname: '127.0.0.1', port: 0, fetch: games.fetch });
    try {
      await once(host, 'listening');
      const hostOrigin = `http://127.0.0.1:${(host.address() as AddressInfo).port}`;
      deps.config.gamesOrigin = hostOrigin;
      const game = fixtureFork(root);
      const initialSha = game.revise('copper');
      const register = await app.request('/internal/operator/games', {
        method: 'POST',
        headers: operatorHeaders,
        body: JSON.stringify({
          slug,
          title: 'Colour Clock',
          repo: { owner: 'fixture-owner', name: 'fixture-fork', path: ROOT_GAME_PATH },
          daemon: { port: 4101, checkoutPath: game.fork },
          ownerId: X.owner.userId,
          visibility: 'listed',
          repoVisibility: 'private',
        }),
      });
      expect(register.status).toBe(201);
      const registration = (await register.json()) as { id: string; visibility: string; releaseState: string };
      expect(registration).toMatchObject({ visibility: 'listed', releaseState: 'released' });
      const gameId = registration.id;
      const gameUrl = `/api/v1/games/${gameId}`;
      const outbox = () =>
        deps.sqlite.prepare('SELECT text FROM mail_outbox ORDER BY created_at').all() as { text: string }[];
      const { session } = await signIn(app, outbox, X.player.email);
      const player = { headers: { cookie: session } };
      expect((await app.request(`${gameUrl}/published`, player)).status).toBe(404);

      async function record(sha: string, artifact: Buffer) {
        const response = await app.request(`${operator}/publish-checks`, {
          method: 'POST',
          headers: operatorHeaders,
          body: JSON.stringify({
            gitSha: sha,
            artifactSha256: createHash('sha256').update(artifact).digest('hex'),
            surface: 'game',
            sizes: [],
            checks: [
              { name: 'pnpm run build', result: 'passed' },
              { name: 'pnpm run test', result: 'passed' },
            ],
          }),
        });
        expect(response.status).toBe(201);
        return ((await response.json()) as { id: string }).id;
      }

      function upload(sha: string, artifact: Buffer, checkId: string) {
        return app.request(`${operator}/builds`, {
          method: 'POST',
          headers: {
            ...operatorHeaders,
            'content-type': 'application/gzip',
            'x-gm-sha': sha,
            'x-gm-check-id': checkId,
          },
          body: artifact,
        });
      }

      async function playerRelease(colour: string) {
        const current = await app.request(`${gameUrl}/published`, player);
        const release = (await current.json()) as { releaseId: string; buildId: string; buildUrl: string };
        expect(current.status, JSON.stringify(release)).toBe(200);
        /* The play link pins the release's build, so a later release never changes what this link opens. */
        expect(release.buildUrl).toBe(
          new URL(`/g/${gameId}?build=${release.buildId}&mode=play&slice=1`, deps.config.appOrigin).href,
        );
        const baseHeaders = { cookie: session, 'sec-fetch-site': 'same-origin', 'x-ogm-artifact-request': '1' };
        const registration = await app.request('/api/v1/artifacts/frame-bindings', {
          method: 'POST',
          headers: baseHeaders,
          body: JSON.stringify({
            id: randomBytes(16).toString('hex'),
            kind: 'build',
            game: gameId,
            build: release.buildId,
          }),
        });
        expect(registration.status).toBe(200);
        const { binding } = (await registration.json()) as { binding: string };
        const headers = { ...baseHeaders, 'x-ogm-frame-binding': binding };
        const byteRoot = `/api/v1/artifacts/bytes/${gameId}/${release.buildId}/`;
        expect((await app.request(`${byteRoot}index.html`, { headers: baseHeaders })).status).toBe(404);
        expect((await fetch(`${hostOrigin}/g/${gameId}/${release.buildId}/index.html`)).status).toBe(404);
        const entry = await app.request(`${byteRoot}index.html`, { headers });
        expect(entry.status).toBe(200);
        expect(await entry.text()).toContain('<output id="clock">');
        const asset = await app.request(`${byteRoot}assets/main.js`, { headers });
        expect(asset.status).toBe(200);
        expect(await asset.text()).toBe(`document.querySelector('#clock').textContent = '${colour}';\n`);
        return { releaseId: release.releaseId, buildId: release.buildId };
      }

      const initial = game.archive(initialSha);
      const initialCheck = await record(initialSha, initial);
      const updateSha = game.revise('indigo');
      const update = game.archive(updateSha);

      // A passing record cannot authorize a different source pin or different archive bytes.
      for (const refused of [
        await upload(updateSha, initial, initialCheck),
        await upload(initialSha, update, initialCheck),
      ]) {
        expect(refused.status).toBe(422);
        expect(await refused.json()).toEqual({ error: { code: 'checks_required' } });
      }
      const install = await upload(initialSha, initial, initialCheck);
      expect(install.status).toBe(201);
      expect(await install.json()).toMatchObject({ publishResult: 'published' });
      const first = await playerRelease('copper');
      const catalogue = await app.request('/api/v1/games', player);
      expect(await catalogue.json()).toMatchObject({
        games: expect.arrayContaining([expect.objectContaining({ id: gameId, live: true, canPlay: true })]),
      });
      expect((await upload(updateSha, update, await record(updateSha, update))).status).toBe(201);
      const second = await playerRelease('indigo');
      expect(second.buildId).not.toBe(first.buildId);

      const badSha = game.revise('crimson');
      const badArchive = game.archive(badSha, false);
      const refused = await upload(badSha, badArchive, await record(badSha, badArchive));
      expect(refused.status).toBe(422);
      const failure = (await refused.json()) as { state: string; reason: string; jobId: string };
      expect(failure).toMatchObject({ state: 'failed', reason: 'credits_invalid' });
      const status = await app.request(`${operator}/builds/${failure.jobId}`, { headers: operatorHeaders });
      expect(await status.json()).toEqual({ state: 'failed', buildId: null, failureReasons: ['credits_invalid'] });
      expect(await playerRelease('indigo')).toEqual(second);

      const owner = asUser(X.owner.userId);
      const rollback = await app.request(`${gameUrl}/rollback`, {
        method: 'POST',
        headers: { ...owner, 'content-type': 'application/json' },
        body: JSON.stringify({ releaseId: first.releaseId }),
      });
      expect(rollback.status).toBe(201);
      const restored = (await rollback.json()) as { id: string };
      expect(await playerRelease('copper')).toEqual({ releaseId: restored.id, buildId: first.buildId });
      const history = await app.request(`${gameUrl}/releases`, { headers: owner });
      expect(await history.json()).toMatchObject({
        releases: [
          { seq: 1, kind: 'publish', buildId: first.buildId },
          { seq: 2, kind: 'publish', buildId: second.buildId },
          { seq: 3, kind: 'rollback', restoresReleaseId: first.releaseId, buildId: first.buildId },
        ],
      });
      expect(operations).toMatchObject([
        { kind: 'release', gameId, sha: initialSha },
        { kind: 'release', gameId, sha: updateSha },
        { kind: 'restore_game', gameId, sha: initialSha },
        { kind: 'release', gameId, sha: restoredSha },
      ]);
    } finally {
      await new Promise<void>((resolve, reject) => host.close((error) => (error ? reject(error) : resolve())));
    }
  } finally {
    await new Promise<void>((resolve, reject) => api.close((error) => (error ? reject(error) : resolve())));
    rmSync(root, { recursive: true, force: true });
  }
}, 30_000);
