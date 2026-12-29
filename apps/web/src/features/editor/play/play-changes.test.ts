import { expect, it } from 'vitest';

import { DesignDocSchema, type EditorCommand } from '@ogm/contracts/browser';

import { designServer } from '../session-test-fixtures';
import { createIntent } from '../transactions';
import { discardPlay, endPlay, keepPlay, markPlay, playChanges } from './play-changes';

/* What was changed while playing, and putting it back (issue 4435). */

const shipped = DesignDocSchema.parse({ schemaVersion: 1, globals: { hearts: 5, taken: 100 }, entities: {} });

function editor() {
  const server = designServer(shipped);
  const { store } = server;
  const change = (command: EditorCommand) =>
    store.getState().submit(createIntent(store.getState().doc, [command], 'Change', { baseValues: base }));
  const base = { 'hearts@global': 5, 'taken@global': 100 };
  return {
    ...server,
    set: (control: string, value: number) => change({ op: 'set', control, targets: 'global', value }),
    reset: (control: string) => change({ op: 'reset', control, targets: 'global' }),
    changed: () => playChanges(store.getState()).map(({ key }) => key),
    posted: () => server.postTransaction.mock.calls.map(([{ label, commands }]) => ({ label, commands })),
  };
}

it('puts a setting that was never touched back with one reset, so nothing marks it as changed', async () => {
  const { store, set, posted, changed, saved } = editor();
  markPlay(store);
  for (const hearts of [6, 8, 7]) await set('hearts', hearts);
  expect(changed()).toEqual(['hearts@global']);
  await discardPlay(store);
  expect(posted().slice(3)).toEqual([
    { label: 'Put back', commands: [{ op: 'reset', control: 'hearts', targets: 'global' }] },
  ]);
  expect(store.getState().doc.globals).toEqual({ hearts: 5, taken: 100 });
  expect(saved()).toEqual(store.getState().doc);
  expect(changed()).toEqual([]);
});

it('keeps what was set before the play, and leaves the settings the play did not touch', async () => {
  const { store, set, posted } = editor();
  await set('hearts', 6);
  await set('taken', 75);
  markPlay(store);
  await set('hearts', 9);
  await discardPlay(store);
  expect(posted().at(-1)!.commands).toEqual([{ op: 'set', control: 'hearts', targets: 'global', value: 6 }]);
  expect(store.getState().doc.globals).toEqual({ hearts: 6, taken: 75 });
});

it("brings the play's values back with Undo, and Discard with them", async () => {
  const { store, set, changed } = editor();
  markPlay(store);
  await set('hearts', 7);
  await set('taken', 75);
  await discardPlay(store);
  await store.getState().undo();
  expect(store.getState().doc.globals).toEqual({ hearts: 7, taken: 75 });
  expect(changed()).toEqual(['hearts@global', 'taken@global']);
  await store.getState().redo();
  expect(store.getState().doc.globals).toEqual({ hearts: 5, taken: 100 });
  expect(changed()).toEqual([]);
});

it('counts a change that Undo took back and Redo made again, and none that is back where it was', async () => {
  const { store, set, reset, changed } = editor();
  await set('hearts', 6);
  markPlay(store);
  await set('taken', 75);
  await store.getState().undo();
  expect(changed()).toEqual([]);
  await store.getState().undo();
  await store.getState().redo();
  expect(changed(), 'made before the play').toEqual([]);
  await store.getState().redo();
  expect(changed()).toEqual(['taken@global']);
  await reset('taken');
  expect(changed()).toEqual([]);
  await set('hearts', 8);
  await set('hearts', 6);
  expect(changed()).toEqual([]);
});

it('tells the changes of the play from those made after it', async () => {
  const { store, set, changed } = editor();
  markPlay(store);
  /* Still on its way to the server when the creator goes back to the editor. */
  const last = set('hearts', 7);
  endPlay(store);
  await last;
  await set('taken', 75);
  expect(changed()).toEqual(['hearts@global']);
  await discardPlay(store);
  expect(store.getState().doc.globals).toEqual({ hearts: 5, taken: 75 });

  markPlay(store);
  await set('hearts', 7);
  endPlay(store);
  await set('hearts', 8);
  expect(changed(), 'the creator changed it again').toEqual([]);
});

it('starts again after Keep and with the next play', async () => {
  const { store, set, changed } = editor();
  markPlay(store);
  await set('hearts', 7);
  keepPlay(store);
  expect(changed()).toEqual([]);
  await set('taken', 75);
  expect(changed()).toEqual(['taken@global']);
  markPlay(store);
  expect(changed()).toEqual([]);
  await set('hearts', 8);
  await discardPlay(store);
  expect(store.getState().doc.globals).toEqual({ hearts: 7, taken: 75 });
  endPlay(store);
  keepPlay(store);
  expect(store.getState().play).toBeUndefined();
});

it('still says what the play changed after another editor took over, and puts nothing back', async () => {
  const { store, set, changed, posted } = editor();
  markPlay(store);
  await set('hearts', 7);
  await store.getState().loseLease('other-session');
  expect(changed()).toEqual(['hearts@global']);
  await discardPlay(store);
  expect(posted()).toHaveLength(1);
});
