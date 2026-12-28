import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { ControlDecl, DesignDoc, EditorCommand, GameManifest, Patch, Release } from '@ogm/contracts';
import { apply, makeTransaction } from '@ogm/design-log';
import { expect, it } from 'vitest';

import { collectReleaseNotes } from '../../../packages/gm-cli/src/publish-release-notes.js';
import { testTempDir } from '../../../scripts/test/temp-directories.js';
import { makeApp } from './helpers.js';
import {
  designDoc,
  fixtureManifest,
  gravityControl,
  ids,
  insertBuild,
  insertManualTransaction,
  publish,
  setup,
} from './release-fixtures.js';

/** A setting the build leaves to the game's own default. */
const floor: ControlDecl = {
  ...gravityControl,
  id: 'editor.floor',
  label: 'Floor',
  path: '/globals/editor.floor',
  default: 1,
};
const manifest = {
  ...fixtureManifest([gravityControl, floor]),
  palette: { categories: [], items: [{ prefab: 'gob1', label: 'Goblin', category: 'enemies' }] },
  editorCategories: [
    { canvas: 'level', subcategories: [{ kind: 'assets', items: [{ id: 'cave-stone', label: 'Boulder' }] }] },
  ],
} as unknown as GameManifest;

/** The fixture game in its editor. Every change is saved as the editor saves it, with internal names in its label. */
async function editor(base: DesignDoc = designDoc()) {
  const { deps, source } = setup();
  insertBuild(deps, source);
  source.set(ids.game, ids.build, base, manifest);
  const { app } = await makeApp(deps);
  let doc = base;
  let rev = 0;
  const save = (label: string, commands: EditorCommand[], patches: Patch[]) => {
    doc = apply(doc, patches);
    rev += 1;
    insertManualTransaction(deps, { id: `${ids.tx1.slice(0, -1)}${rev}`, rev, label, commands, patches });
  };
  return {
    deps,
    source,
    save,
    set(control: string, value: unknown) {
      const commands: EditorCommand[] = [{ op: 'set', control, targets: 'global', value }];
      save(control, commands, makeTransaction(doc, commands).patches);
    },
    undo(control: string) {
      const commands: EditorCommand[] = [{ op: 'reset', control, targets: 'global' }];
      const baseValues = { [`${control}@global`]: base.globals[control] };
      save(`Undo ${control}`, commands, makeTransaction(doc, commands, { baseValues }).patches);
    },
    async release() {
      const response = await publish(app);
      expect(response.status).toBe(201);
      const { changelog } = (await response.json()) as Release;
      return { summary: changelog.summary, texts: changelog.items.map(({ text }) => text) };
    },
  };
}

/** What a build brings along from a repo with a merged PR and the app's own commit of a song the creator picked. */
function notesFromGit() {
  const dir = testTempDir('ogm-release-edit-notes-');
  const run = (...args: string[]) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim();
  const commit = (committer: string, file: string, title: string) => {
    writeFileSync(join(dir, 'games/castle-game', file), title);
    run('add', '.');
    run('-c', `user.name=${committer}`, '-c', 'user.email=test@example.invalid', 'commit', '-qm', title);
    return run('rev-parse', 'HEAD');
  };
  run('init', '-q');
  mkdirSync(join(dir, 'games/castle-game'), { recursive: true });
  const base = commit('Test', 'game.txt', 'Initial game');
  commit('GitHub', 'game.txt', 'Goblins hit harder (#42)');
  const head = commit('ogm-app[bot]', 'assets.lock.json', 'assets: lock t1:pack/song@v1 for castle-game');
  const git = (args: string[]) => {
    const { status, stdout, stderr } = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8' });
    return { ok: status === 0, out: stdout, err: stderr };
  };
  return collectReleaseNotes({ git, base, head, repoPath: 'games/castle-game', requireClassified: true });
}

it('lists a kept edit by its name in the editor, and neither an undone edit nor the app’s own commit', async () => {
  const { deps, set, undo, release } = await editor();
  const releaseNotes = { baseReleaseId: null, baseSha: null, entries: notesFromGit() };
  deps.sqlite.prepare('UPDATE builds SET release_notes_json = ?').run(JSON.stringify(releaseNotes));
  set('editor.floor', 3);
  set('world.gravity', 4);
  undo('world.gravity');

  expect(await release()).toEqual({ summary: 'Goblins hit harder', texts: ['Goblins hit harder', 'Floor: 1 → 3'] });
});

