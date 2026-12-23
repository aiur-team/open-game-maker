import { schema } from '@ogm/db';
import { describe, expect, it } from 'vitest';

import { createApp } from '../src/app/app.js';
import { identityWriteRoutes } from '../src/app/roles.js';
import { scanRoutes } from '../src/app/routes-scan.js';
import { asUser } from './helpers.js';
import { BUILD_HASH, crash, ids, reportsApp } from './reports-helpers.js';

async function prodApp(before: (deps: Awaited<ReturnType<typeof reportsApp>>['deps']) => void = () => {}) {
  const { deps } = await reportsApp();
  before(deps);
  const app = createApp(deps);
  await scanRoutes(app, { deps, role: 'prod' });
  const send = (user: string | null, method: string, path: string, body?: unknown) =>
    app.request(`/api/v1${path}`, {
      method,
      headers: { ...(user ? asUser(user) : {}), 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  return { deps, send };
}

describe('bug reports on production (#3723)', () => {
  it.each(['player', 'owner'] as const)('keeps the report of a %s with its replay and starts nothing', async (who) => {
    const { deps, send } = await prodApp();
    const filed = await send(ids[who], 'POST', '/reports', crash());
    expect(filed.status).toBe(201);
    const report = (await filed.json()) as { reportId: string };
    expect(report).toMatchObject({ route: 'stored', storedOnly: true });
    expect((await send(ids[who], 'POST', `/reports/${report.reportId}/bundle`, { version: 1 })).status).toBe(201);
    expect(deps.db.select().from(schema.reports).all()).toMatchObject([
      { reporterId: ids[who], buildHash: BUILD_HASH, bundleKey: expect.stringMatching(/^sha256:/) },
    ]);
    expect(deps.db.select().from(schema.jobs).all()).toEqual([]);
    expect(deps.db.select().from(schema.platformIssueQueue).all()).toEqual([]);
  });

  it('refuses the same people as the studio', async () => {
    const { send } = await prodApp();
    const report = { ...crash(), skipRepair: true };
    expect((await send(null, 'POST', '/reports', report)).status).toBe(401);
    expect((await send(ids.player, 'POST', '/reports', { ...report, gameId: ids.privateGame })).status).toBe(404);
    const { reportId } = (await (await send(ids.player, 'POST', '/reports', report)).json()) as { reportId: string };
    expect((await send(ids.owner, 'POST', `/reports/${reportId}/bundle`, {})).status).toBe(403);
  });

  it('leaves reading and repairing a report to the studio', async () => {
    const { send } = await prodApp();
    const { reportId } = (await (await send(ids.player, 'POST', '/reports', crash())).json()) as { reportId: string };
    for (const [method, path] of [
      ['GET', `/reports?gameId=${ids.game}`],
      ['GET', `/reports/${reportId}`],
      ['GET', '/reports/platform-queue'],
      ['POST', '/reports/triage/claim'],
    ] as const) {
      const response = await send(ids.admin, method, path);
      expect([path, response.status, await response.json()]).toEqual([path, 404, { error: 'not_found' }]);
    }
  });

  it('never tries to deliver the screenshots of a report that came with the studio’s database', async () => {
    const { deps } = await prodApp(({ db }) => {
      const row = { id: 'r_1', gameId: ids.game, buildHash: BUILD_HASH, signature: 's', reporterId: ids.owner };
      const job = { jobId: 'j_1', capturesJson: '[]', createdAt: '2026-11-01T16:00:00.000Z' };
      db.insert(schema.reports)
        .values({ ...row, ...job, route: 'stored', reproduction: 'not_reproducible', approval: 'approved' })
        .run();
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(deps.lines.filter(({ event }) => String(event).startsWith('report-capture'))).toEqual([]);
  });
});

describe('the admin’s account pages on production (#3723)', () => {
  it('shows the account list and the invitations to an admin only', async () => {
    const { send } = await prodApp();
    for (const path of ['/admin/users', '/admin/invites', `/admin/games/${ids.game}/early-access`]) {
      expect([path, (await send(ids.admin, 'GET', path)).status]).toEqual([path, 200]);
      expect([path, (await send(ids.owner, 'GET', path)).status]).toEqual([path, 403]);
      expect([path, (await send(null, 'GET', path)).status]).toEqual([path, 401]);
    }
  });

  it('serves every account write that the studio leaves to production', async () => {
    const { send } = await prodApp();
    for (const [method, route] of identityWriteRoutes) {
      const path = route.replace('/api/v1', '').replace(':gameId', ids.game).replaceAll(/:\w+/g, 'nobody');
      const response = await send(ids.admin, method, path, {});
      expect([method, path, await response.text()]).not.toEqual([method, path, '{"error":"not_found"}']);
    }
  });

  it('serves nothing else of the admin’s pages', async () => {
    const { send } = await prodApp();
    for (const [method, path] of [
      ['GET', '/admin/settings'],
      ['GET', '/admin/budget'],
      ['GET', '/admin/games'],
      ['GET', '/admin/mail'],
      ['POST', `/admin/games/${ids.game}/delist`],
      ['PUT', '/admin/users/p@example.test/weekly-budget'],
    ] as const) {
      const response = await send(ids.admin, method, path);
      expect([path, response.status, await response.json()]).toEqual([path, 404, { error: 'not_found' }]);
    }
  });
});
