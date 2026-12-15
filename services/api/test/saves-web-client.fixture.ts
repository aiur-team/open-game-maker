import { schema } from '@ogm/db';
import { asUser, installUsers, makeApp, makeDeps, type TestUser } from './helpers.js';

const now = '2026-11-02T16:00:00.000Z';
export const ids = {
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

export async function setup() {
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
export function browserFetch(app: Awaited<ReturnType<typeof makeApp>>['app'], userId: string = ids.user) {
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
