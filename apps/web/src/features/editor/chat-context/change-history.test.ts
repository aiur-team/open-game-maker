import type { SceneDoc } from '@ogm/contracts/browser';
import { expect, it, vi } from 'vitest';
import { createStore } from 'zustand/vanilla';

import { historyOf, record } from '../map/edit';
import { sceneWork, setSceneDrawing, startScene } from '../scenes/scene-work';
import { createEditorSession } from '../session';
import { changeHistory } from './change-history';

// #5285: an Undo that the editor refuses must not be called done.
it('says whether the step was really taken back', async () => {
  const doc = { schemaVersion: 1 as const, globals: {}, entities: {} };
  const snapshot = { doc, rev: 0, buildId: null, headRev: 0 } as never;
  const session = createEditorSession({
    ...{ sessionId: 's', leaseToken: 1, snapshot, ephemeral: true },
    api: { postTransaction: vi.fn(), getSnapshot: vi.fn() },
  });
  let isFree = true;
  const step = { before: [], after: [], apply: () => isFree };
  const history = changeHistory(session, 'game', { current: { undo: () => void session.getState().undo() } });
  await session.getState().record!(step);
  const { id } = history.mark();
  expect(id).toBe(step);
  isFree = false;
  expect(await history.undo(id)).toBe(false);
  expect(history.mark().id).toBe(id);
  isFree = true;
  expect(await history.undo(id)).toBe(true);
  expect(await history.undo(id)).toBe(false);
});

it('knows a step again after the first save of a new scene', () => {
  const doc = { game: 'game', scene: 'draft', objects: {}, layers: {} } as never as SceneDoc;
  const live = { current: { steps: 'draft', undo: vi.fn() } };
  const history = changeHistory(createStore(() => ({})) as never, 'game', live);
  setSceneDrawing('game', 'draft', { rev: 0, saved: doc, history: record(historyOf(doc), { ...doc }) } as never);
  const { id } = history.mark();
  startScene('game', 'draft', { rev: 1, doc: { ...doc, scene: 'yard' } });
  live.current.steps = 'yard';
  expect(sceneWork('game', 'yard').drawing!.history.past).not.toBe(id);
  expect(history.mark().id).toBe(id);
});
