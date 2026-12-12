import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import type { DesignDoc, GameManifest } from '@ogm/contracts/browser';

import { dismissToast, notifyState } from '../../lib/notify/slice';
import type { TransactionPostResult } from './api';
import type { GameFrameController } from './frame';
import { GizmoOverlay } from './GizmoOverlay';
import { createEditorSession } from './session';
import { createIntent } from './transactions';

const entityId = 'e_01BX5ZZKBKACTAV9WEVGEMMVRZ';
const doc: DesignDoc = {
  schemaVersion: 1,
  globals: {},
  entities: {
    [entityId]: {
      id: entityId,
      prefab: 'skeleton',
      level: 'crypt',
      origin: 'creator',
      props: { pose: { position: [10, 10, 0] } },
    },
  },
};
const manifest = {
  dimension: '2d',
  view: 'main',
  presentation: { minLogical: { w: 100, h: 60 } },
  gizmos: { skeleton: ['translate'] },
} as unknown as GameManifest;

afterEach(() => {
  cleanup();
  for (const toast of notifyState().toasts) dismissToast(toast.id);
});

it.each(['refusal', 'redo conflict'] as const)('cancels a held drag after asset %s recovery', async (failure) => {
  let finishLock!: (result: TransactionPostResult) => void;
  const postTransaction = vi.fn(() => new Promise<TransactionPostResult>((resolve) => (finishLock = resolve)));
  const initialDoc = failure === 'redo conflict' ? { ...doc, globals: { 'floor.music': { id: 't3:game/old' } } } : doc;
  const initial = { rev: 4, buildId: 'b_01BX5ZZKBKACTAV9WEVGEMMVRZ', doc: initialDoc };
  const snapshot = { ...initial, rev: failure === 'redo conflict' ? 7 : 4 };
  if (failure === 'redo conflict') {
    postTransaction
      .mockResolvedValueOnce({
        ok: true,
        rev: 5,
        inverseCommands: [{ op: 'set', control: 'floor.music', targets: 'global', value: { id: 't3:game/old' } }],
      })
      .mockResolvedValueOnce({ ok: true, rev: 6 });
  }
  const frame = {
    applyDesign: vi.fn(),
    pick: vi.fn(),
    pickAt: vi.fn(),
    select: vi.fn(),
    onPicked: vi.fn(() => vi.fn()),
    onScreen: vi.fn(() => vi.fn()),
  } as unknown as GameFrameController;
  const session = createEditorSession({
    sessionId: 'session-a',
    leaseToken: 8,
    snapshot: initial,
    api: { postTransaction, getSnapshot: async () => snapshot },
    applyDesign: (next, patches, rev) => frame.applyDesign(rev, next, patches),
  });
  session.getState().setSelection([entityId]);
  const commitStroke = vi.spyOn(session.getState(), 'commitStroke');
  render(
    <GizmoOverlay frame={frame} manifest={manifest} session={session} snap={{ version: 1, enabled: false, grid: 1 }} />,
  );

  const choice = createIntent(
    initialDoc,
    [{ op: 'set', control: 'floor.music', targets: 'global', value: { id: 't1:music/track@1.0' } }],
    'Change music',
  );
  let saving!: Promise<void>;
  if (failure === 'redo conflict') {
    await act(async () => {
      await session.getState().submit(choice);
      await session.getState().undo();
    });
  }
  act(() => {
    saving = failure === 'redo conflict' ? session.getState().redo() : session.getState().submit(choice);
  });
  const expectedPosts = failure === 'redo conflict' ? 3 : 1;
  await waitFor(() => expect(postTransaction).toHaveBeenCalledTimes(expectedPosts));
  const canvas = screen.getByLabelText('Editor canvas');
  vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 100, height: 60 } as DOMRect);
  fireEvent.pointerDown(screen.getByRole('button', { name: 'Move skeleton' }), {
    clientX: 10,
    clientY: 10,
    pointerId: 4,
  });
  fireEvent.pointerMove(canvas, { clientX: 20, clientY: 10, pointerId: 4 });
  expect(vi.mocked(frame.applyDesign).mock.lastCall?.[1].globals['floor.music']).toEqual({ id: 't1:music/track@1.0' });

  await act(async () => {
    finishLock(
      failure === 'redo conflict'
        ? { ok: false, kind: 'conflict', headRev: 7 }
        : { ok: false, kind: 'asset-unavailable', message: 'Could not save this asset. Please try again.' },
    );
    await saving;
  });
  expect(session.getState()).toMatchObject({ doc: initialDoc, saved: 'saved', readOnly: false });
  expect(frame.applyDesign).toHaveBeenLastCalledWith(snapshot.rev, initialDoc, []);
  vi.mocked(frame.applyDesign).mockClear();
  fireEvent.pointerMove(canvas, { clientX: 30, clientY: 10, pointerId: 4 });
  fireEvent.pointerUp(canvas, { clientX: 30, clientY: 10, pointerId: 4 });
  expect(frame.applyDesign).not.toHaveBeenCalled();
  expect(commitStroke).not.toHaveBeenCalled();
  expect(postTransaction).toHaveBeenCalledTimes(expectedPosts);
});

