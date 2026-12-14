import { schema } from '@ogm/db';
import { afterEach, describe, expect, it, vi } from 'vitest';

// The web player's own save client, run against this app: the 404 and the format mismatch both hid here (#281).
import { getOptionalSaves, getSave, putSave } from '../../../apps/web/src/features/editor/api.js';
import { asUser, installUsers, makeApp, makeDeps, type TestUser } from './helpers.js';
import { ids as releaseIds, insertBuild, publish, setup as setupRelease } from './release-fixtures.js';

const now = '2026-11-02T16:00:00.000Z';
const ids = {
  game: 'g_01ARZ3NDEKTSV4RRFFQ69G5FAV',
  user: 'u_01ARZ3NDEKTSV4RRFFQ69G5FAV',
  build: 'build_01ARZ3NDEKTSV4RRFFQ69G5FAV',
} as const;

const user: TestUser = {
  kind: 'user',
  userId: ids.user,
  email: 'player@example.test',
  platformRole: 'none',
  capability: 'player',
};

async function setup() {
  const deps = makeDeps();
  installUsers(deps, [user]);
  deps.db
    .insert(schema.games)
    .values({
      id: ids.game,
      ownerId: ids.user,
      title: 'Web saves',
      visibility: 'listed',
      repoVisibility: 'private',
      createdAt: now,
    })
    .run();
  return makeApp(deps);
}

