import { randomUUID } from 'node:crypto';
import { join } from 'node:path';

import {
  ImportRunClaim,
  ImportRunView,
  ImportStage,
  type ImportRequest,
  type ImportRunProgress,
  type ImportStageReceipt,
} from '@ogm/contracts';
import { migrate, openDb, schema } from '@ogm/db';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { testTempDir } from '../../../../scripts/test/temp-directories.js';
import { NullRepoProvisioner } from '../../src/games/repo-provisioner.js';
import { X } from '../admin-fixture.js';
import { asUser, installUsers, INTERNAL_TOKEN, makeApp, makeDeps, seedAccounts, type TestUser } from '../helpers.js';

const adminPath = '/api/v1/admin/game-imports';
const operatorPath = '/internal/operator/game-imports';
const maintainer = {
  ...X.creator,
  userId: 'u-maintainer',
  email: 'maintainer@example.test',
  platformRole: 'maintainer',
} satisfies TestUser;
const users = [X.admin, X.admin2, X.creator, maintainer];
const operatorHeaders = { 'x-ogm-internal': INTERNAL_TOKEN };
const upstreamUrl = 'https://github.com/upstream/example';
const input: ImportRequest = { upstreamUrl, slug: 'sample-game', title: 'Sample Game' };
const source = { repository: 'upstream/example', id: 123, revision: '1'.repeat(40) };
const target = { repository: 'its-everdred/sample-game', visibility: 'private' } as const;
const idempotencyKey = 'test-import-key';

