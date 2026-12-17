import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { markComplete } from '@ogm/games-host/layout';
import { createApp } from '../src/app/app.js';
import routes from '../src/artifacts/routes.js';
import { createApp as createGamesHost } from '../../games-host/src/server.js';
import { ids, setup } from './release-fixtures.js';
import { authorizedPreview } from '../src/artifacts/authorized-preview.js';

it('authorizes each preview byte request and never sends a browser bearer URL to the games host', async () => {
  const { deps } = setup();
  const preview = 'preview-12345678-1234-1234-1234-123456789abc';
  const directory = join(deps.config.gamesRoot, '.previews', ids.game);
  const build = join(directory, '.builds', preview);
  await mkdir(build, { recursive: true });
  await mkdir(join(build, 'assets'), { recursive: true });
  await writeFile(join(build, 'game.js'), 'preview module');
  await writeFile(join(build, 'assets', 'cover.png'), 'preview image');
  await markComplete(build);
  await writeFile(
    join(directory, '123.json'),
    JSON.stringify({ gameId: ids.game, ticket: '123', buildId: preview, answered: false }),
  );
  let signedIn = true;
  let hasCreatorAccess = true;
  deps.registry.principalResolvers = [
    async (c) => {
      c.set('sessionId', 'preview-session');
      return signedIn
        ? {
            kind: 'user',
            userId: ids.user,
            displayName: 'Owner',
            platformRole: 'none',
            capability: hasCreatorAccess ? 'creator' : 'player',
          }
        : null;
    },
  ];
  const app = createApp(deps);
  app.route('/api/v1/artifacts', routes);
  const host = createGamesHost({
    root: deps.config.gamesRoot,
    appOrigin: 'https://app.example.test',
    version: 'test',
    workerScript: join(deps.config.gamesRoot, 'unused'),
    artifactProofSecret: deps.config.artifactProofSecret,
  });
  const calls: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (target: URL, init: RequestInit) => {
      calls.push(target.href);
      return host.request(target.href, init);
    }),
  );
  try {
    const path = `/api/v1/artifacts/preview-bytes/${ids.game}/123/${preview}/game.js`;
    const base = { 'sec-fetch-site': 'same-origin', 'x-ogm-artifact-request': '1' };
    const registration = await app.request('/api/v1/artifacts/frame-bindings', {
      method: 'POST',
      headers: base,
      body: JSON.stringify({ id: 'a'.repeat(32), kind: 'preview', game: ids.game, build: preview, ticket: '123' }),
    });
    expect(registration.status).toBe(200);
    const { binding } = (await registration.json()) as { binding: string };
    const headers = { ...base, 'x-ogm-frame-binding': binding };
    const result = await app.request(path, { headers });
    expect(result.status).toBe(200);
    expect(await result.text()).toBe('preview module');
    expect(result.headers.get('content-disposition')).toBe('attachment');
    expect(calls).toEqual([`https://games.example.test/hp/${ids.game}/${preview}/game.js`]);
    const mediaPath = `/api/v1/artifacts/media/p/${ids.game}/123/${preview}/assets/cover.png`;
    const media = await app.request(mediaPath, { headers: { 'sec-fetch-site': 'same-origin' } });
    expect(media.status).toBe(200);
    expect(await media.text()).toBe('preview image');
    expect(calls[1]).toBe(`https://games.example.test/hp/${ids.game}/${preview}/assets/cover.png`);
    expect((await app.request(mediaPath, { headers: { 'sec-fetch-site': 'cross-site' } })).status).toBe(404);
    expect((await app.request(path.replace('/123/', '/124/'), { headers })).status).toBe(404);
    expect((await app.request(path, { headers: { ...headers, 'sec-fetch-site': 'cross-site' } })).status).toBe(404);
    expect((await app.request(path)).status).toBe(404);
    hasCreatorAccess = false;
    /* Previews follow Play access (Kevin 2026-12-17); the owner still plays their own game as a player. */
    expect((await app.request(path, { headers })).status).toBe(200);
    hasCreatorAccess = true;
    await writeFile(
      join(directory, '123.json'),
      JSON.stringify({ gameId: ids.game, ticket: '123', buildId: 'replaced' }),
    );
    expect((await app.request(path, { headers })).status).toBe(404);
    await writeFile(
      join(directory, '123.json'),
      JSON.stringify({ gameId: ids.game, ticket: '123', buildId: preview, answered: false }),
    );
    signedIn = false;
    expect((await app.request(path, { headers })).status).toBe(404);
    expect(calls).toHaveLength(2);
  } finally {
    vi.unstubAllGlobals();
  }
});

it('limits QA preview access to creator-capability users and open previews', async () => {
  const { deps } = setup();
  const preview = 'preview-12345678-1234-1234-1234-123456789abc';
  const directory = join(deps.config.gamesRoot, '.previews', ids.game);
  const build = join(directory, '.builds', preview);
  await mkdir(build, { recursive: true });
  await markComplete(build);
  const row = {
    gameId: ids.game,
    ticket: '123',
    buildId: preview,
    answered: false,
    createdAt: new Date().toISOString(),
  };
  await writeFile(join(directory, '123.json'), JSON.stringify(row));
  const qa = { kind: 'user' as const, userId: ids.user, displayName: 'QA', platformRole: 'qa' as const };
  expect(await authorizedPreview(deps, { ...qa, capability: 'player' }, ids.game, '123', preview)).toBe(false);
  expect(await authorizedPreview(deps, { ...qa, capability: 'creator' }, ids.game, '123', preview)).toBe(true);
  await writeFile(join(directory, '123.json'), JSON.stringify({ ...row, answered: true }));
  expect(await authorizedPreview(deps, { ...qa, capability: 'creator' }, ids.game, '123', preview)).toBe(false);
});
