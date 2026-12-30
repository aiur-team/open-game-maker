import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { SceneDoc } from '@ogm/contracts/browser';

const api = vi.hoisted(() => ({ getEditorScene: vi.fn(), saveEditorScene: vi.fn() }));
const restoreSceneRevision = vi.hoisted(() => vi.fn());
const pushToast = vi.hoisted(() => vi.fn());
vi.mock('../api', () => api);
vi.mock('./scene-api', () => ({ restoreSceneRevision }));
vi.mock('../../../lib/notify/slice', () => ({ pushToast }));

import { ApiError } from '../../../lib/api/client';
import { record } from '../map/edit';
import {
  goBackToRevision,
  holdReopening,
  isDrawingSaved,
  readScene,
  reopenScene,
  reopenSoon,
  saveScene,
  sceneWork,
  setSceneDrawing,
  watchScene,
} from './scene-work';

let count = 0;
let hall: string;
const watcher = { onHead: vi.fn(), onSaving: vi.fn() };
let stopWatching: () => void;

/** The hall with this many torches, so that two drawings of it are easy to tell apart. */
const doc = (torches: number): SceneDoc => ({
  schemaVersion: 1,
  game: 'game',
  scene: hall,
  packAdapter: 'models-3d',
  layers: { objects: { kind: 'objects', order: 0 } },
  objects: Object.fromEntries(
    Array.from({ length: torches }, (_, x) => [
      `torch-${x}`,
      { asset: 'torch', layer: 'objects', pose: { x, y: 0 }, rotation: 0 },
    ]),
  ),
  hd2d: {},
});
const opened = (rev: number, torches: number) => ({ rev, doc: doc(torches), author: null, sprites: {} });
function draw(torches: number) {
  const drawing = sceneWork('game', hall).drawing!;
  setSceneDrawing('game', hall, { ...drawing, history: record(drawing.history, doc(torches)) });
}
const torches = () => Object.keys(sceneWork('game', hall).drawing!.history.present.objects).length;

beforeEach(async () => {
  hall = `hall-${++count}`; // The work outlives a test, as it outlives a closed editor.
  api.getEditorScene.mockResolvedValue(opened(1, 1));
  stopWatching = watchScene('game', hall, watcher);
  await readScene('game', hall);
});
afterEach(() => {
  stopWatching();
  vi.resetAllMocks();
});

it('saves a drawing for whoever asks, and tells the open editor', async () => {
  expect(await saveScene('game', hall)).toBe(true);
  expect(api.saveEditorScene).not.toHaveBeenCalled();
  expect(watcher.onSaving).not.toHaveBeenCalled();

  draw(2);
  expect(isDrawingSaved(sceneWork('game', hall))).toBe(false);
  api.saveEditorScene.mockResolvedValueOnce({ rev: 2, doc: doc(2), saved: true });
  expect(await saveScene('game', hall)).toBe(true);
  expect(api.saveEditorScene).toHaveBeenCalledExactlyOnceWith('game', hall, {
    baseRev: 1,
    doc: doc(2),
    label: 'Map maker',
  });
  expect(isDrawingSaved(sceneWork('game', hall))).toBe(true);
  expect(watcher.onHead.mock.calls).toEqual([[{ rev: 2, doc: doc(2) }]]);
  expect(watcher.onSaving.mock.calls).toEqual([[true], [false]]);
});

it('keeps the steps made while a save was out, and those of a save that failed', async () => {
  draw(2);
  let finish!: (saved: unknown) => void;
  api.saveEditorScene.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
  const saving = saveScene('game', hall);
  draw(3);
  finish({ rev: 2, doc: doc(2), saved: true });
  expect(await saving).toBe(true);
  expect(torches()).toBe(3);
  expect(isDrawingSaved(sceneWork('game', hall))).toBe(false);

  api.saveEditorScene.mockRejectedValueOnce(new Error('offline'));
  expect(await saveScene('game', hall)).toBe(false);
  expect(api.saveEditorScene).toHaveBeenLastCalledWith('game', hall, expect.objectContaining({ baseRev: 2 }));
  expect(pushToast).toHaveBeenCalledExactlyOnceWith('Not saved');
  expect(torches()).toBe(3);
  expect(sceneWork('game', hall).saving).toBe(false);
});

it('says that somebody else changed the same pieces, and replaces them only with the next save', async () => {
  draw(2);
  api.saveEditorScene.mockRejectedValueOnce(new ApiError(409, { error: 'scene_changed', details: { rev: 4 } }));
  expect(await saveScene('game', hall)).toBe(false);
  expect(pushToast).toHaveBeenCalledExactlyOnceWith(
    'Not saved: someone else changed the same pieces. Save again to replace theirs.',
  );
  expect(torches()).toBe(2);

  api.saveEditorScene.mockResolvedValue({ rev: 5, doc: doc(2), saved: true });
  expect(await saveScene('game', hall)).toBe(true);
  expect(api.saveEditorScene).toHaveBeenLastCalledWith(
    'game',
    hall,
    expect.objectContaining({ baseRev: 1, replaces: 4 }),
  );
  draw(3);
  await saveScene('game', hall);
  expect(api.saveEditorScene.mock.lastCall![2]).not.toHaveProperty('replaces');
});