/** A browser fetch: signed in as the test user, and gunzipping bodies served with `content-encoding: gzip`. */
function browserFetch(app: Awaited<ReturnType<typeof makeApp>>['app'], userId: string = ids.user) {
  return async (path: string, init: RequestInit = {}): Promise<Response> => {
    const headers = new Headers(init.headers);
    for (const [name, value] of Object.entries(asUser(userId))) headers.set(name, value);
    const response = await app.request(path, { ...init, headers });
    if (response.headers.get('content-encoding') !== 'gzip' || response.body === null) return response;
    return new Response(response.body.pipeThrough(new DecompressionStream('gzip')), {
      status: response.status,
      headers: response.headers,
    });
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('web save client against the API', () => {
  it('saves a slot, lists it, overwrites it and loads both revisions through the web client', async () => {
    const { app, deps } = await setup();
    vi.stubGlobal('fetch', browserFetch(app));
    const context = { branch: 'main', buildId: ids.build };

    await expect(getOptionalSaves(ids.game)).resolves.toEqual({ available: true, value: { slots: [] } });
    await expect(
      putSave(
        ids.game,
        '2',
        { saveSchemaVersion: 3, data: { room: 'crypt' }, thumbnail: 'data:image/webp;base64,YWJj' },
        undefined,
        context,
      ),
    ).resolves.toEqual({ revision: 1 });

    const listed = await getOptionalSaves(ids.game);
    expect(listed).toEqual({
      available: true,
      value: {
        slots: [
          expect.objectContaining({
            slotId: '2',
            headRevision: 1,
            status: 'ok',
            savedAt: expect.any(String),
            thumbnail: 'data:image/webp;base64,YWJj',
          }),
        ],
      },
    });

    await expect(
      putSave(ids.game, '2', { saveSchemaVersion: 3, data: { room: 'vault' } }, 1, context),
    ).resolves.toEqual({ revision: 2 });
    await expect(getSave(ids.game, '2')).resolves.toEqual({ saveSchemaVersion: 3, data: { room: 'vault' } });
    await expect(getOptionalSaves(ids.game, { schema: 3 })).resolves.toMatchObject({
      available: true,
      value: {
        slots: [
          expect.objectContaining({
            slotId: '2',
            buildId: ids.build,
            headRevision: 2,
            earlierRevisions: [{ revision: 1, buildId: ids.build, status: 'ok', savedAt: expect.any(String) }],
          }),
        ],
      },
    });
    await expect(getSave(ids.game, '2', 1)).resolves.toEqual({
      saveSchemaVersion: 3,
      data: { room: 'crypt' },
      thumbnail: 'data:image/webp;base64,YWJj',
    });

    const mainBranch = deps.sqlite
      .prepare<[string], { id: string }>("SELECT id FROM branches WHERE game_id = ? AND name = 'main'")
      .get(ids.game);
    const stored = deps.sqlite
      .prepare<[], { branch_id: string; build_id: string }>('SELECT branch_id, build_id FROM save_revisions LIMIT 1')
      .get();
    expect(stored).toEqual({ branch_id: mainBranch?.id, build_id: ids.build });
  });

  // The HUD must not offer Load for a slot this build cannot read; the list request carries the build's own schema.
  it('judges a stored slot against the build that is playing', async () => {
    const { app } = await setup();
    vi.stubGlobal('fetch', browserFetch(app));
    const context = { branch: 'main', buildId: ids.build };
    await putSave(ids.game, '2', { saveSchemaVersion: 3, data: { room: 'crypt' } }, undefined, context);

    const listed = (status: string) => ({
      available: true,
      value: { slots: [expect.objectContaining({ slotId: '2', status })] },
    });

    await expect(getOptionalSaves(ids.game, { schema: 3 })).resolves.toEqual(listed('ok'));
    await expect(getOptionalSaves(ids.game, { schema: 4, migratesFrom: 3 })).resolves.toEqual(
      listed('needs_migration'),
    );
    await expect(getOptionalSaves(ids.game, { schema: 2 })).resolves.toEqual(listed('incompatible_after_rollback'));
  });

  it('returns a saved release label and only the requested slot history screenshot to the active player', async () => {
    const { deps, source } = setupRelease();
    const buildId = insertBuild(deps, source);
    const { app } = await makeApp(deps);
    expect((await publish(app, buildId)).status).toBe(201);
    vi.stubGlobal('fetch', browserFetch(app, releaseIds.user));

    const context = { branch: 'main', buildId, expectedUserId: releaseIds.user };
    const makeSave = (thumbnail?: string) => ({ saveSchemaVersion: 1, data: { room: 'crypt' }, thumbnail });
    const oldShot = 'data:image/webp;base64,YWJj';
    const autoShot = 'data:image/webp;base64,ZGVm';
    await putSave(releaseIds.game, '1', makeSave(oldShot), undefined, context);
    await putSave(releaseIds.game, '1', makeSave(), 1, context);
    await putSave(releaseIds.game, 'auto', makeSave(autoShot), undefined, context);
    await putSave(releaseIds.game, 'auto', makeSave('data:image/webp;base64,Z2hp'), 1, context);

    const normal = await getOptionalSaves(releaseIds.game, { schema: 1 }, releaseIds.user);
    if (!normal.available) throw new Error('Saves should be available');
    const [auto, manual] = normal.value.slots;
    expect(auto).toMatchObject({ releaseVersion: '1.0.0', thumbnail: 'data:image/webp;base64,Z2hp' });
    expect(manual).toMatchObject({ releaseVersion: '1.0.0', headRevision: 2 });
    expect(manual?.thumbnail).toBeUndefined();
    expect(manual?.earlierRevisions?.[0]?.thumbnail).toBeUndefined();

    const history = await getOptionalSaves(releaseIds.game, { schema: 1, historyFor: '1' }, releaseIds.user);
    if (!history.available) throw new Error('Save history should be available');
    expect(history.value.slots[0]?.earlierRevisions?.[0]?.thumbnail).toBeUndefined();
    expect(history.value.slots[1]?.earlierRevisions?.[0]).toMatchObject({
      revision: 1,
      releaseVersion: '1.0.0',
      thumbnail: oldShot,
    });
    const changedAccount = await app.request(`/api/v1/games/${releaseIds.game}/saves?historyFor=1`, {
      headers: { ...asUser(releaseIds.user), 'x-ogm-expected-user-id': 'another-user' },
    });
    expect(changedAccount.status).toBe(409);
    expect(changedAccount.headers.get('cache-control')).toBe('private, no-store');
    expect(await changedAccount.text()).not.toContain(oldShot);
  });

  it('keeps every web save request bound to the account that started it', async () => {
    const { app } = await setup();
    const fetch = vi.fn(browserFetch(app));
    vi.stubGlobal('fetch', fetch);
    const context = { branch: 'main', buildId: ids.build, expectedUserId: ids.user };
    const save = { saveSchemaVersion: 3, data: { room: 'crypt' } };

    await expect(putSave(ids.game, '2', save, undefined, context)).resolves.toEqual({ revision: 1 });
    expect(fetch.mock.calls.map(([, init]) => init?.method)).toEqual(['POST', 'PUT']);
    for (const [, init] of fetch.mock.calls) {
      expect(new Headers(init?.headers).get('x-ogm-expected-user-id')).toBe(ids.user);
    }
    await expect(getOptionalSaves(ids.game, { schema: 3 }, ids.user)).resolves.toMatchObject({ available: true });
    await expect(getSave(ids.game, '2', 1, ids.user)).resolves.toEqual(save);

    const staleUserId = 'u_3baca62e-0d94-4155-9c13-cf74c6e0f1f8';
    await expect(getOptionalSaves(ids.game, { schema: 3 }, staleUserId)).rejects.toMatchObject({ status: 409 });
    await expect(getSave(ids.game, '2', 1, staleUserId)).rejects.toMatchObject({ status: 409 });
    await expect(putSave(ids.game, '2', save, 1, { ...context, expectedUserId: staleUserId })).rejects.toMatchObject({
      status: 409,
      body: { error: 'save_account_changed' },
    });

    const [path, write] = fetch.mock.calls[1]!;
    const staleHeaders = new Headers(write?.headers);
    staleHeaders.set('x-ogm-expected-user-id', staleUserId);
    const response = await fetch(path, { ...write, headers: staleHeaders });
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: 'save_account_changed' });
  });
});
