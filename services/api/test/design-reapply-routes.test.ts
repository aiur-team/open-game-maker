import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { ids, setGravity, setup } from './design-reapply.fixture.js';
import { asUser } from './helpers.js';

describe('design reapply routes', () => {
  it('answers a choice and switches to one tested-build transaction with the rebased design', async () => {
    const context = await setup();
    await setGravity(context, 15);

    const reportResponse = await context.app.request(`${context.branchUrl}/reapply/${ids.to}`, {
      headers: asUser(ids.creator),
    });
    expect(reportResponse.status).toBe(200);
    expect(await reportResponse.json()).toMatchObject({
      needsChoice: [{ key: 'world.gravity@global', mine: 15, allowed: 10 }],
    });

    const answered = await context.app.request(`${context.branchUrl}/reapply/${ids.to}/answers`, {
      method: 'POST',
      headers: context.headers,
      body: JSON.stringify({
        sessionId: 'browser-one',
        token: context.lease.token,
        answers: [{ key: 'world.gravity@global', choice: 'use_allowed' }],
      }),
    });
    expect(answered.status).toBe(200);
    const refreshed = await context.app.request(`${context.branchUrl}/reapply/${ids.to}`, {
      headers: asUser(ids.creator),
    });
    expect(await refreshed.json()).toMatchObject({ carried: ['world.gravity@global'], needsChoice: [] });

    const switched = await context.app.request(`${context.branchUrl}/switch`, {
      method: 'POST',
      headers: context.headers,
      body: JSON.stringify({ sessionId: 'browser-one', token: context.lease.token, buildId: ids.to }),
    });
    expect(switched.status).toBe(200);
    expect(await switched.json()).toMatchObject({ rev: 3 });

    const rows = context.deps.sqlite
      .prepare<[], { kind: string; label: string; base_build_id: string }>(
        'SELECT kind, label, base_build_id FROM design_transactions ORDER BY rev',
      )
      .all();
    expect(rows).toEqual([
      { kind: 'manual', label: 'Set gravity to 15', base_build_id: ids.from },
      { kind: 'system', label: 'Resolved world.gravity', base_build_id: ids.to },
      { kind: 'system', label: 'Switched to build 14', base_build_id: ids.to },
    ]);
    expect(
      context.deps.sqlite
        .prepare<[string], { latest_build_id: string }>('SELECT latest_build_id FROM branches WHERE id = ?')
        .get(context.branch.id),
    ).toEqual({ latest_build_id: ids.to });
    const designResponse = await context.app.request(`${context.branchUrl}/design?rev=head`, {
      headers: asUser(ids.creator),
    });
    expect(await designResponse.json()).toEqual({
      rev: 3,
      buildId: ids.to,
      branchId: context.branch.id,
      doc: { schemaVersion: 1, globals: { 'world.gravity': 10 }, entities: {} },
    });
  });

  it('rejects unknown answers, missing leases, and non-tested builds', async () => {
    const context = await setup();
    await setGravity(context, 15);
    const malformed = await context.app.request(`${context.branchUrl}/reapply/not-a-build`, {
      headers: asUser(ids.creator),
    });
    expect(malformed.status).toBe(400);
    expect(await malformed.json()).toMatchObject({ error: 'invalid_request' });

    const unknown = await context.app.request(`${context.branchUrl}/reapply/${ids.to}/answers`, {
      method: 'POST',
      headers: context.headers,
      body: JSON.stringify({
        sessionId: 'browser-one',
        token: context.lease.token,
        answers: [{ key: 'door.locked@global', choice: 'use_allowed' }],
      }),
    });
    expect(unknown.status).toBe(409);

    const noLease = await context.app.request(`${context.branchUrl}/switch`, {
      method: 'POST',
      headers: context.headers,
      body: JSON.stringify({ sessionId: 'other-browser', token: context.lease.token, buildId: ids.to }),
    });
    expect(noLease.status).toBe(423);

    const failed = await context.app.request(`${context.branchUrl}/switch`, {
      method: 'POST',
      headers: context.headers,
      body: JSON.stringify({ sessionId: 'browser-one', token: context.lease.token, buildId: ids.failed }),
    });
    expect(failed.status).toBe(409);
    expect(await failed.json()).toEqual({ error: 'build_not_tested' });

    writeFileSync(
      join(context.deps.config.gamesRoot, ids.game, ids.to, 'manifest.json'),
      JSON.stringify({ overrides: { aliases: {}, retired: [] } }),
    );
    const invalidManifest = await context.app.request(`${context.branchUrl}/switch`, {
      method: 'POST',
      headers: context.headers,
      body: JSON.stringify({ sessionId: 'browser-one', token: context.lease.token, buildId: ids.to }),
    });
    expect(invalidManifest.status).toBe(422);
    expect(await invalidManifest.json()).toEqual({
      error: 'build_manifest_invalid',
      details: { buildId: ids.to },
    });
  });
});
