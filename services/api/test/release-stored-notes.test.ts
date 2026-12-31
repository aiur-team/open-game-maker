import type { ChangeNote, Release } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { describe, expect, it } from 'vitest';

import { asUser, makeApp } from './helpers.js';
import { ids, insertBuild, insertManualTransaction, setup } from './release-fixtures.js';

type Note = Partial<ChangeNote> & { text: string };
const txId = (rev: number) => `${ids.tx1.slice(0, -1)}${rev}`;
const pr: Note = { source: 'pr:42', text: 'Goblins hit harder' };
const lock: Note = {
  source: `commit:${'a'.repeat(40)}`,
  text: 'assets: lock t1:pack/song@v1 for castle-game',
};

/**
 * A release stored with these notes, as every version before #3859 left them: each edit by the label it was saved with,
 * and each label once. Gives what the two routes that players' screens read say about it.
 */
async function stored(notes: Note[], labels: string[], noted: (label: string) => string = (label) => label) {
  const { deps, source } = setup();
  deps.db.update(schema.games).set({ visibility: 'listed' }).run();
  insertBuild(deps, source);
  labels.forEach((label, index) => insertManualTransaction(deps, { id: txId(index + 1), rev: index + 1, label }));
  const first = labels.filter((label, index) => labels.indexOf(label) === index);
  const edits = first.map((label) => ({ txId: txId(labels.indexOf(label) + 1), text: noted(label) }));
  const items = [...notes, ...edits].map((note) => ({ kind: 'change', ...note }));
  const json = JSON.stringify({ summary: items[0]!.text, items });
  const { app } = await makeApp(deps);
  const response = await app.request(`/api/v1/games/${ids.game}/publish`, {
    method: 'POST',
    headers: { ...asUser(ids.user), 'content-type': 'application/json' },
    body: JSON.stringify({ buildId: ids.build, changelog: JSON.parse(json) as unknown }),
  });
  expect(response.status).toBe(201);

  const read = async (path: string) =>
    (await app.request(`/api/v1/games/${ids.game}/${path}`, { headers: asUser(ids.user) })).json();
  const { releases } = (await read('releases')) as { releases: Release[] };
  const live = (await read('published')) as Release;
  const said = ({ changelog }: Release) => ({
    summary: changelog.summary,
    texts: changelog.items.map(({ text }) => text),
  });
  expect(said(live)).toEqual(said(releases[0]!));
  const row = deps.sqlite.prepare<[], { json: string }>('SELECT changelog_json AS json FROM releases').get()!;
  expect(JSON.parse(row.json)).toEqual(JSON.parse(json));
  return said(live);
}

describe('the notes of a release that is already stored', () => {
  it('has the real note, without the undone edits and the app’s own commit', async () => {
    const labels = ['scenes.chance', 'Undo scenes.chance', 'editor.floor', 'Undo editor.floor', 'scene.music'];
    expect(await stored([lock, pr], [...labels, 'Undo scene.music'])).toEqual({
      summary: 'Goblins hit harder',
      texts: ['Goblins hit harder'],
    });
  });

  it('keeps an edit in plain words, also one made again after Undo, but not one that stayed undone', async () => {
    const labels = [
      'Moved Goblin Scout',
      'Placed Boulder',
      'Undo Placed Boulder',
      'Removed Barrel',
      'Undo Removed Barrel',
      'Removed Barrel',
    ];
    expect((await stored([lock], labels)).texts).toEqual(['Moved Goblin Scout', 'Removed Barrel']);
  });

  it.each(['scene.music', 'Placed goblin1', 'Moved cave-stone', 'entity.create', 'Placed scenery:t1:pack/tree@v1'])(
    'leaves out the internal name in %s',
    async (label) => {
      expect(await stored([], [label])).toEqual({ summary: 'Updates', texts: [] });
    },
  );

  it('keeps names from the editor, whatever they look like', async () => {
    const names: Record<string, string> = { 'bat.stop': 'hit-stop', 'undo.time': 'Undo time: 1 → 3' };
    const { texts } = await stored([lock], Object.keys(names), (label) => names[label]!);
    expect(texts).toEqual(['hit-stop', 'Undo time: 1 → 3']);
  });

  it('keeps merged work and notes by hand that only look like the app’s lines', async () => {
    const notes = [
      { source: 'pr:43', text: 'assets: update sprites' },
      { source: 'pr:44', text: 'Undo in the shop' },
      { text: 'assets: new trees' },
    ];
    expect((await stored([lock, ...notes], [])).texts).toEqual(notes.map(({ text }) => text));
  });
});
