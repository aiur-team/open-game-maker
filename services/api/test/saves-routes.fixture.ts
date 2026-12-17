import { savesPath } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { asUser, installUsers, makeApp, makeDeps, type TestUser } from './helpers.js';

const now = '2026-11-01T16:00:00.000Z';
export const ids = {
  game: 'g_01ARZ3NDEKTSV4RRFFQ69G5FAV',
  user: 'u_01ARZ3NDEKTSV4RRFFQ69G5FAV',
  device: 'device_01ARZ3NDEKTSV4RRFFQ69G5FAV',
  otherDevice: 'device_01BX5ZZKBKACTAV9WEVGEMMVRZ',
  tab: 'tab_01ARZ3NDEKTSV4RRFFQ69G5FAV',
  branch: 'b_01ARZ3NDEKTSV4RRFFQ69G5FAV',
  build: 'build_01ARZ3NDEKTSV4RRFFQ69G5FAV',
  nextBuild: 'build_01BX5ZZKBKACTAV9WEVGEMMVRZ',
} as const;

const user: TestUser = {
  kind: 'user',
  userId: ids.user,
  email: 'player@example.test',
  platformRole: 'none',
  capability: 'player',
};

export function gameDeps() {
  const deps = makeDeps();
  installUsers(deps, [user]);
  deps.db
    .insert(schema.games)
    .values({
      id: ids.game,
      ownerId: ids.user,
      title: 'Save routes',
      visibility: 'listed',
      repoVisibility: 'private',
      createdAt: now,
    })
    .run();
  return deps;
}

export const setup = () => makeApp(gameDeps());
export const jsonHeaders = { ...asUser(ids.user), 'content-type': 'application/json' };
export const base = `/api/v1${savesPath(ids.game)}`;

export async function lease(app: Awaited<ReturnType<typeof makeApp>>['app'], deviceId = ids.device, takeover = false) {
  return app.request(`${base}/lease`, {
    method: 'POST',
    headers: jsonHeaders,
    body: JSON.stringify({ deviceId, tabId: ids.tab, takeover }),
  });
}

export function saveHeaders(sequence: number, ifMatch: number, deviceId = ids.device): Record<string, string> {
  return {
    ...asUser(ids.user),
    'content-type': 'application/octet-stream',
    'content-encoding': 'gzip',
    'if-match': String(ifMatch),
    'idempotency-key': `${deviceId}:${sequence}`,
    'x-save-schema': '3',
    'x-save-branch': ids.branch,
    'x-save-build': ids.build,
    'x-save-reason': 'interval',
  };
}
