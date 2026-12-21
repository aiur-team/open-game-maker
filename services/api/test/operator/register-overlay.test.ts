import { schema } from '@ogm/db';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';
import { seededApp, X } from '../admin-fixture.js';
import { INTERNAL_TOKEN } from '../helpers.js';

const body = {
  slug: 'fixture',
  title: 'Fixture',
  repo: { owner: 'example', name: 'games', path: 'games/fixture' },
  daemon: { port: 4011, checkoutPath: '/srv/games' },
  ownerId: X.owner.userId,
  repoVisibility: 'private',
};

it('reads overlay manifest descriptions while registering the repository root', async () => {
  const root = mkdtempSync(join(tmpdir(), 'overlay-registration-'));
  try {
    mkdirSync(join(root, 'ogm'));
    writeFileSync(join(root, 'ogm/gm.manifest.json'), JSON.stringify({ description: 'x'.repeat(31) }));
    const { app, deps } = await seededApp();
    const payload = { ...body, repo: { ...body.repo, path: '' }, daemon: { ...body.daemon, checkoutPath: root } };
    const send = () =>
      app.request('/internal/operator/games', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-ogm-internal': INTERNAL_TOKEN },
        body: JSON.stringify(payload),
      });
    expect((await send()).status).toBe(422);
    writeFileSync(join(root, 'ogm/gm.manifest.json'), JSON.stringify({ description: 'A fork' }));
    expect((await send()).status).toBe(201);
    expect(deps.db.select().from(schema.games).where(eq(schema.games.slug, 'fixture')).get()?.githubPath).toBe('');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
