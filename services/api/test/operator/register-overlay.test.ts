import { schema } from '@ogm/db';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { seededApp, X } from '../admin-fixture.js';
import { INTERNAL_TOKEN } from '../helpers.js';
import { SNIVEL, writeLock } from '../private-assets-fixture.js';

const body = {
  slug: 'fixture',
  title: 'Fixture',
  repo: { owner: 'example', name: 'games', path: '' },
  daemon: { port: 4011 },
  ownerId: X.owner.userId,
  repoVisibility: 'private',
};
let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'overlay-registration-'));
  mkdirSync(join(root, 'ogm'));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

async function registration() {
  const { app, deps } = await seededApp();
  return {
    send: (extra: object = {}) =>
      app.request('/internal/operator/games', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-ogm-internal': INTERNAL_TOKEN },
        body: JSON.stringify({ ...body, daemon: { ...body.daemon, checkoutPath: root }, ...extra }),
      }),
    game: () => deps.db.select().from(schema.games).where(eq(schema.games.slug, 'fixture')).get(),
  };
}

it('reads overlay manifest descriptions while registering the repository root', async () => {
  writeFileSync(join(root, 'ogm/gm.manifest.json'), JSON.stringify({ description: 'x'.repeat(31) }));
  const { send, game } = await registration();
  expect((await send()).status).toBe(422);
  writeFileSync(join(root, 'ogm/gm.manifest.json'), JSON.stringify({ description: 'A fork' }));
  expect((await send()).status).toBe(201);
  expect(game()?.githubPath).toBe('');
});

it('refuses to register an overlay game as listed while its asset lock holds a restricted asset', async () => {
  writeFileSync(join(root, 'ogm/gm.manifest.json'), JSON.stringify({ description: 'A fork' }));
  writeLock(join(root, 'ogm'), { lock: 'public' });
  const { send, game } = await registration();
  const refused = await send({ visibility: 'listed' });
  expect(refused.status).toBe(409);
  expect(await refused.json()).toMatchObject({ error: 'private_assets_locked', details: { assets: [SNIVEL] } });
  expect(game()).toBeUndefined();
  writeLock(join(root, 'ogm'), { lock: 'public', redistribution: 'free' });
  expect((await send({ visibility: 'listed' })).status).toBe(201);
  expect(game()?.visibility).toBe('listed');
});
