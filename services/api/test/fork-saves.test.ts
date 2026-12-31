import type { CommitResult, EditorSaveFile } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { commitScene } from '@ogm/design-log';
import { eq } from 'drizzle-orm';
import { expect, it, vi } from 'vitest';

import { allSceneSettings } from '../src/scenes/settings.js';
import { blankScene } from '../src/scenes/store.js';
import { commitSha, fork, world } from './forks-fixtures.js';
import { asUser } from './helpers.js';
import { ids } from './release-fixtures.js';

const json = (value: unknown) => JSON.stringify(value);
const layout = [{ id: 'a1', enemy: 'spear', position: [3, 0, 2] }];
const calm = { list: 'arena/settings', label: 'Calm', body: { values: { hearts: 7 } } };

function crypt(): EditorSaveFile[] {
  const blank = blankScene('castle-game', 'crypt');
  const saved = commitScene({
    ...{ head: { rev: 0, doc: blank }, log: [], baseRev: 0, author: 'creator', source: 'editor', label: '' },
    doc: { ...blank, layers: { ...blank.layers, extra: { kind: 'objects', order: 3 } } },
    now: new Date('2026-10-01T00:00:00Z'),
  });
  if (!saved.ok) throw new Error('fixture');
  return [
    { path: 'scenes/crypt.scene.json', content: json(saved.head) },
    { path: 'scenes/crypt.revs.jsonl', content: `${json(saved.revision)}\n` },
    {
      path: 'scenes/crypt.settings.json',
      content: json({ name: 'Old crypt', fields: { theme: 'bone' }, inPool: false }),
    },
  ];
}

/** A copy of a game whose repository holds these files. Its own repository has no checkout in the studio. */
async function copied(saves: EditorSaveFile[]) {
  const context = await world();
  const repository = { owner: 'studio', name: 'spooky-fork' };
  context.runtime.commit = {
    execute: vi.fn(async (): Promise<CommitResult> => ({ ok: true, sha: commitSha, repository, saves })),
  };
  const response = await fork(context.app, { visibility: 'private' });
  expect(response.status).toBe(201);
  const { game } = (await response.json()) as { game: { id: string } };
  const editor = async (path: string, init: RequestInit = {}) => {
    const headers = { ...asUser(ids.user), 'content-type': 'application/json' };
    const answer = await context.app.request(`/api/v1/games/${game.id}/editor${path}`, { ...init, headers });
    return (await answer.json()) as Record<string, unknown>;
  };
  return { ...context, copy: game.id, editor };
}

it('gives a copy the scenes, presets and fights of its original, with nothing left to commit', async () => {
  const { deps, copy, editor } = await copied([
    ...crypt(),
    { path: 'editor/fights/f1.json', content: json({ label: 'Spears', body: layout }) },
    { path: 'editor/presets/p1.json', content: json(calm) },
  ]);
  expect(await editor('/scenes')).toMatchObject({
    scenes: [{ id: 'crypt', rev: 1, name: 'Old crypt', fields: { theme: 'bone' }, inPool: false }],
  });
  expect(await editor('/scenes/crypt')).toMatchObject({ rev: 1, doc: { layers: { extra: { kind: 'objects' } } } });
  expect(await editor('/saved/fight')).toMatchObject({ saved: [{ id: 'f1', label: 'Spears', body: layout }] });
  expect(await editor('/saved/preset')).toMatchObject({ saved: [{ id: 'p1', ...calm }] });
  expect(allSceneSettings(deps.db, copy)('crypt').inherited).toBe(true);
  expect(deps.db.select().from(schema.uncommittedSaves).all()).toEqual([]);
});

it('lets the copy change them without touching the original', async () => {
  const { deps, copy, editor } = await copied([{ path: 'editor/presets/p1.json', content: json(calm) }]);
  await editor('/saved/preset/p1', { method: 'PATCH', body: json({ label: 'Calmer' }) });
  expect(await editor('/saved/preset')).toMatchObject({ saved: [{ id: 'p1', label: 'Calmer' }] });
  const { uncommittedSaves, editorSaved } = schema;
  expect(deps.db.select().from(uncommittedSaves).all()).toMatchObject([{ gameId: copy, kind: 'preset', id: 'p1' }]);
  expect(deps.db.select().from(editorSaved).where(eq(editorSaved.gameId, ids.game)).all()).toEqual([]);
});

it('makes the copy without a save nobody can read, and logs it', async () => {
  const { deps, editor } = await copied([
    { path: 'scenes/crypt.scene.json', content: '{' },
    { path: 'editor/presets/p1.json', content: json(calm) },
  ]);
  expect(await editor('/saved/preset')).toMatchObject({ saved: [{ id: 'p1' }] });
  expect(deps.db.select().from(schema.sceneHeads).all()).toEqual([]);
});
