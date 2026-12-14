import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { schema } from '@ogm/db';

import { authContextFor } from '../../src/auth/routes.js';
import { ensureMainBranch } from '../../src/design/store.js';
import { startLocalApi } from './local-api.js';

it('provides a real session for the local system artifact transport', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ogm-local-session-'));
  const api = await startLocalApi(root);
  try {
    const session = await authContextFor(api.deps)!.auth.api.getSession({
      headers: new Headers({ authorization: `Bearer ${api.sessionToken}` }),
    });
    expect(session?.user.id).toBe(api.userId);
    expect(session?.session.id).toBeTruthy();
    const gameId = 'game1';
    const buildId = 'build1';
    const createdAt = '2026-11-01T20:30:00.000Z';
    api.deps.db
      .insert(schema.games)
      .values({
        id: gameId,
        ownerId: api.userId,
        title: 'Fixture',
        slug: 'fixture',
        githubPath: 'games/fixture',
        visibility: 'private',
        repoVisibility: 'private',
        createdAt,
      })
      .run();
    const branch = ensureMainBranch(api.deps.sqlite, gameId);
    const artifactPath = join(api.deps.config.gamesRoot, gameId, buildId);
    mkdirSync(artifactPath, { recursive: true });
    writeFileSync(join(artifactPath, '.complete'), '');
    api.deps.db
      .insert(schema.builds)
      .values({
        id: buildId,
        gameId,
        branchId: branch.id,
        gitSha: 'a'.repeat(40),
        sdkVersion: '1',
        saveSchemaVersion: 1,
        achievementCatalogHash: 'b'.repeat(64),
        status: 'tested',
        artifact: 'present',
        artifactPath,
        createdAt,
      })
      .run();
    const binding = await fetch(`${api.origin}/api/v1/artifacts/frame-bindings`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${api.sessionToken}`,
        'x-test-user': api.userId,
        'x-ogm-artifact-request': '1',
        'content-type': 'application/json',
        origin: api.deps.config.appOrigin,
      },
      body: JSON.stringify({ id: 'a'.repeat(32), kind: 'build', game: gameId, build: buildId }),
    });
    expect(binding.status).toBe(200);
  } finally {
    await api.close();
    rmSync(root, { recursive: true, force: true });
  }
});