it.each(['held', 'released'] as const)(
  'discards a %s terrain stroke when an asset refusal restores the saved design',
  async (strokeState) => {
    let finishLock!: (result: TransactionPostResult) => void;
    const postTransaction = vi.fn(() => new Promise<TransactionPostResult>((resolve) => (finishLock = resolve)));
    const initialDoc = { ...doc, globals: { 'scenery.terrain': [] } };
    const snapshot = { rev: 4, buildId: 'b_01BX5ZZKBKACTAV9WEVGEMMVRZ', doc: initialDoc };
    const positions: Array<(position: [number, number, number] | null) => void> = [];
    const frame = {
      applyDesign: vi.fn(),
      pick: vi.fn(),
      select: vi.fn(),
      onPicked: vi.fn(() => vi.fn()),
      onScreen: vi.fn(() => vi.fn()),
      project: vi.fn(() => new Promise<[number, number, number] | null>((resolve) => positions.push(resolve))),
    } as unknown as GameFrameController;
    const session = createEditorSession({
      sessionId: 'session-a',
      leaseToken: 8,
      snapshot,
      api: { postTransaction, getSnapshot: async () => snapshot },
      applyDesign: (next, patches, rev) => frame.applyDesign(rev, next, patches),
    });
    render(
      <GizmoOverlay
        activePrefab="scenery-band:water"
        frame={frame}
        manifest={{ ...manifest, dimension: '3d', capabilities: ['editor.project'] }}
        session={session}
        snap={{ version: 1, enabled: false, grid: 1 }}
      />,
    );
    const choice = createIntent(
      initialDoc,
      [{ op: 'set', control: 'floor.music', targets: 'global', value: { id: 't1:music/track@1.0' } }],
      'Change music',
    );
    let saving!: Promise<void>;
    act(() => {
      saving = session.getState().submit(choice);
    });
    await waitFor(() => expect(postTransaction).toHaveBeenCalledOnce());
    const submit = vi.spyOn(session.getState(), 'submit');
    const canvas = screen.getByLabelText('Editor canvas');
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 100, height: 60 } as DOMRect);
    fireEvent.pointerDown(canvas, { pointerId: 1, clientX: 10, clientY: 10 });
    fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 40, clientY: 30 });
    if (strokeState === 'released') fireEvent.pointerUp(canvas, { pointerId: 1, clientX: 40, clientY: 30 });
    expect(positions).toHaveLength(2);

    await act(async () => {
      finishLock({ ok: false, kind: 'asset-unavailable', message: 'Could not save this asset. Please try again.' });
      await saving;
    });
    if (strokeState === 'held') fireEvent.pointerUp(canvas, { pointerId: 1, clientX: 40, clientY: 30 });
    await act(async () => {
      positions[0]!([2, 0, 1]);
      positions[1]!([4, 0, 2]);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(submit).not.toHaveBeenCalled();
    expect(postTransaction).toHaveBeenCalledOnce();
  },
);
