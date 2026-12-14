import { schema } from '@ogm/db';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { seededApp, X, Y } from '../admin-fixture.js';
import { INTERNAL_TOKEN } from '../helpers.js';
import { gameDrafts } from '../../src/new-game/drafts.js';

const body = {
  slug: 'fixture',
  title: 'Fixture',
  repo: { owner: 'example', name: 'games', path: 'games/fixture' },
  daemon: { port: 4011, checkoutPath: '/srv/games' },
  ownerId: X.owner.userId,
  repoVisibility: 'private',
};

describe('operator game registration', () => {
  it('rejects an overlong description in a TypeScript game manifest', async () => {
    const root = mkdtempSync(join(tmpdir(), 'registration-description-'));
    try {
      mkdirSync(join(root, 'games/fixture/src'), { recursive: true });
      writeFileSync(join(root, 'games/fixture/gm.manifest.json'), '{}');
      writeFileSync(
        join(root, 'games/fixture/src/game.ts'),
        `export const game = { manifest: { description: '${'x'.repeat(31)}' } };`,
      );
      const { app } = await seededApp();
      const response = await app.request('/internal/operator/games', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-ogm-internal': INTERNAL_TOKEN },
        body: JSON.stringify({ ...body, daemon: { ...body.daemon, checkoutPath: root } }),
      });
      expect(response.status).toBe(422);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
  it('selects the instance or repository owner, and only an account that can edit', async () => {
    {
      const { app, deps } = await seededApp();
      const send = (payload: unknown) =>
        app.request('/internal/operator/games', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-ogm-internal': INTERNAL_TOKEN },
          body: JSON.stringify(payload),
        });
      expect((await send(body)).status).toBe(201);
      expect(
        (await send({ ...body, ownerId: X.creator.userId, slug: 'other', repo: { ...body.repo, path: 'games/other' } }))
          .status,
      ).toBe(201);
      const third = { ...body, ownerId: undefined, slug: 'third', repo: { ...body.repo, path: 'games/third' } };
      // Two owners in the repository and no instance owner: registration never guesses (core#2272: no family owner).
      expect((await send(third)).status).toBe(409);
      deps.config.instanceOwnerId = X.owner.userId;
      const response = await send(third);
      expect(response.status).toBe(201);
      expect(await response.json()).toMatchObject({ ownerId: X.owner.userId });
      // A player account cannot own a game it could not edit.
      const fourth = {
        ...body,
        ownerId: X.player.userId,
        slug: 'fourth',
        repo: { ...body.repo, path: 'games/fourth' },
      };
      expect((await send(fourth)).status).toBe(409);
      // Re-registering without an owner never moves a game to the instance owner.
      const other = { ...body, ownerId: undefined, slug: 'other', repo: { ...body.repo, path: 'games/other' } };
      expect((await send(other)).status).toBe(200);
      expect(deps.db.select().from(schema.games).where(eq(schema.games.slug, 'other')).get()?.ownerId).toBe(
        X.creator.userId,
      );
    }
    {
      const { app } = await seededApp();
      const send = (payload: unknown) =>
        app.request('/internal/operator/games', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-ogm-internal': INTERNAL_TOKEN },
          body: JSON.stringify(payload),
        });
      expect((await send(body)).status).toBe(201);
      const response = await send({
        ...body,
        ownerId: undefined,
        slug: 'other',
        repo: { owner: 'EXAMPLE', name: 'GAMES', path: 'games/other' },
      });
      expect(response.status).toBe(201);
      expect(await response.json()).toMatchObject({ ownerId: X.owner.userId });
      const third = { ...body, slug: 'third', repo: { ...body.repo, path: 'games/third' } };
      expect((await send({ ...third, ownerId: Y.admin.userId })).status).toBe(201);
      const fourth = { ...body, slug: 'fourth', repo: { ...body.repo, path: 'games/fourth' } };
      expect((await send({ ...fourth, ownerId: undefined })).status).toBe(409);
      expect((await send({ ...fourth, ownerId: X.owner.userId })).status).toBe(201);
    }
  });

  it('keeps a draft daemon endpoint stable until its conversation is closed', async () => {
    const { app, deps } = await seededApp();
    const send = (payload: unknown) =>
      app.request('/internal/operator/games', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-ogm-internal': INTERNAL_TOKEN },
        body: JSON.stringify(payload),
      });
    expect((await send(body)).status).toBe(201);
    const draft = gameDrafts.create(deps.db, {
      creatorId: X.owner.userId,
      choices: {
        genre: 'platformer',
        vibe: 'cozy',
        family: 'pixel',
        world: 'island',
        players: 'single',
        pov: 'isometric',
      },
    });
    gameDrafts.attachTicket(deps.db, draft.id, 'example/games', null);
    const changed = { ...body, daemon: { port: 4012, checkoutPath: '/srv/new' } };
    expect((await send(changed)).status).toBe(409);
    gameDrafts.attachTicket(deps.db, draft.id, 'example/games', 42);
    expect((await send({ ...body, title: 'Updated' })).status).toBe(200);
    expect((await send(changed)).status).toBe(409);
    deps.db.update(schema.gameDrafts).set({ status: 'abandoned' }).where(eq(schema.gameDrafts.id, draft.id)).run();
    expect((await send(changed)).status).toBe(200);
  });

  it('requires the internal token and registers, updates, and exposes the game to publish', async () => {
    const { app, deps } = await seededApp();
    const send = (payload: unknown, token = INTERNAL_TOKEN) =>
      app.request('/internal/operator/games', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-ogm-internal': token },
        body: JSON.stringify(payload),
      });
    expect((await send(body, 'wrong')).status).toBe(401);
    const noOwner = { ...body, ownerId: undefined };
    expect((await send(noOwner)).status).toBe(409);
    deps.config.instanceOwnerId = X.owner.userId;
    expect((await send(noOwner)).status).toBe(201);
    expect((await send({ ...body, title: 'Updated', daemon: { port: 4012, checkoutPath: '/srv/new' } })).status).toBe(
      200,
    );
    const facts = await app.request('/internal/operator/games/fixture', {
      headers: { 'x-ogm-internal': INTERNAL_TOKEN },
    });
    expect(await facts.json()).toMatchObject({
      game: { title: 'Updated', repo: { path: 'games/fixture' } },
      daemon: { port: 4012, checkoutPath: '/srv/new' },
    });
    const second = {
      ...body,
      daemon: { port: 4012, checkoutPath: '/srv/new' },
      slug: 'other',
      repo: { ...body.repo, path: 'games/other' },
    };
    expect((await send(second)).status).toBe(201);
    const shared = await app.request('/internal/operator/games/other', {
      headers: { 'x-ogm-internal': INTERNAL_TOKEN },
    });
    expect(await shared.json()).toMatchObject({ daemon: { port: 4012, checkoutPath: '/srv/new' } });
    expect((await send({ ...second, repo: { ...second.repo, owner: 'different' } })).status).toBe(409);
    expect(
      (
        await send({
          ...second,
          slug: 'third',
          repo: { ...second.repo, path: 'games/third' },
          daemon: { ...second.daemon, port: 4013 },
        })
      ).status,
    ).toBe(409);
    expect(deps.db.select().from(schema.games).where(eq(schema.games.slug, 'fixture')).all()).toHaveLength(1);
  });
});