async function setup(databasePath?: string) {
  const base = makeDeps();
  if (databasePath) base.sqlite.close();
  const deps = databasePath ? { ...base, ...openDb(databasePath) } : base;
  onTestFinished(() => {
    if (deps.sqlite.open) deps.sqlite.close();
  });
  if (databasePath) migrate(deps);
  installUsers(deps, users);
  seedAccounts(deps, users);
  const provisioner = new NullRepoProvisioner();
  deps.registry.repoProvisioner = provisioner;
  const { app } = await makeApp(deps);

  function post(path: string, headers: Record<string, string>, body?: unknown) {
    return app.request(path, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }

  return {
    deps,
    app,
    provisioner,
    admit: (body: unknown = input, key = idempotencyKey, user = X.admin) =>
      post(adminPath, { ...asUser(user.userId), 'Idempotency-Key': key }, body),
    read: (id: string) => app.request(`${adminPath}/${id}`, { headers: asUser(X.admin.userId) }),
    cancel: (id: string) => post(`${adminPath}/${id}/cancel`, asUser(X.admin.userId)),
    operatorRead: (id: string) => app.request(`${operatorPath}/${id}`, { headers: operatorHeaders }),
    claim: ({ id, revision }: ImportRunView) => post(`${operatorPath}/${id}/claim`, operatorHeaders, { revision }),
    update: (run: ImportRunView, leaseToken: string, progress: ImportRunProgress) =>
      post(`${operatorPath}/${run.id}/receipts`, operatorHeaders, { revision: run.revision, leaseToken, progress }),
    post,
  };
}

function progress(run: ImportRunView, patch: Partial<ImportRunProgress> = {}): ImportRunProgress {
  const { status, currentStage, source, target, blockers, receipts, gameId } = run;
  return { status, currentStage, source, target, blockers, receipts, ...(gameId ? { gameId } : {}), ...patch };
}

function receipt(stage: ImportStage, attempt: number): ImportStageReceipt {
  return {
    stage,
    at: new Date().toISOString(),
    attempt,
    outcome: 'passed',
    evidenceDigest: '2'.repeat(64),
    ...(stage === 'build' ? { artifactDigest: '3'.repeat(64) } : {}),
  };
}

async function readView(response: Response, status = 200): Promise<ImportRunView> {
  expect(response.status).toBe(status);
  return ImportRunView.parse(await response.json());
}

async function readClaim(response: Response) {
  expect(response.status).toBe(200);
  return ImportRunClaim.parse(await response.json());
}

async function expectError(response: Response, status: number, error: string) {
  expect(response.status).toBe(status);
  expect(await response.json()).toMatchObject({ error });
}

afterEach(() => vi.useRealTimers());

describe('admin game import admission', () => {
  it('authenticates every route and limits access to admins', { timeout: 60_000 }, async () => {
    const { app, post } = await setup();
    const id = `imp_${randomUUID()}`;
    for (const headers of [{}, operatorHeaders, asUser(X.creator.userId), asUser(maintainer.userId)]) {
      const expected = 'x-test-user' in headers ? 403 : 401;
      expect((await post(adminPath, { ...headers, 'Idempotency-Key': idempotencyKey }, input)).status).toBe(expected);
      expect((await app.request(`${adminPath}/${id}`, { headers })).status).toBe(expected);
      expect((await post(`${adminPath}/${id}/cancel`, headers)).status).toBe(expected);
    }
    const caller = asUser(X.admin.userId);
    expect((await app.request(`${operatorPath}/${id}`, { headers: caller })).status).toBe(401);
    expect((await post(`${operatorPath}/${id}/claim`, caller, { revision: 0 })).status).toBe(401);
    expect((await post(`${operatorPath}/${id}/receipts`, caller, {})).status).toBe(401);
  });

  it('deduplicates concurrent requests by caller, key, and normalized body', async () => {
    const { admit, read, provisioner, deps } = await setup();
    const requests = await Promise.all([
      admit({ ...input, upstreamUrl: '  https://GitHub.com/Upstream/Example.git/ ', title: ' Sample Game  ' }),
      admit(),
    ]);
    const [first, second] = await Promise.all(requests.map((response) => readView(response, 202)));
    expect(first).toEqual(second);
    expect(first).toMatchObject({
      status: 'planned',
      currentStage: 'inspect',
      attempt: 0,
      revision: 0,
      source: { repository: 'upstream/example' },
      target,
      receipts: [],
      blockers: [],
      cancelRequested: false,
    });
    expect(first!.source).toEqual({ repository: 'upstream/example' });
    expect(await readView(await read(first!.id))).toEqual(first);
    await expectError(await admit({ ...input, title: 'A different game' }), 409, 'import_request_conflict');
    const other = await readView(await admit(input, idempotencyKey, X.admin2), 202);
    expect(other.id).not.toBe(first!.id);
    expect(deps.db.select().from(schema.games).all()).toEqual([]);
    expect(provisioner.calls).toEqual([]);
  });

  it('returns field errors for malformed input and a typed 404 for missing runs', async () => {
    const { admit, app, post, read, cancel, operatorRead } = await setup();
    const malformed = await admit({ ...input, upstreamUrl: 'https://elsewhere.example/upstream/game' });
    expect(malformed.status).toBe(422);
    expect(await malformed.json()).toMatchObject({
      error: 'invalid_request',
      details: [expect.objectContaining({ path: ['upstreamUrl'] })],
    });
    expect((await admit({ ...input, rights: true, hostPath: '/srv/private', steps: [] })).status).toBe(422);
    expect((await post(adminPath, asUser(X.admin.userId), input)).status).toBe(422);
    expect(
      (
        await app.request(adminPath, {
          method: 'POST',
          headers: { ...asUser(X.admin.userId), 'Idempotency-Key': idempotencyKey },
          body: '{',
        })
      ).status,
    ).toBe(422);
    expect((await read('bad-id')).status).toBe(422);
    const missing = `imp_${randomUUID()}`;
    await expectError(await read(missing), 404, 'import_not_found');
    await expectError(await cancel(missing), 404, 'import_not_found');
    await expectError(await operatorRead(missing), 404, 'import_not_found');
  });
});

describe('operator game import progress', () => {
  it('permits one current lease, and fences competing and expired workers', async () => {
    const filename = join(testTempDir('game-import-lease-'), 'import.sqlite');
    const primary = await setup(filename);
    const competing = await setup(filename);
    vi.useFakeTimers({ toFake: ['Date'] });
    const admitted = await readView(await primary.admit(), 202);
    const claims = await Promise.all([primary.claim(admitted), competing.claim(admitted)]);
    expect(claims.map((response) => response.status).sort()).toEqual([200, 409]);
    const first = await readClaim(claims.find((response) => response.ok)!);
    expect(first.request).toEqual(input);
    expect(first.run).toMatchObject({ status: 'running', attempt: 1, revision: admitted.revision + 1 });
    await expectError(await competing.claim(first.run), 409, 'import_run_conflict');
    await expectError(await primary.update(first.run, randomUUID(), progress(first.run)), 409, 'import_run_conflict');

    const originalExpiry = Date.parse(first.lease.expiresAt);
    const leaseDuration = originalExpiry - Date.parse(first.run.updatedAt);
    vi.setSystemTime(new Date(originalExpiry - 1));
    const renewed = await readView(await primary.update(first.run, first.lease.token, progress(first.run)));
    vi.setSystemTime(new Date(originalExpiry + 1));
    await expectError(await competing.claim(renewed), 409, 'import_run_conflict');
    vi.setSystemTime(new Date(Date.parse(renewed.updatedAt) + leaseDuration));
    await expectError(await primary.update(renewed, first.lease.token, progress(renewed)), 409, 'import_run_conflict');
    const second = await readClaim(await competing.claim(renewed));
    expect(second.lease.token).not.toBe(first.lease.token);
    expect(second.run.attempt).toBe(2);
    await expectError(
      await primary.update(second.run, first.lease.token, progress(second.run)),
      409,
      'import_run_conflict',
    );
    expect(await readView(await primary.read(admitted.id))).toEqual(second.run);
  });

  it('persists typed blockers and receipts across reopen and rejects stale or rewritten evidence', async () => {
    const path = join(testTempDir('game-import-db-'), 'import.sqlite');
    const firstApp = await setup(path);
    const admitted = await readView(await firstApp.admit(), 202);
    const first = await readClaim(await firstApp.claim(admitted));
    const inspected = receipt('inspect', first.run.attempt);
    const blocked = progress(first.run, {
      status: 'blocked',
      currentStage: 'rights',
      source,
      receipts: [inspected],
      blockers: [{ stage: 'rights', code: 'rights_review_required' }],
    });
    const stored = await readView(await firstApp.update(first.run, first.lease.token, blocked));
    expect(stored).toMatchObject(blocked);
    firstApp.deps.sqlite.close();

    const nextApp = await setup(path);
    expect(await readView(await nextApp.read(stored.id))).toEqual(stored);
    expect(await readView(await nextApp.admit(), 202)).toEqual(stored);
    const replayed = await nextApp.operatorRead(stored.id);
    expect(replayed.status).toBe(200);
    expect(await replayed.json()).toEqual({ run: stored, request: input });
    const second = await readClaim(await nextApp.claim(stored));
    expect((await nextApp.update(first.run, first.lease.token, blocked)).status).toBe(409);
    const rewritten = { ...inspected, evidenceDigest: '4'.repeat(64) };
    const withdrawn = progress(second.run, { receipts: [] });
    for (const invalid of [withdrawn, progress(second.run, { receipts: [rewritten] })]) {
      expect((await nextApp.update(second.run, second.lease.token, invalid)).ok).toBe(false);
    }
    const gap = progress(second.run, { receipts: [inspected, receipt('provision', second.run.attempt)] });
    expect((await nextApp.update(second.run, second.lease.token, gap)).ok).toBe(false);
    expect(await readView(await nextApp.read(stored.id))).toEqual(second.run);
  });

  it('rejects operator payloads that could disclose host state in the admin view', async () => {
    const { admit, claim, update, read } = await setup();
    const admitted = await readView(await admit(), 202);
    const { run, lease } = await readClaim(await claim(admitted));
    const invalid = { ...progress(run), source: { ...run.source, checkout: '/srv/private' } };
    await expectError(await update(run, lease.token, invalid), 422, 'invalid_request');
    const raw = await (await read(run.id)).json();
    expect(raw).toEqual(run);
    expect(JSON.stringify(raw)).not.toContain(lease.token);
    expect(JSON.stringify(raw)).not.toContain(idempotencyKey);
    expect(JSON.stringify(raw)).not.toContain(X.admin.userId);
  });
});

describe('admin game import cancellation', () => {
  it('cancels an idle run idempotently and prevents later claims', async () => {
    const { admit, cancel, claim } = await setup();
    const idle = await readView(await admit(), 202);
    const cancelled = await readView(await cancel(idle.id));
    expect(cancelled).toMatchObject({ status: 'cancelled', cancelRequested: true, revision: idle.revision + 1 });
    expect(await readView(await cancel(idle.id))).toEqual(cancelled);
    expect((await claim(cancelled)).status).toBe(409);
  });

  it('settles cancellation after the active lease expires without a worker acknowledgement', async () => {
    const { admit, claim, update, cancel, read } = await setup();
    vi.useFakeTimers({ toFake: ['Date'] });
    const admitted = await readView(await admit(), 202);
    const { run, lease } = await readClaim(await claim(admitted));
    const pending = await readView(await cancel(run.id));
    expect(pending).toMatchObject({ status: 'running', cancelRequested: true });
    vi.setSystemTime(new Date(Date.parse(lease.expiresAt) + 1));
    const settled = await readView(await read(run.id));
    expect(settled).toMatchObject({ status: 'cancelled', cancelRequested: true, revision: pending.revision + 1 });
    expect(await readView(await cancel(run.id))).toEqual(settled);
    await expectError(await claim(settled), 409, 'import_run_conflict');
    await expectError(
      await update(settled, lease.token, progress(settled, { status: 'cancelled' })),
      409,
      'import_run_conflict',
    );
  });

  it('fences a running worker and accepts its cancellation acknowledgement with existing evidence', async () => {
    const { admit, claim, update, cancel, read, provisioner } = await setup();
    const admitted = await readView(await admit(), 202);
    const { run, lease } = await readClaim(await claim(admitted));
    const inspected = receipt('inspect', run.attempt);
    const working = await readView(
      await update(
        run,
        lease.token,
        progress(run, {
          source,
          currentStage: 'rights',
          receipts: [inspected],
        }),
      ),
    );
    const pending = await readView(await cancel(run.id));
    expect(pending).toMatchObject({ status: 'running', cancelRequested: true, revision: working.revision + 1 });
    expect(await readView(await cancel(run.id))).toEqual(pending);
    expect((await claim(pending)).status).toBe(409);
    await expectError(await update(working, lease.token, progress(working)), 409, 'import_run_conflict');
    await expectError(await update(pending, lease.token, progress(pending)), 409, 'import_run_conflict');
    const acknowledged = await readView(await update(pending, lease.token, progress(pending, { status: 'cancelled' })));
    expect(acknowledged).toMatchObject({ status: 'cancelled', cancelRequested: true, receipts: [inspected], source });
    expect(await readView(await read(run.id))).toEqual(acknowledged);
    expect(await readView(await cancel(run.id))).toEqual(acknowledged);
    expect(provisioner.calls).toEqual([]);
  });
});

describe('admin game import cancellation with durable evidence', () => {
  it('preserves a private registration when cancellation arrives during its stage', async () => {
    const { admit, claim, update, cancel, read, deps, provisioner } = await setup();
    const admitted = await readView(await admit(), 202);
    const { run, lease } = await readClaim(await claim(admitted));
    const existing = ImportStage.options.slice(0, 6).map((stage) => receipt(stage, run.attempt));
    const candidate = { ...target, id: 124, revision: '5'.repeat(40) };
    const registering = await readView(
      await update(
        run,
        lease.token,
        progress(run, {
          currentStage: 'register',
          source,
          target: candidate,
          receipts: existing,
        }),
      ),
    );
    const registered = seedRegistration(deps);
    const pending = await readView(await cancel(registering.id));
    const receipts = [...existing, receipt('register', run.attempt)];
    const cancelled = await readView(
      await update(
        pending,
        lease.token,
        progress(pending, {
          status: 'cancelled',
          receipts,
          gameId: registered.id,
        }),
      ),
    );
    expect(cancelled).toMatchObject({ status: 'cancelled', target: candidate, receipts, gameId: registered.id });
    expect(await readView(await read(run.id))).toEqual(cancelled);
    expect(deps.db.select().from(schema.games).all()).toEqual([expect.objectContaining(registered)]);
    expect(provisioner.calls).toEqual([]);
  });

  it('retains later receipts if cancellation follows a rights revalidation blocker', async () => {
    const { admit, claim, update, cancel } = await setup();
    const admitted = await readView(await admit(), 202);
    const first = await readClaim(await claim(admitted));
    const receipts = ImportStage.options.slice(0, 4).map((stage) => receipt(stage, first.run.attempt));
    const candidate = { ...target, id: 124, revision: '5'.repeat(40) };
    const blocked = await readView(
      await update(
        first.run,
        first.lease.token,
        progress(first.run, {
          status: 'blocked',
          currentStage: 'rights',
          source,
          target: candidate,
          receipts,
          blockers: [{ stage: 'rights', code: 'rights_review_required' }],
        }),
      ),
    );
    const retry = await readClaim(await claim(blocked));
    const pending = await readView(await cancel(retry.run.id));
    const settled = await readView(
      await update(pending, retry.lease.token, progress(pending, { status: 'cancelled' })),
    );
    expect(settled).toMatchObject({ status: 'cancelled', currentStage: 'rights', target: candidate, receipts });
  });

  it('returns a completed private draft with its game ID and refuses to cancel it', async () => {
    const { admit, claim, update, cancel, read, deps } = await setup();
    const admitted = await readView(await admit(), 202);
    const { run, lease } = await readClaim(await claim(admitted));
    const registered = seedRegistration(deps);
    const gameId = registered.id;
    const receipts = ImportStage.options.map((stage) => receipt(stage, run.attempt));
    const complete = await readView(
      await update(
        run,
        lease.token,
        progress(run, {
          status: 'complete',
          currentStage: 'complete',
          source,
          target: { ...target, id: 124, revision: '5'.repeat(40) },
          gameId,
          receipts,
        }),
      ),
    );
    expect(complete).toMatchObject({ status: 'complete', gameId, receipts });
    await expectError(await cancel(complete.id), 409, 'import_already_complete');
    expect(await readView(await read(complete.id))).toEqual(complete);
    expect(deps.db.select().from(schema.games).all()).toEqual([expect.objectContaining(registered)]);
  });
});

function seedRegistration(deps: ReturnType<typeof makeDeps>) {
  const [githubOwner, githubRepo] = target.repository.split('/');
  const registered = {
    id: `g_${randomUUID()}`,
    ownerId: X.admin.userId,
    title: input.title,
    slug: input.slug,
    visibility: 'private',
    repoVisibility: 'private',
    githubOwner,
    githubRepo,
    githubPath: '',
    createdAt: new Date().toISOString(),
  } as const;
  deps.db.insert(schema.games).values(registered).run();
  return registered;
}
