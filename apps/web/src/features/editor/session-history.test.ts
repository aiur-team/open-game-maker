import { describe, expect, it, vi } from 'vitest';

import { createEditorSession } from './session';
import type { LocalChange } from './session-history';
import { entityId, intent, setup, snapshot } from './session-test-fixtures';
import { deleteEntityIntent } from './transactions';

/** An arena beside the design: every change to its layout is recorded, and Undo and Redo put a layout back. */
function arenaBeside({ accepts = () => true }: { accepts?: () => boolean } = {}) {
  const { store, applyDesign } = setup([]);
  const layouts: string[][] = [[]];
  const apply = vi.fn((layout: string[]) => accepts() && layouts.push(layout) > 0);
  const now = () => layouts.at(-1)!;
  return {
    store,
    applyDesign,
    now,
    apply,
    place: (id: string) => {
      const before = now();
      layouts.push([...before, id]);
      return store.getState().record!({ before, after: now(), apply } as LocalChange);
    },
    /** The game refuses a change afterwards: the layout before it comes back. */
    refuse: (before: string[]) => {
      layouts.push(before);
      return store.getState().rewind!(before);
    },
    undo: () => store.getState().undo(),
    redo: () => store.getState().redo(),
    line: () => ({ canUndo: store.getState().canUndo, canRedo: store.getState().canRedo }),
  };
}

const speed = (store: ReturnType<typeof setup>['store']) =>
  store.getState().doc.entities[entityId]?.props['enemy.speed'];

describe('a change that is not saved with the design', () => {
  it('is undone and redone in the order it was made among the saved ones', async () => {
    const { store, now, place, undo, redo, line } = arenaBeside();
    await place('brute');
    await store.getState().submit(intent());
    await place('sentinel');

    await undo();
    expect(now()).toEqual(['brute']);
    expect(speed(store)).toBe(4);
    await undo();
    expect(now()).toEqual(['brute']);
    expect(speed(store)).toBe(1);
    await undo();
    expect(now()).toEqual([]);
    expect(line()).toEqual({ canUndo: false, canRedo: true });

    await redo();
    await redo();
    await redo();
    expect(now()).toEqual(['brute', 'sentinel']);
    expect(speed(store)).toBe(4);
    expect(line()).toEqual({ canUndo: true, canRedo: false });
  });

  it('waits its turn behind a save, so an Undo pressed at once undoes it', async () => {
    const { store, now, place, undo } = arenaBeside();
    void store.getState().submit(intent());
    void place('brute');
    await undo();
    expect(now()).toEqual([]);
    expect(speed(store)).toBe(4);
  });

  it('stays in line where it cannot be undone now', async () => {
    let open = false;
    const { apply, now, place, undo, line } = arenaBeside({ accepts: () => open });
    await place('brute');
    await undo();
    expect(apply).toHaveBeenCalledOnce();
    expect(line()).toEqual({ canUndo: true, canRedo: false });
    open = true;
    await undo();
    expect(now()).toEqual([]);
    expect(line()).toEqual({ canUndo: false, canRedo: true });
  });

  it('is not recorded once the design is read-only', async () => {
    const { store, place, line } = arenaBeside();
    await store.getState().loseLease('other-session');
    await place('brute');
    expect(line()).toEqual({ canUndo: false, canRedo: false });
  });
});

describe('a change that was refused after it was made', () => {
  it('leaves no step behind, and neither does what was built on it', async () => {
    const { store, now, place, refuse, undo, line } = arenaBeside();
    await place('brute');
    const before = now();
    await place('refused');
    await store.getState().submit(intent());
    await place('built on it');
    await refuse(before);

    await undo();
    expect(speed(store)).toBe(1);
    expect(now()).toEqual(['brute']);
    await undo();
    expect(now()).toEqual([]);
    expect(line().canUndo).toBe(false);
  });

  it('is the undo itself: the step can be undone again', async () => {
    const { now, place, refuse, undo, line } = arenaBeside();
    await place('brute');
    await place('sentinel');
    const before = now();
    await undo();
    await refuse(before);
    expect(line()).toEqual({ canUndo: true, canRedo: false });
    await undo();
    await undo();
    expect(now()).toEqual([]);
    expect(line().canUndo).toBe(false);
  });

  it('takes a step out of Redo’s line too, but leaves the design’s', async () => {
    const { store, now, place, refuse, undo, redo, line } = arenaBeside();
    const empty = now();
    await place('refused');
    await store.getState().submit(intent());
    await undo();
    await undo();
    await refuse(empty);
    expect(line()).toEqual({ canUndo: false, canRedo: true });
    await redo();
    expect(speed(store)).toBe(4);
    expect(now()).toEqual([]);
    expect(line()).toEqual({ canUndo: true, canRedo: false });
  });

  it('is all of them when the game starts over', async () => {
    const { store, place, refuse, undo, line } = arenaBeside();
    await place('brute');
    await place('sentinel');
    await undo();
    expect(store.getState().steps?.map(({ how }) => how)).toEqual(['normal', 'normal', 'undo']);
    await refuse([]);
    expect(line()).toEqual({ canUndo: false, canRedo: false });
    /* The chat must not hear of things that are not there. */
    expect(store.getState().steps).toEqual([]);
  });
});

it('does not stand in the way of a preview that puts a removed thing back', async () => {
  const store = createEditorSession({
    sessionId: 'preview',
    leaseToken: 0,
    snapshot: snapshot(),
    ephemeral: true,
    api: {
      postTransaction: async (body) => ({ ok: true, rev: body.baseRev + 1 }),
      getSnapshot: async () => snapshot(),
    },
  });
  await store.getState().submit(intent());
  await store.getState().submit(deleteEntityIntent(store.getState().doc, entityId, 'Remove skeleton'));
  await store.getState().record!({ before: [], after: ['brute'], apply: () => true });
  await store
    .getState()
    .resetInstances({ groups: [{ controlId: 'enemy.count', prefab: 'skeleton', entityIds: [entityId] }], resets: [] });
  expect(store.getState().error).toBeUndefined();
  expect(speed(store)).toBe(4);
});
