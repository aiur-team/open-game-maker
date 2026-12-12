import { readFile } from 'node:fs/promises';

import { handheldLibrarySchema } from '@ogm/contracts/handheld';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { HttpError } from '../src/app/errors.js';
import { findDevice, revokeDevice } from '../src/devices/store.js';
import * as artifacts from '../src/exports/artifact.js';
import { basePath, digest, fixtureId, makeLibraryFixture, other, owner } from './devices-library-fixture.js';
import { asUser } from './helpers.js';

const libraryPath = `${basePath}/library`;
const runtimePath = (version: string) => `${basePath}/files/runtime/${version}`;
const gamePath = ({ gameId, buildId }: { gameId: string; buildId: string }) =>
  `${basePath}/files/games/${gameId}/${buildId}`;
const auth = (device: { deviceToken: string }) => ({ authorization: `Bearer ${device.deviceToken}` });

beforeEach(() => {
  vi.spyOn(artifacts, 'checkExportRights').mockResolvedValue([]);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('paired handheld library', () => {
  it('lists each exported game at the current published build and gives the latest Player receipt', async () => {
    const { app, deps, game, build, pair, mint, player } = await makeLibraryFixture();
    const first = game(1);
    const second = game(2);
    await build(first, 11, { sequence: 1 });
    const newest = await build(first, 12, { sequence: 2 });
    const otherBuild = await build(second, 21, { sequence: 1 });
    await build(game(3), 31, { sequence: 1 });
    const device = pair([first.gameId]);
    mint([second.gameId]);
    await player('0.3.0');
    const runtime = await player('0.10.0');

    const result = await app.request(`${libraryPath}?target=miyoo-mini`, { headers: auth(device) });
    expect(result.status).toBe(200);
    const library = handheldLibrarySchema.parse(await result.json());
    expect(library).toMatchObject({
      target: 'miyoo-mini',
      device: { deviceId: device.deviceId, name: 'Fixture handheld' },
      account: { displayName: owner.displayName },
      checkAfterSec: 21_600,
      runtime: {
        version: '0.10.0',
        url: `${deps.config.publicOrigin}${runtimePath('0.10.0')}`,
        sha256: runtime.sha256,
        sizeBytes: runtime.bytes.length,
      },
      games: [
        {
          gameId: first.gameId,
          buildId: newest.buildId,
          releaseId: fixtureId('rel', 12),
          releaseSeq: 2,
          version: '2.0.0',
          kind: 'ogm',
          url: `${deps.config.publicOrigin}${gamePath(newest)}`,
          sha256: newest.sha256,
          sizeBytes: newest.bytes,
        },
        { gameId: second.gameId, buildId: otherBuild.buildId },
      ],
    });
    expect(library.games.map(({ gameId }) => gameId)).toEqual([first.gameId, second.gameId]);
    expect(digest(await readFile(newest.path))).toBe(library.games[0]!.sha256);
  });

  it('lists legacy main builds without release metadata or an installed Player', async () => {
    const { app, game, build, pair } = await makeLibraryFixture({ releaseGate: false });
    const first = game(1);
    const published = await build(first, 11);
    const device = pair([first.gameId]);
    const result = await app.request(libraryPath, { headers: auth(device) });
    expect(result.status).toBe(200);
    const library = handheldLibrarySchema.parse(await result.json());
    expect(library.runtime).toBeNull();
    expect(library.games).toHaveLength(1);
    expect(library.games[0]).toMatchObject({ gameId: first.gameId, buildId: published.buildId });
    for (const key of ['releaseId', 'releaseSeq', 'version']) expect(library.games[0]).not.toHaveProperty(key);
  });

  it('omits inaccessible games and avoids selecting an older pak when the newest build has none', async () => {
    const { app, deps, game, build, pair } = await makeLibraryFixture();
    const first = game(1);
    const older = await build(first, 11, { sequence: 1 });
    await build(first, 12, { sequence: 2, packed: false });
    const hidden = game(2, other);
    const hiddenBuild = await build(hidden, 21, { sequence: 1 });
    const device = pair([first.gameId, hidden.gameId]);
    deps.db.update(schema.games).set({ visibility: 'private' }).where(eq(schema.games.id, hidden.gameId)).run();

    const result = await app.request(libraryPath, { headers: auth(device) });
    expect(handheldLibrarySchema.parse(await result.json()).games).toEqual([]);
    expect((await app.request(gamePath(hiddenBuild), { headers: auth(device) })).status).toBe(404);
    const resume = await app.request(gamePath(older), { headers: { ...auth(device), range: 'bytes=0-31' } });
    expect(resume.status).toBe(206);
    expect(Buffer.from(await resume.arrayBuffer())).toEqual((await readFile(older.path)).subarray(0, 32));
    deps.db
      .update(schema.games)
      .set({ delistedAt: new Date().toISOString() })
      .where(eq(schema.games.id, first.gameId))
      .run();
    expect((await app.request(gamePath(older), { headers: auth(device) })).status).toBe(404);
  });

  it('keeps the cache validator stable as time advances and records a reported device runtime', async () => {
    const { app, deps, game, build, pair } = await makeLibraryFixture();
    const first = game(1);
    await build(first, 11, { sequence: 1 });
    const name = 'A'.repeat(60);
    const device = pair([first.gameId], 'miyoo', 1, owner, name);
    const firstResponse = await app.request(`${libraryPath}?runtime=0.4.1`, { headers: auth(device) });
    const firstBody = handheldLibrarySchema.parse(await firstResponse.json());
    const etag = firstResponse.headers.get('etag')!;
    expect(etag).toMatch(/^W\/"[a-f0-9]{64}"$/u);
    expect(firstBody.device).toEqual({
      deviceId: device.deviceId,
      name: name.slice(0, handheldLibrarySchema.shape.device.shape.name.maxLength ?? undefined),
    });
    expect(findDevice(deps.db, device.deviceId)?.name).toBe(name);
    expect(findDevice(deps.db, device.deviceId)?.runtime).toBe('0.4.1');

    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(Date.parse(firstBody.generatedAt) + 2_000));
    const next = await app.request(libraryPath, { headers: auth(device) });
    expect(handheldLibrarySchema.parse(await next.json()).generatedAt).not.toBe(firstBody.generatedAt);
    expect(next.headers.get('etag')).toBe(etag);
    const cached = await app.request(libraryPath, { headers: { ...auth(device), 'if-none-match': etag } });
    expect(cached.status).toBe(304);
    expect(cached.headers.get('cache-control')).toBe('private, max-age=0');
    expect(await cached.text()).toBe('');
  });

  it.each([
    ['steamdeck', 'steam-deck'],
    ['other', 'linux-handheld'],
  ] as const)('serves an empty %s catalog and rejects a conflicting target', async (kind, target) => {
    const { app, game, build, pair, player } = await makeLibraryFixture();
    const first = game(1);
    const earlier = await build(first, 11, { sequence: 1 });
    await player('0.3.0');
    const device = pair([first.gameId], kind);
    const result = await app.request(`${libraryPath}?target=${target}`, { headers: auth(device) });
    expect(handheldLibrarySchema.parse(await result.json())).toMatchObject({ target, games: [], runtime: null });
    const mismatch = await app.request(`${libraryPath}?target=miyoo-mini`, { headers: auth(device) });
    expect(mismatch.status).toBe(422);
    expect(await mismatch.json()).toMatchObject({ error: 'target_mismatch' });
    expect((await app.request(gamePath(earlier), { headers: auth(device) })).status).toBe(404);
    expect((await app.request(runtimePath('0.3.0'), { headers: auth(device) })).status).toBe(404);
  });

  it('requires a live device credential for both GET and HEAD', async () => {
    const { app, deps, game, build, pair } = await makeLibraryFixture();
    const first = game(1);
    const published = await build(first, 11, { sequence: 1 });
    const device = pair([first.gameId]);
    expect((await app.request(libraryPath)).status).toBe(401);
    expect((await app.request(libraryPath, { headers: asUser(owner.userId) })).status).toBe(403);
    expect((await app.request(gamePath(published), { method: 'HEAD' })).status).toBe(401);
    revokeDevice(deps.db, owner.userId, device.deviceId);
    expect((await app.request(libraryPath, { headers: auth(device) })).status).toBe(401);
    expect((await app.request(gamePath(published), { method: 'HEAD', headers: auth(device) })).status).toBe(401);
  });

  it('supports a resumable Player archive and refuses other accounts or unpublished builds', async () => {
    const { app, game, build, pair, player } = await makeLibraryFixture();
    const first = game(1);
    const published = await build(first, 11, { sequence: 1 });
    const draft = await build(first, 12, { branch: 'private-preview' });
    const runtime = await player('0.3.0');
    const device = pair([first.gameId]);
    const different = pair([game(2, other).gameId], 'miyoo', 2, other);
    const result = await app.request(runtimePath('0.3.0'), { headers: { ...auth(device), range: 'bytes=-25' } });
    expect(result.status).toBe(206);
    expect(result.headers.get('etag')).toBe(`"${runtime.sha256}"`);
    expect(Buffer.from(await result.arrayBuffer())).toEqual(runtime.bytes.subarray(-25));
    const head = await app.request(gamePath(published), { method: 'HEAD', headers: auth(device) });
    expect(head.status).toBe(200);
    expect(head.headers.get('content-length')).toBe(String(published.bytes));
    expect(head.body).toBeNull();
    expect((await app.request(gamePath(published), { headers: auth(different) })).status).toBe(404);
    expect((await app.request(gamePath(draft), { headers: auth(device) })).status).toBe(404);
    expect(
      (await app.request(gamePath({ gameId: first.gameId, buildId: 'invalid%21' }), { headers: auth(device) })).status,
    ).toBe(404);
  });

  it('checks the rights of the exact build before advertising it or returning bytes or metadata', async () => {
    const { app, game, build, pair } = await makeLibraryFixture();
    const first = game(1);
    const older = await build(first, 11, { sequence: 1 });
    const device = pair([first.gameId]);
    expect(
      handheldLibrarySchema.parse(await (await app.request(libraryPath, { headers: auth(device) })).json()).games,
    ).toHaveLength(1);
    const newest = await build(first, 12, { sequence: 2 });
    const denied = [{ kind: 'rights', reason: 'Personal device use is unavailable' }] as const;
    vi.mocked(artifacts.checkExportRights).mockImplementation(async ({ root }) =>
      root === newest.root ? [...denied] : [],
    );

    const result = await app.request(libraryPath, { headers: auth(device) });
    expect(handheldLibrarySchema.parse(await result.json()).games).toEqual([]);
    for (const method of ['GET', 'HEAD']) {
      const attempt = await app.request(gamePath(newest), {
        method,
        headers: { ...auth(device), range: 'bytes=0-99' },
      });
      expect(attempt.status).toBe(404);
      expect(attempt.headers.get('etag')).toBeNull();
    }
    expect(artifacts.checkExportRights).toHaveBeenCalledWith({ root: newest.root }, 'personal');
    const resume = await app.request(gamePath(older), { headers: { ...auth(device), range: 'bytes=100-' } });
    expect(resume.status).toBe(206);
    await resume.arrayBuffer();
    expect(artifacts.checkExportRights).toHaveBeenLastCalledWith({ root: older.root }, 'personal');
    vi.mocked(artifacts.checkExportRights).mockResolvedValue([...denied]);
    const refused = await app.request(gamePath(older), { headers: { ...auth(device), range: 'bytes=100-' } });
    expect(refused.status).toBe(404);
  });

  it('returns no file or validator when the rights runner is unavailable', async () => {
    const { app, game, build, pair } = await makeLibraryFixture();
    const first = game(1);
    const published = await build(first, 11, { sequence: 1 });
    const device = pair([first.gameId]);
    vi.mocked(artifacts.checkExportRights).mockRejectedValue(new HttpError(503, 'rights_check_unavailable'));
    const result = await app.request(gamePath(published), { headers: auth(device) });
    expect(result.status).toBe(503);
    expect(result.headers.get('etag')).toBeNull();
  });
});