it('registers a fixture through gm and finds it with publish dry-run', async () => {
  const { execFileSync } = await import('node:child_process');
  const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { vi } = await import('vitest');
  const { run } = await import('../../../../packages/gm-cli/src/cli.js');
  const { app, deps } = await seededApp();
  deps.config.instanceOwnerId = X.owner.userId;
  const home = mkdtempSync(join(tmpdir(), 'operator-register-'));
  try {
    const checkout = join(home, 'games', 'games');
    mkdirSync(join(checkout, '.aiur'), { recursive: true });
    execFileSync('git', ['init', '-q', checkout]);
    execFileSync('git', ['-C', checkout, 'remote', 'add', 'origin', 'https://github.com/example/games.git']);
    writeFileSync(join(checkout, '.aiur', 'config'), 'server:\n  port: 4011\n');
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) => app.request(url, init));
    const output: string[] = [];
    const options = {
      home,
      env: { OGM_INTERNAL_TOKEN: INTERNAL_TOKEN, OGM_API_PORT: '8000' },
      out: (line: string) => output.push(line),
    };
    expect(
      await run(
        [
          'games',
          'register',
          'fixture',
          '--repo',
          'example/games',
          '--folder',
          'games/fixture',
          '--title',
          'Fixture',
          '--repo-visibility',
          'private',
        ],
        options,
      ),
    ).toBe(0);
    expect(await run(['publish', 'fixture', '--dry-run'], options)).toBe(0);
    expect(output.join('\n')).toContain('games/fixture');
    expect(output).toContain(`registered fixture (owner: ${X.owner.userId})`);
    expect(deps.db.select().from(schema.games).where(eq(schema.games.slug, 'fixture')).get()?.ownerId).toBe(
      X.owner.userId,
    );
  } finally {
    vi.unstubAllGlobals();
    rmSync(home, { recursive: true, force: true });
  }
});