it('says on and off, and the names of choices, but only names a value without a short form', async () => {
  const { source, set, release } = await editor();
  const control = (id: string, widget: object, initial: unknown) =>
    ({ id, label: id, scope: 'global', path: `/globals/${id}`, widget, default: initial }) as ControlDecl;
  const options = [
    { value: 'e', label: 'Easy' },
    { value: 'h', label: 'Hard' },
  ];
  const controls = [
    control('world.fog', { kind: 'toggle' }, false),
    control('game.level', { kind: 'choice', options }, 'e'),
    control('bat.ways', { kind: 'path' }, []),
  ];
  source.set(ids.game, ids.build, designDoc(), { ...manifest, controls } as GameManifest);
  set('world.fog', true);
  set('game.level', 'h');
  set('bat.ways', [[1, 2]]);
  expect((await release()).texts).toEqual(['world.fog: off → on', 'game.level: Easy → Hard', 'bat.ways']);
});

/** Each step sets a value; one without a value is an undo. */
it.each<[string, [control: string, value?: number][]]>([
  ['undone', [['world.gravity', 4], ['world.gravity']]],
  [
    'undone, redone and undone again',
    [['world.gravity', 4], ['world.gravity'], ['world.gravity', 4], ['world.gravity']],
  ],
  [
    'changed back by hand',
    [
      ['world.gravity', 4],
      ['world.gravity', 9.8],
    ],
  ],
  [
    'changed back by hand to the game’s own default',
    [
      ['editor.floor', 3],
      ['editor.floor', 1],
    ],
  ],
  ['to something without a name in the editor', [['old.setting', 3]]],
])('says nothing about an edit %s', async (_what, steps) => {
  const { set, undo, release } = await editor();
  for (const [control, value] of steps) {
    if (value === undefined) undo(control);
    else set(control, value);
  }
  expect(await release()).toEqual({ summary: 'Updates', texts: [] });
});

it('still releases a build whose names can’t be read', async () => {
  const { source, set, release } = await editor();
  source.manifest = () => Promise.reject(new Error('unreadable'));
  set('editor.floor', 3);
  expect(await release()).toEqual({ summary: 'Updates', texts: [] });
});

it('lists an edit that players already had once it is taken back, and only in that release', async () => {
  const { set, undo, release } = await editor();
  set('editor.floor', 3);
  expect((await release()).texts).toEqual(['Floor: 1 → 3']);
  undo('editor.floor');
  expect((await release()).texts).toEqual(['Floor: 3 → 1']);
  expect((await release()).texts).toEqual([]);
});

it('names the things that were placed, moved and removed', async () => {
  const thing = (id: string, prefab: string) => ({
    id,
    prefab,
    level: 'main',
    origin: 'creator' as const,
    props: { pose: { position: [0, 0, 0] } },
  });
  const own = thing('e_1', 'gob1');
  const { save, release } = await editor({ ...designDoc(), entities: { [own.id]: own } });
  const place = (entity: ReturnType<typeof thing>) => {
    const { id, prefab, level, props } = entity;
    const args = { entityId: id, prefab, parent: level, props };
    save(
      `Placed ${prefab}`,
      [{ op: 'invoke', command: 'entity.create', args }],
      [{ op: 'add', path: ['entities', id], value: entity }],
    );
  };
  place(thing('e_2', 'gob1'));
  place(thing('e_3', 'cave-stone'));
  place(thing('e_4', 'scenery:t1:pack/tree@v1'));
  expect((await release()).texts).toEqual(['Placed Goblin', 'Placed Boulder']);

  /* A name and the numbers of a thing are the creator's own: no note, and no "Moved" for a thing that stayed. */
  const marks = { thing: { name: 'Doorstop' }, data: { health: 3 } };
  save(
    'Named cave-stone',
    [{ op: 'invoke', command: 'entity.transform', args: { entityId: 'e_3', ...marks } }],
    Object.entries(marks).map(([key, value]) => ({ op: 'add', path: ['entities', 'e_3', 'props', key], value })),
  );
  expect((await release()).texts).toEqual([]);

  const pose = { position: [5, 0, 0] };
  save(
    'Moved cave-stone',
    [{ op: 'invoke', command: 'entity.transform', args: { entityId: 'e_3', pose } }],
    [{ op: 'replace', path: ['entities', 'e_3', 'props', 'pose'], value: pose }],
  );
  save(
    'Removed gob1',
    [{ op: 'invoke', command: 'entity.delete', args: { entityId: own.id } }],
    [{ op: 'remove', path: ['entities', own.id] }],
  );
  expect((await release()).texts).toEqual(['Moved Boulder', 'Removed Goblin']);
});