it('never takes away pieces that somebody else saved, by Undo or by steps made meanwhile', async () => {
  draw(2);
  api.saveEditorScene.mockResolvedValueOnce({ rev: 3, doc: doc(4), saved: true }); // Revision 2 was somebody else's.
  await saveScene('game', hall);
  expect(torches()).toBe(4);
  expect(sceneWork('game', hall).drawing!.history.past).toEqual([]);

  let finish!: (saved: unknown) => void;
  draw(5);
  api.saveEditorScene.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
  const saving = saveScene('game', hall);
  draw(6);
  finish({ rev: 5, doc: doc(9), saved: true });
  await saving;
  api.saveEditorScene.mockResolvedValueOnce({ rev: 6, doc: doc(9), saved: true });
  await saveScene('game', hall);
  /* Based on the revision the steps were made on, so the server puts only them on the newest one. */
  expect(api.saveEditorScene).toHaveBeenLastCalledWith(
    'game',
    hall,
    expect.objectContaining({ baseRev: 3, doc: doc(6) }),
  );
});

it('opens the newest saved head again, not the one the unsaved steps started from', async () => {
  reopenScene('game', hall);
  expect(watcher.onHead).toHaveBeenLastCalledWith({ rev: 1, doc: doc(1) });

  draw(2);
  api.getEditorScene.mockResolvedValueOnce(opened(5, 4)); // An agent saved its own work meanwhile.
  await readScene('game', hall);
  expect(torches()).toBe(2);
  reopenScene('game', hall);
  expect(watcher.onHead).toHaveBeenLastCalledWith({ rev: 5, doc: doc(4) });
});

it('can still undo a saved step after Play, until somebody else saves the scene', async () => {
  draw(2);
  api.saveEditorScene.mockResolvedValueOnce({ rev: 2, doc: doc(2), saved: true });
  await saveScene('game', hall);
  api.getEditorScene.mockResolvedValueOnce(opened(2, 2)); // Back from Play, the same scene opens.
  await readScene('game', hall);
  expect(isDrawingSaved(sceneWork('game', hall))).toBe(true);
  expect(sceneWork('game', hall).drawing!.history.past).toHaveLength(1);

  api.getEditorScene.mockResolvedValueOnce(opened(3, 4));
  await readScene('game', hall);
  expect(torches()).toBe(4);
  expect(sceneWork('game', hall).drawing!.history.past).toHaveLength(0);
});

it('saves a scene only after a read that is under way, so it never starts from a revision being replaced', async () => {
  let finish!: (scene: unknown) => void;
  api.getEditorScene.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
  draw(2);
  const reading = readScene('game', hall);
  api.saveEditorScene.mockResolvedValueOnce({ rev: 3, doc: doc(2), saved: true });
  const saving = saveScene('game', hall);
  await Promise.resolve();
  expect(api.saveEditorScene).not.toHaveBeenCalled();
  finish(opened(1, 1));
  await reading;
  expect(await saving).toBe(true);
});

it('goes back to an older revision without losing unsaved steps', async () => {
  draw(2);
  api.saveEditorScene.mockRejectedValueOnce(new Error('offline'));
  expect(await goBackToRevision('game', hall, 1)).toBe(false);
  expect(restoreSceneRevision).not.toHaveBeenCalled();

  api.saveEditorScene.mockResolvedValueOnce({ rev: 2, doc: doc(2), saved: true });
  api.getEditorScene.mockResolvedValueOnce(opened(3, 1));
  expect(await goBackToRevision('game', hall, 1)).toBe(true);
  expect(restoreSceneRevision).toHaveBeenCalledExactlyOnceWith('game', hall, 1);
  expect(torches()).toBe(1);
  expect(sceneWork('game', hall).drawing!.history.past).toEqual([]);
  expect(watcher.onHead).toHaveBeenLastCalledWith({ rev: 3, doc: doc(1) });
});

it('opens a scene again once the creator stops changing its settings, unless it is about to play', () => {
  vi.useFakeTimers();
  try {
    reopenSoon('game', hall);
    vi.advanceTimersByTime(300);
    reopenSoon('game', hall);
    vi.advanceTimersByTime(300);
    expect(watcher.onHead).not.toHaveBeenCalled();
    vi.advanceTimersByTime(100);
    expect(watcher.onHead).toHaveBeenCalledOnce();

    reopenSoon('game', hall);
    holdReopening('game', hall);
    vi.advanceTimersByTime(1_000);
    expect(watcher.onHead).toHaveBeenCalledOnce();
  } finally {
    vi.useRealTimers();
  }
});
