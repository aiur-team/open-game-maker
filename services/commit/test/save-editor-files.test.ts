import type { CommitOp } from '@ogm/contracts';
import { expect, it } from 'vitest';

import { changeFixture } from './change-fixture.js';

const head = (rev: number) => `${JSON.stringify({ rev, doc: { scene: 'cave' } }, null, 2)}\n`;
const op = (gameId: string, files: Record<string, string>, removed: string[] = []): CommitOp => ({
  kind: 'save_editor_files',
  gameId,
  files: Object.entries(files).map(([path, content]) => ({ path, content })),
  removed,
});
const cave = { 'scenes/cave.scene.json': head(2), 'scenes/cave.revs.jsonl': '{"rev":1}\n{"rev":2}\n' };

it('commits what the editor saved to the game’s folder, once, and takes away what was deleted there', async () => {
  const { shared, run } = changeFixture();
  const preset = { 'editor/presets/calm.json': '{ "label": "Calm" }\n' };
  const saved = await run(op('g_lantern', { ...cave, ...preset }));
  expect(saved).toMatchObject({ ok: true, sha: shared.branch('main') });
  expect(shared.text('main', 'games/lantern/scenes/cave.scene.json')).toBe(head(2));

  expect(await run(op('g_lantern', { ...cave, ...preset }))).toEqual(saved);
  expect(await run(op('g_lantern', {}, ['editor/fights/never-committed.json']))).toEqual(saved);

  await run(op('g_lantern', {}, ['editor/presets/calm.json']));
  const files = shared.git(['ls-tree', '-r', '--name-only', 'main']).split('\n');
  expect(files).toContain('games/lantern/scenes/cave.revs.jsonl');
  expect(files).not.toContain('games/lantern/editor/presets/calm.json');
  expect(files).toContain('games/secret/plan.txt');
});

it('keeps the files of an imported game with the others we add to it', async () => {
  const { own, run } = changeFixture();
  const lock = JSON.stringify({ version: 1, family: 'isometric-2d', pov: 'iso', assets: [] });
  own.commit({ 'gm.manifest.json': null, 'ogm/gm.manifest.json': '{}\n', 'ogm/assets.lock.json': lock });
  const saved = await run(op('g_harbour', cave));
  expect(saved).toMatchObject({ ok: true, sha: own.branch('main') });
  expect(own.text('main', 'ogm/scenes/cave.scene.json')).toBe(head(2));
});

it('never takes back a revision that only the repository has', async () => {
  const { shared, run } = changeFixture();
  shared.commit({ 'games/lantern/scenes/cave.scene.json': head(3) });
  expect(await run(op('g_lantern', cave))).toMatchObject({ ok: false });
  expect(shared.text('main', 'games/lantern/scenes/cave.scene.json')).toBe(head(3));
});

it('leaves a scene alone that main has with an agent’s later revisions', async () => {
  const { shared, run } = changeFixture();
  const later = { 'scene.json': head(3), 'revs.jsonl': '{"rev":1}\n{"rev":2}\n{"rev":3}\n' };
  shared.commit(
    Object.fromEntries(Object.entries(later).map(([at, text]) => [`games/lantern/scenes/cave.${at}`, text])),
  );
  const settings = { 'scenes/cave.settings.json': '{ "fields": {}, "inPool": true }\n' };
  expect(await run(op('g_lantern', { ...cave, ...settings }))).toMatchObject({ ok: true });
  expect(shared.text('main', 'games/lantern/scenes/cave.scene.json')).toBe(head(3));
  expect(shared.text('main', 'games/lantern/scenes/cave.settings.json')).toBe(settings['scenes/cave.settings.json']);
});

it('refuses what the boundary refuses, and any path that is not one of the editor’s', async () => {
  const { shared, start, run } = changeFixture();
  const mail = { 'editor/presets/calm.json': '{ "label": "write to someone@somewhere.org" }\n' };
  expect(await run(op('g_lantern', mail))).toMatchObject({ ok: false, verdict: { reasons: [{ code: 'pii' }] } });
  expect(shared.branch('main')).toBe(start.shared);
  const { CommitOp: schema } = await import('@ogm/contracts');
  for (const path of ['src/main.js', 'scenes/../src/main.scene.json', '../secret/scenes/a.scene.json'])
    expect(schema.safeParse(op('g_lantern', { [path]: 'x' })).success).toBe(false);
});

it('doesn’t stand in the way of a design save made on the build before it', async () => {
  const { shared, start, run } = changeFixture();
  await run(op('g_lantern', cave));
  const content = JSON.stringify({ schemaVersion: 1, globals: { lamps: 2 }, entities: {} });
  const files = [{ path: 'design/design.json', content }];
  const design = { kind: 'fold_design', gameId: 'g_lantern', base: start.shared, files } as const;
  expect(await run(design)).toMatchObject({ ok: true });
  expect(shared.text('main', 'games/lantern/scenes/cave.scene.json')).toBe(head(2));
});

it('leaves unreleased work out of a repository that everyone can read, whatever the studio takes it for', async () => {
  const { shared, start, games, run } = changeFixture();
  games.g_lantern = { ...games.g_lantern!, visibility: 'public' };
  const unreleased = { ...op('g_lantern', cave), unreleased: true } as CommitOp;
  expect(await run(unreleased)).toMatchObject({ ok: false, verdict: { reasons: [{ code: 'denylist' }] } });
  expect(shared.branch('main')).toBe(start.shared);
  expect(await run(op('g_lantern', cave))).toMatchObject({ ok: true });
});
