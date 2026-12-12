import { SceneDocSchema, type SceneDoc } from '@ogm/contracts/browser';
import { expect, it, vi } from 'vitest';
import { rebaseSceneEdit, SceneAutosave } from './scene-autosave';

it('keeps a concurrent server change while rebasing an edit made during a save', () => {
  const sent = { cells: { a: { asset: 'old' }, b: { asset: 'empty' } } };
  const latest = { cells: { a: { asset: 'new' }, b: { asset: 'empty' } } };
  const saved = { cells: { a: { asset: 'old', lockedBy: 'creator' }, b: { asset: 'agent' } } };
  expect(rebaseSceneEdit(sent, latest, saved)).toEqual({
    cells: { a: { asset: 'new', lockedBy: 'creator' }, b: { asset: 'agent' } },
  });
});

it('rebases a changed tile as one scene unit rather than combining incompatible assets and facings', () => {
  const sent = { layers: { floor: { kind: 'tiles', order: 0, tiles: { '1,1': { asset: 'old', facing: 'N' } } } } };
  const edited = { layers: { floor: { kind: 'tiles', order: 0, tiles: { '1,1': { asset: 'old', facing: 'E' } } } } };
  const saved = { layers: { floor: { kind: 'tiles', order: 0, tiles: { '1,1': { asset: 'new', facing: 'N' } } } } };
  expect(rebaseSceneEdit(sent, edited, saved)).toEqual(edited);
});

it('restores an agent-deleted layer when a pending creator edit still needs it', () => {
  const sent = { layers: { props: { kind: 'objects', order: 0 } }, objects: { chair: { layer: 'props', x: 1 } } };
  const edited = { layers: sent.layers, objects: { chair: { layer: 'props', x: 2 } } };
  const saved = { layers: {}, objects: {} };
  expect(rebaseSceneEdit(sent, edited, saved)).toEqual(edited);
  expect(saved).toEqual({ layers: {}, objects: {} });
});

it('restores only newly edited tiles when an agent deleted their layer', () => {
  const originalTiles = { '1,1': { asset: 'old' } };
  const floor = { kind: 'tiles', order: 0, tiles: originalTiles };
  const sent = { layers: { floor }, objects: {}, hd2d: {} };
  const saved = { ...sent, layers: {} };
  const addedTiles = { '2,2': { asset: 'new' } };
  const painted = { ...sent, layers: { floor: { ...floor, tiles: { ...originalTiles, ...addedTiles } } } };
  expect(rebaseSceneEdit(sent, painted, saved)).toEqual({
    ...sent,
    layers: { floor: { ...floor, tiles: addedTiles } },
  });
  const erased = { ...sent, layers: { floor: { ...floor, tiles: {} } } };
  expect(rebaseSceneEdit(sent, erased, saved)).toEqual(saved);
});

it('rebases a paint and its undo when a concurrent save changes the layer kind', () => {
  const sent: SceneDoc = {
    schemaVersion: 1,
    game: 'game',
    scene: 'room',
    packAdapter: 'test',
    layers: { floor: { kind: 'tiles', order: 0, tiles: { '1,1': { asset: 'old' } } } },
    objects: {},
    hd2d: {},
  };
  const saved: SceneDoc = {
    ...sent,
    layers: { floor: { kind: 'objects', order: 0 }, props: { kind: 'objects', order: 1 } },
    objects: {
      moved: { asset: 'chair', layer: 'floor', pose: { x: 1, y: 1 } },
      kept: { asset: 'chair', layer: 'props', pose: { x: 2, y: 2 } },
    },
  };
  const tiles = { '2,2': { asset: 'new' } };
  const painted: SceneDoc = {
    ...sent,
    layers: { floor: { ...sent.layers.floor!, tiles: { ...sent.layers.floor!.tiles, ...tiles } } },
  };
  const rebased = SceneDocSchema.parse(rebaseSceneEdit(sent, painted, saved));
  expect(rebased.layers).toEqual({ ...saved.layers, floor: { kind: 'tiles', order: 0, tiles } });
  expect(rebased.objects).toEqual({ kept: saved.objects.kept });

  const erased: SceneDoc = { ...sent, layers: { floor: { ...sent.layers.floor!, tiles: {} } } };
  expect(rebaseSceneEdit(sent, erased, saved)).toEqual(saved);
  expect(rebaseSceneEdit(painted, sent, saved)).toEqual(saved);
});