// Dusk Helm (#1568): its repository is private, but registration recorded it as public, so the publish rights check
// refused every private-audience asset it pins. The visibility now comes from GitHub at registration, and running
// `gm games register` again corrects a row that already says the wrong thing.
it('registers a game in a private repository so its private-audience assets pass the publish check', async () => {
  const { execFileSync } = await import('node:child_process');
  const { chmodSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { vi } = await import('vitest');
  const { FsBlobStore } = await import('@ogm/blob-store');
  const { run } = await import('../../../../packages/gm-cli/src/cli.js');
  const { legacyBlobGrants, stagePublishAssets } = await import('../../../../packages/gm-cli/src/publish-assets.js');
  const { app, deps } = await seededApp();
  const home = mkdtempSync(join(tmpdir(), 'operator-register-private-'));
  try {
    const checkout = join(home, 'games', 'games');
    mkdirSync(join(checkout, '.aiur'), { recursive: true });
    execFileSync('git', ['init', '-q', checkout]);
    execFileSync('git', ['-C', checkout, 'remote', 'add', 'origin', 'https://github.com/example/games.git']);
    writeFileSync(join(checkout, '.aiur', 'config'), 'server:\n  port: 4011\n');
    // GitHub says the repository is private.
    const bin = join(home, 'bin');
    mkdirSync(bin);
    writeFileSync(join(bin, 'gh'), '#!/bin/sh\necho private\n');
    chmodSync(join(bin, 'gh'), 0o755);
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) => app.request(url, init));
    const options = {
      home,
      env: { OGM_INTERNAL_TOKEN: INTERNAL_TOKEN, OGM_API_PORT: '8000', PATH: bin },
      out: () => undefined,
    };
    const register = (...extra: string[]) =>
      run(
        [
          'games',
          'register',
          'fixture',
          '--repo',
          'example/games',
          '--folder',
          'games/fixture',
          '--title',
          'Fixture',
          '--owner',
          X.owner.userId,
          ...extra,
        ],
        options,
      );
    const publishVisibility = async () => {
      const facts = await app.request('/internal/operator/games/fixture', {
        headers: { 'x-ogm-internal': INTERNAL_TOKEN },
      });
      return ((await facts.json()) as { game: { repoVisibility: 'public' | 'private' } }).game.repoVisibility;
    };

    // A game pinning one private-audience asset, as Dusk Helm pins its private chiptune.
    const blobRoot = join(home, 'blobs');
    const store = new FsBlobStore({ root: blobRoot, signingKey: 'unused', publicOrigin: 'http://127.0.0.1' });
    const put = await store.put(Buffer.from('private-bytes'), 'image/png');
    const game = join(checkout, 'games', 'fixture');
    mkdirSync(game, { recursive: true });
    writeFileSync(
      join(game, 'assets.lock.json'),
      JSON.stringify({
        version: 1,
        family: 'chunky-low-poly',
        pov: 'iso',
        assets: [
          {
            id: 't3:fixture/private-art',
            sha256: put.hash.slice('sha256:'.length),
            path: 'image/private-art.png',
            source: 'blob',
            license: 'LicenseRef-private',
            rights: { uses: ['in-game'], audience: 'private', redistribution: 'free', attribution: null },
            credit: {
              pack: 'fixture:made',
              title: 'fixture:made',
              licenseSource: 'Vendor licence',
              attribution: 'none required',
              source: { label: 'agent-generated' },
            },
            added: '2026-11-28',
          },
        ],
      }),
    );
    const stage = async (name: string) =>
      stagePublishAssets(
        game,
        join(home, 'staged', name),
        null,
        blobRoot,
        await publishVisibility(),
        await legacyBlobGrants(game),
      );

    expect(await register()).toBe(0);
    expect(await publishVisibility()).toBe('private');
    await expect(stage('registered')).resolves.toBeUndefined();

    // A row that says public (as Dusk Helm's did) refuses the asset, and registering again fixes it without a DB edit.
    expect(await register('--repo-visibility', 'public')).toBe(0);
    await expect(stage('wrong')).rejects.toThrow('private-in-public');
    expect(await register()).toBe(0);
    expect(await publishVisibility()).toBe('private');
    await expect(stage('corrected')).resolves.toBeUndefined();
    expect(deps.db.select().from(schema.games).where(eq(schema.games.slug, 'fixture')).all()).toHaveLength(1);
  } finally {
    vi.unstubAllGlobals();
    rmSync(home, { recursive: true, force: true });
  }
});

