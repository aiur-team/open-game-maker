import { describe, expect, it } from 'vitest';
import { applyChangelogBackfill, changelogCandidates } from '../src/releases/changelog-backfill.js';
import { ids, insertBuild, publish, setup, sha } from './release-fixtures.js';
import { asUser, INTERNAL_TOKEN, makeApp } from './helpers.js';
import { eq } from 'drizzle-orm';
import { schema } from '@ogm/db';

describe('release changelog backfill', () => {
  it('fills missing release notes once and rejects a different build without overwriting existing notes', async () => {
    const { deps, source } = setup();
    deps.db.update(schema.games).set({ visibility: 'listed' }).where(eq(schema.games.id, ids.game)).run();
    insertBuild(deps, source);
    const { app } = await makeApp(deps);
    const release = (await (await publish(app)).json()) as { id: string };
    expect((await app.request('/internal/operator/games/castle-game/release-changelog-backfill')).status).toBe(401);
    expect(
      (
        await app.request('/internal/operator/games/castle-game/release-changelog-backfill', {
          headers: { 'x-ogm-internal': INTERNAL_TOKEN },
        })
      ).status,
    ).toBe(200);
    expect(changelogCandidates(deps, ids.game)).toMatchObject([{ id: release.id, sha, backfilled: false }]);
    const before = await app.request(`/api/v1/games/${ids.game}/published`, { headers: asUser(ids.user) });
    const etag = before.headers.get('etag')!;
    const entry = { id: release.id, sha, items: [{ kind: 'fix' as const, text: 'Fixed the gate' }] };
    expect(() => applyChangelogBackfill(deps, ids.game, [{ ...entry, sha: 'b'.repeat(40) }])).toThrow(
      'release_changed',
    );
    const body = JSON.stringify({ entries: [entry] });
    expect(
      (
        await app.request('/internal/operator/games/castle-game/release-changelog-backfill', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body,
        })
      ).status,
    ).toBe(401);
    const applied = await app.request('/internal/operator/games/castle-game/release-changelog-backfill', {
      method: 'POST',
      headers: { 'x-ogm-internal': INTERNAL_TOKEN, 'content-type': 'application/json' },
      body,
    });
    expect(applied.status).toBe(200);
    expect(await applied.json()).toEqual({ updated: 1 });

    expect(applyChangelogBackfill(deps, ids.game, [{ ...entry, items: [{ kind: 'change', text: 'Overwrite' }] }])).toBe(
      0,
    );
    const saved = deps.sqlite
      .prepare<[string], { changelog: string }>(
        'SELECT changelog_json AS changelog FROM release_changelog_backfills WHERE release_id = ?',
      )
      .get(release.id)!;
    expect(JSON.parse(saved.changelog)).toEqual({
      summary: 'Fixed the gate',
      items: [{ kind: 'fix', text: 'Fixed the gate' }],
    });
    const refreshed = await app.request(`/api/v1/games/${ids.game}/published`, {
      headers: { ...asUser(ids.user), 'if-none-match': etag },
    });
    expect(refreshed.status).toBe(200);
    expect(refreshed.headers.get('etag')).not.toBe(etag);
    const response = await app.request(`/api/v1/games/${ids.game}/releases`, { headers: asUser(ids.user) });
    expect(await response.json()).toMatchObject({
      releases: [{ id: release.id, changelog: { items: [{ text: 'Fixed the gate' }] } }],
    });
  });
});

it('adds PR notes to existing manual notes without modifying the original release row', async () => {
  const { deps, source } = setup();
  insertBuild(deps, source);
  deps.sqlite
    .prepare('INSERT INTO change_notes (id, game_id, kind, text, created_at) VALUES (?, ?, ?, ?, ?)')
    .run('manual', ids.game, 'change', 'Adjusted the lighting', '2026-11-01T20:30:00.000Z');
  const { app } = await makeApp(deps);
  const release = (await (await publish(app)).json()) as { id: string };
  const original = deps.sqlite
    .prepare<[string], { json: string }>('SELECT changelog_json AS json FROM releases WHERE id = ?')
    .get(release.id)!.json;
  expect(
    applyChangelogBackfill(deps, ids.game, [
      { id: release.id, sha, items: [{ kind: 'add', source: 'pr:41', text: 'Added a forest' }] },
    ]),
  ).toBe(1);
  expect(
    deps.sqlite
      .prepare<[string], { json: string }>('SELECT changelog_json AS json FROM releases WHERE id = ?')
      .get(release.id)!.json,
  ).toBe(original);
  const response = await app.request(`/api/v1/games/${ids.game}/releases`, { headers: asUser(ids.user) });
  expect(await response.json()).toMatchObject({
    releases: [
      { changelog: { items: [{ text: 'Adjusted the lighting' }, { text: 'Added a forest', source: 'pr:41' }] } },
    ],
  });
});