it('does not serialize an unchanged large scene subtree for each history entry', () => {
  const untouched = {
    floor: {
      kind: 'tiles',
      order: 0,
      tiles: Object.fromEntries(Array.from({ length: 2000 }, (_, x) => [`${x},0`, { asset: 'stone' }])),
    },
  };
  const sent = { layers: untouched, objects: {}, hd2d: {}, marker: 1 };
  const edited = { ...sent, marker: 2 };
  const saved = { ...sent, marker: 1 };
  const stringify = vi.spyOn(JSON, 'stringify');
  try {
    expect(rebaseSceneEdit(sent, edited, saved)).toEqual(edited);
    expect(stringify.mock.calls.some(([value]) => value === sent || value === edited || value === untouched)).toBe(
      false,
    );
  } finally {
    stringify.mockRestore();
  }
});

it('serializes saves and follows an in-flight revision with the latest edit', async () => {
  const original = { name: 'before' };
  const first = { name: 'first' };
  const second = { name: 'second' };
  let current = { rev: 1, saved: original, doc: first };
  let finish!: (value: { rev: number; doc: typeof first }) => void;
  const write = vi
    .fn()
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    )
    .mockImplementationOnce(async (_rev, doc) => ({ rev: 3, doc }));
  const queue = new SceneAutosave({
    read: () => current,
    write,
    saved: (sent, result) => {
      current = { rev: result.rev, saved: result.doc, doc: current.doc === sent ? result.doc : current.doc };
    },
    failed: vi.fn(),
  });
  const flushing = queue.flush();
  await vi.waitFor(() => expect(write).toHaveBeenCalledWith(1, first, expect.any(AbortSignal)));
  current = { ...current, doc: second };
  void queue.flush();
  expect(write).toHaveBeenCalledTimes(1);
  finish({ rev: 2, doc: first });
  await flushing;
  expect(write).toHaveBeenNthCalledWith(2, 2, second, expect.any(AbortSignal));
  expect(current).toEqual({ rev: 3, saved: second, doc: second });
});

it('keeps failed edits dirty and allows a later retry', async () => {
  const old = { name: 'old' };
  const edited = { name: 'edited' };
  let current = { rev: 1, saved: old, doc: edited };
  const write = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ rev: 2, doc: edited });
  const failed = vi.fn();
  const queue = new SceneAutosave({
    read: () => current,
    write,
    failed,
    saved: (_sent, result) => {
      current = { rev: result.rev, saved: result.doc, doc: result.doc };
    },
  });
  await queue.flush();
  expect(failed).toHaveBeenCalledOnce();
  expect(current.doc).toBe(edited);
  expect(current.saved).toBe(old);
  await queue.flush();
  expect(current.rev).toBe(2);
});

it('saves an undo when the preceding write committed but its reply was lost', async () => {
  const original = { name: 'before' };
  const edited = { name: 'edited' };
  let current = { rev: 1, doc: edited, saved: original };
  let loseReply!: (reason: Error) => void;
  const write = vi
    .fn()
    .mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          loseReply = reject;
        }),
    )
    .mockResolvedValueOnce({ rev: 2, doc: edited })
    .mockResolvedValueOnce({ rev: 3, doc: original });
  const queue = new SceneAutosave({
    read: () => current,
    write,
    saved: (sent, result) => {
      current = { rev: result.rev, doc: rebaseSceneEdit(sent, current.doc, result.doc), saved: result.doc };
    },
    failed: vi.fn(),
  });
  const saving = queue.flush();
  await vi.waitFor(() => expect(write).toHaveBeenCalledOnce());
  current = { ...current, doc: original };
  loseReply(new TypeError('connection lost'));
  await saving;

  await queue.flush();
  expect(write.mock.calls.map(([rev, doc]) => [rev, doc])).toEqual([
    [1, edited],
    [1, edited],
    [2, original],
  ]);
  expect(current).toEqual({ rev: 3, doc: original, saved: original });
});

it('aborts a stalled save and leaves it available for retry', async () => {
  const old = { name: 'old' };
  const edited = { name: 'edited' };
  let signal: AbortSignal | undefined;
  const failed = vi.fn();
  const queue = new SceneAutosave(
    {
      read: () => ({ rev: 1, saved: old, doc: edited }),
      write: (_rev, _doc, abort) => {
        signal = abort;
        return new Promise(() => undefined);
      },
      saved: vi.fn(),
      failed,
    },
    20,
  );
  await queue.flush();
  expect(signal?.aborted).toBe(true);
  expect(failed).toHaveBeenCalledOnce();
});