describe('standalone game registration', () => {
  const fork = {
    ...body,
    slug: 'fork',
    repo: { owner: 'example', name: 'fork-repo', path: '' },
    daemon: { port: 4021, checkoutPath: '/srv/fork-repo' },
  };
  const send = (app: Awaited<ReturnType<typeof seededApp>>['app'], payload: unknown) =>
    app.request('/internal/operator/games', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-ogm-internal': INTERNAL_TOKEN },
      body: JSON.stringify(payload),
    });

  it('registers a game whose source is the whole repository under an explicit slug', async () => {
    const { app, deps } = await seededApp();
    expect((await send(app, fork)).status).toBe(201);
    const row = deps.db.select().from(schema.games).where(eq(schema.games.slug, 'fork')).get();
    expect(row).toMatchObject({ githubRepo: 'fork-repo', githubPath: '' });
    expect(deps.db.select().from(schema.gameDaemons).where(eq(schema.gameDaemons.slug, 'fork')).get()).toBeDefined();
    // Re-running the same registration updates the game rather than refusing it.
    expect((await send(app, { ...fork, title: 'Fork 2' })).status).toBe(200);
  });

  it('refuses a standalone game sharing a repository with any other game, either way round', async () => {
    const { app } = await seededApp();
    expect((await send(app, fork)).status).toBe(201);
    const folder = { ...fork, slug: 'inner', repo: { ...fork.repo, path: 'games/inner' } };
    expect((await send(app, folder)).status).toBe(409);
    expect((await send(app, body)).status).toBe(201);
    const root = { ...fork, slug: 'whole', repo: { ...body.repo, path: '' }, daemon: body.daemon };
    expect((await send(app, root)).status).toBe(409);
  });

  it('refuses a root path without a valid slug', async () => {
    const { app } = await seededApp();
    const bad = await send(app, { ...fork, slug: 'Bad Slug' });
    expect(bad.status).toBe(422);
    expect(await bad.text()).toContain('game_slug_invalid');
    const { call } = await seededApp();
    const missing = await call(X.admin, 'POST', '/games/import', { ...fork, slug: undefined });
    expect(missing.status).toBe(422);
    expect(await missing.text()).toContain('game_slug_required');
  });
});
