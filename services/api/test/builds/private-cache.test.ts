import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { createApp as createGamesHost } from '../../../games-host/src/server.js';
import { markComplete } from '../../../games-host/src/layout.js';
import { completeBuildCache } from '../../src/builds/cache-plan.js';
import { builtFiles } from './fixtures.js';

it('caches session-granted assets from the real private publish plan and rechecks revocation', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ogm-private-publish-'));
  try {
    const directory = builtFiles(join(root, 'game', 'build'));
    const bytes = Buffer.from('asset bytes');
    const hash = createHash('sha256').update(bytes).digest('hex');
    const name = `${hash}.glb`;
    mkdirSync(join(directory, 'a'));
    writeFileSync(join(directory, 'a', name), bytes);
    writeFileSync(join(directory, 'assets', 'index-abcdefgh.js'), 'globalThis.ready = true;');
    const phase = () => ({
      boot: { bytes: 0, files: 0 },
      ready: { bytes: 0, files: 0 },
      stream: { bytes: 0, files: 0 },
    });
    writeFileSync(
      join(directory, 'assets', 'cache-plan.json'),
      JSON.stringify({
        version: 1,
        gameId: '',
        buildId: '',
        built: '2026-11-01T00:00:00.000Z',
        sdkVersion: '1',
        tiers: ['desktop'],
        entries: [
          { sha256: hash, url: `/a/${name}`, bytes: bytes.length, kind: 'model', phase: 'ready', tiers: ['*'] },
        ],
        totals: { desktop: phase(), mobile: phase(), low: phase() },
      }),
    );
    await completeBuildCache({
      root,
      files: directory,
      gameId: 'game',
      buildId: 'build',
      previousBuildId: null,
      sdkVersion: '1',
      privateAssets: true,
    });
    await markComplete(directory);
    let allowed = true;
    const host = createGamesHost({
      root,
      appOrigin: 'https://app.example.test',
      version: 'test',
      workerScript: join(root, 'worker.js'),
      authorizationReuseMs: 10_000,
      authorize: async () => ({ allowed, cacheable: allowed }),
    });
    const prefix = `/d/game/build/${'a'.repeat(43)}`;
    const asset = await host.request(`${prefix}/a/${name}`);
    expect(asset.headers.get('cache-control')).toBe('private, max-age=31536000, immutable');
    expect((await host.request(`${prefix}/assets/index-abcdefgh.js`)).headers.get('cache-control')).toBe(
      'private, max-age=31536000, immutable',
    );
    expect((await host.request(`${prefix}/assets/cache-plan.json`)).headers.get('cache-control')).toBe('no-store');
    allowed = false;
    const revoked = await host.request(`${prefix}/a/${name}`);
    expect(revoked.status).toBe(404);
    expect(revoked.headers.get('cache-control')).toBe('no-store');
    expect((await host.request(`${prefix}/assets/%69ndex-abcdefgh.js`)).status).toBe(404);
    expect((await host.request(`${prefix}/index.html`)).status).toBe(404);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
