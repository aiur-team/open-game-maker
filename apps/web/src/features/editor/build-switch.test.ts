import { expect, it, vi } from 'vitest';

import type { Transaction } from '@ogm/contracts/browser';

import { buildId, doc, entityId, intent, setup, snapshot } from './session-test-fixtures';

// #3256: a new game's first build lands while the maker may be editing the starter.
const NEXT = 'b_01BX5ZZKBKACTAV9WEVGEMMVS1';
const switched = (rev: number) =>
  ({ rev, baseRev: rev - 1, kind: 'system', baseBuildId: NEXT, patches: [], inverse: [] }) as unknown as Transaction;

it('follows the new build when the server switches the branch', () => {
  const { store } = setup([]);
  expect(store.getState().buildId).toBe(buildId);
  store.getState().receive(switched(5));
  expect(store.getState()).toMatchObject({ buildId: NEXT, headRev: 5 });
});

it('keeps the build for a remote edit that is not a switch', () => {
  const { store } = setup([]);
  const remote = intent(doc(), 3);
  store.getState().receive({ ...switched(5), kind: 'manual', patches: remote.patches, inverse: remote.inverse });
  expect(store.getState().buildId).toBe(buildId);
});

it('carries an edit that was in flight when the switch landed onto the new build', async () => {
  const { store, postTransaction } = setup(
    [
      { ok: false, kind: 'conflict', headRev: 5 },
      { ok: true, rev: 6 },
    ],
    { ...snapshot(5), buildId: NEXT },
  );
  let answer!: () => void;
  const answered = new Promise<void>((resolve) => (answer = resolve));
  const first = postTransaction.getMockImplementation()!;
  postTransaction.mockImplementationOnce(async (body) => (await answered, first(body)));
  const saving = store.getState().submit(intent());
  await vi.waitFor(() => expect(postTransaction).toHaveBeenCalledOnce());
  store.getState().receive(switched(5));
  answer();
  await saving;
  expect(postTransaction.mock.calls.map(([body]) => body.baseRev)).toEqual([4, 5]);
  expect(store.getState()).toMatchObject({ buildId: NEXT, headRev: 6, saved: 'saved' });
  expect(store.getState().doc.entities[entityId]?.props['enemy.speed']).toBe(4);
});

it('does not undo a starter edit over the new build, and says why', async () => {
  const { store, postTransaction } = setup([{ ok: true, rev: 5 }]);
  await store.getState().submit(intent());
  store.getState().receive(switched(6));
  await store.getState().undo();
  expect(postTransaction).toHaveBeenCalledOnce();
  expect(store.getState()).toMatchObject({ canUndo: false, error: 'The design changed. Review it before undoing.' });
  expect(store.getState().doc.entities[entityId]?.props['enemy.speed']).toBe(4);
});
