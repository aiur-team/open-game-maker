import { expect, it, vi } from 'vitest';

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
