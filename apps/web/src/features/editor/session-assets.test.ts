import { afterEach, describe, expect, it, vi } from 'vitest';
import { dismissToast, notifyState } from '../../lib/notify/slice';
import { createEditorSession } from './session';

import { apply } from '@ogm/design-log/browser';
import type { TransactionBody, TransactionPostResult } from './api';
import { copyEntity, createEntityIntent, createIntent } from './transactions';
import { assetChoice, doc, entityId, intent, setup, snapshot } from './session-test-fixtures';

afterEach(() => {
  vi.useRealTimers();
  for (const toast of notifyState().toasts) dismissToast(toast.id);
});

describe('asset transaction recovery', () => {
  it('restores the saved design after a selected asset could not be locked', async () => {
    const message = 'Could not save this asset. Please try again.';
    const { store, getSnapshot, applyDesign } = setup(
      [{ ok: false, kind: 'asset-unavailable', message }],
      snapshot(5, 2),
    );
    const choice = createIntent(
      doc(),
      [{ op: 'set', control: 'floor.music', targets: 'global', value: { id: 't1:music/track@1.0' } }],
      'Change music',
    );
    await store.getState().submit(choice);
    expect(getSnapshot).toHaveBeenCalledOnce();
    expect(store.getState()).toMatchObject({ headRev: 5, saved: 'saved', error: message, doc: doc(2) });
    expect(applyDesign).toHaveBeenLastCalledWith(doc(2), [], 5);
    expect(notifyState().toasts.map((toast) => toast.text)).toContain(message);
  });

  it('prevents more edits when the saved design cannot be reloaded after an asset lock failure', async () => {
    const message = 'Could not save this asset. Please try again.';
    const { store, getSnapshot, postTransaction } = setup([{ ok: false, kind: 'asset-unavailable', message }]);
    getSnapshot.mockRejectedValueOnce(new Error('offline'));
    await store.getState().submit(intent());
    await store.getState().submit(intent(store.getState().doc, 5));
    expect(store.getState()).toMatchObject({ readOnly: true, saved: 'not-saved' });
    expect(postTransaction).toHaveBeenCalledOnce();
  });

  it('does not replace newer editor state with a stale snapshot after an asset lock failure', async () => {
    const { store } = setup(
      [{ ok: false, kind: 'asset-unavailable', message: 'Could not save this asset. Please try again.' }],
      snapshot(3),
    );
    await store.getState().submit(intent());
    expect(store.getState()).toMatchObject({ readOnly: true, headRev: 4, saved: 'not-saved' });
  });

  it('drops edits queued against a rejected asset selection', async () => {
    const { store, postTransaction } = setup([]);
    let finish!: (result: TransactionPostResult) => void;
    postTransaction.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const choice = createIntent(
      doc(),
      [{ op: 'set', control: 'floor.music', targets: 'global', value: { id: 't1:music/track@1.0' } }],
      'Change music',
    );
    const first = store.getState().submit(choice);
    await vi.waitFor(() => expect(postTransaction).toHaveBeenCalledOnce());
    const second = store.getState().submit(intent(store.getState().doc, 5));
    finish({ ok: false, kind: 'asset-unavailable', message: 'Could not save this asset. Please try again.' });
    await Promise.all([first, second]);
    expect(postTransaction).toHaveBeenCalledOnce();
    expect(store.getState()).toMatchObject({ saved: 'saved', doc: doc(), error: expect.stringContaining('Could not') });
  });

  it('rebases queued asset swaps and preserves undo after the first lock succeeds', async () => {
    let authoritative = doc();
    let rev = 4;
    let finish!: () => void;
    const firstLock = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const postTransaction = vi.fn(async (body: TransactionBody) => {
      if (body.baseRev === 4) await firstLock;
      const command = body.commands[0]!;
      if (command.op === 'invoke') throw new Error('unexpected invoke');
      const previous =
        command.targets === 'global'
          ? authoritative.globals[command.control]
          : authoritative.entities[entityId]?.props[command.control];
      const inverseCommand =
        previous === undefined
          ? { op: 'reset' as const, control: command.control, targets: command.targets }
          : { op: 'set' as const, control: command.control, targets: command.targets, value: previous };
      authoritative = apply(authoritative, body.patches);
      return { ok: true as const, rev: ++rev, inverseCommands: [inverseCommand] };
    });
    const store = createEditorSession({
      sessionId: 'session-a',
      leaseToken: 8,
      snapshot: snapshot(),
      api: { postTransaction, getSnapshot: async () => snapshot() },
    });

    const first = store.getState().submit(assetChoice(store.getState().doc, 't1:music/a@1'));
    await vi.waitFor(() => expect(postTransaction).toHaveBeenCalledOnce());
    const captured = store.getState().doc;
    const second = store.getState().submit(assetChoice(captured, 't1:music/b@1'));
    const third = store.getState().submit(intent(captured, 5));
    finish();
    await Promise.all([first, second, third]);

    expect(store.getState().doc).toEqual(authoritative);
    expect(store.getState().doc.globals['floor.music']).toEqual({ id: 't1:music/b@1' });
    expect(store.getState().doc.entities[entityId]?.props['enemy.speed']).toBe(5);
    await store.getState().undo();
    expect(store.getState().doc).toEqual(authoritative);
    expect(store.getState().doc.entities[entityId]?.props['enemy.speed']).toBe(1);
    expect(store.getState().doc.globals['floor.music']).toEqual({ id: 't1:music/b@1' });
    await store.getState().undo();
    expect(store.getState().doc).toEqual(authoritative);
    expect(store.getState().doc.globals['floor.music']).toEqual({ id: 't1:music/a@1' });
  });

  it('preserves additional entity fields when a queued copy is rebased', async () => {
    const initial = snapshot();
    initial.doc.entities[entityId]!.customMetadata = { source: 'creator' };
    let authoritative = initial.doc;
    let rev = 4;
    let finish!: () => void;
    const firstLock = new Promise<void>((resolve) => (finish = resolve));
    const postTransaction = vi.fn(async (body: TransactionBody) => {
      if (body.baseRev === 4) await firstLock;
      authoritative = apply(authoritative, body.patches);
      return {
        ok: true as const,
        rev: ++rev,
        inverseCommands: [{ op: 'reset' as const, control: 'enemy.speed', targets: [entityId] }],
      };
    });
    const store = createEditorSession({
      sessionId: 'session-a',
      leaseToken: 8,
      snapshot: initial,
      api: { postTransaction, getSnapshot: async () => initial },
    });

    const first = store.getState().submit(assetChoice(store.getState().doc));
    await vi.waitFor(() => expect(postTransaction).toHaveBeenCalledOnce());
    const captured = store.getState().doc;
    const copied = copyEntity(captured.entities[entityId]!, 'e_01BX5ZZKBKACTAV9WEVGEMMVS0');
    const queuedEdit = store.getState().submit(intent(captured, 5));
    const queuedCopy = store.getState().submit(createEntityIntent(captured, copied, 'Copy skeleton'));
    finish();
    await Promise.all([first, queuedEdit, queuedCopy]);

    expect(store.getState().doc.entities[copied.id]).toEqual(copied);
    expect(authoritative.entities[copied.id]).toEqual(copied);
    expect(postTransaction.mock.calls[2]?.[0].patches).toEqual([
      { op: 'add', path: ['entities', copied.id], value: copied },
    ]);
  });

  it('fences queued edits when an asset conflict refresh fails', async () => {
    const { store, postTransaction, getSnapshot } = setup([]);
    let finish!: (result: TransactionPostResult) => void;
    postTransaction.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
    getSnapshot.mockRejectedValueOnce(new Error('offline'));

    const first = store.getState().submit(assetChoice(store.getState().doc));
    await vi.waitFor(() => expect(postTransaction).toHaveBeenCalledOnce());
    const queued = store.getState().submit(intent(store.getState().doc, 5));
    finish({ ok: false, kind: 'conflict', headRev: 5 });
    await Promise.all([first, queued]);

    expect(postTransaction).toHaveBeenCalledOnce();
    expect(store.getState()).toMatchObject({
      readOnly: true,
      saved: 'not-saved',
      error: expect.stringContaining('Reload'),
    });
    expect(notifyState().toasts.map((toast) => toast.text)).toContain(store.getState().error);
  });

  it.each<[string, TransactionPostResult]>([
    ['forbidden', { ok: false, kind: 'failure', status: 403, message: 'forbidden' }],
    ['missing game', { ok: false, kind: 'failure', status: 404, message: 'not found' }],
    ['invalid request', { ok: false, kind: 'failure', status: 422, message: 'invalid transaction' }],
    ['oversized request', { ok: false, kind: 'failure', status: 413, message: 'too large' }],
    ['invalid patches', { ok: false, kind: 'invalid', reason: 'invalid_patches' }],
    ['oversized patches', { ok: false, kind: 'invalid', reason: 'patch_too_large' }],
  ])('fences queued edits after an asset save fails: %s', async (_name, failure) => {
    const { store, postTransaction } = setup([]);
    let finish!: (result: TransactionPostResult) => void;
    postTransaction.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
    const first = store.getState().submit(assetChoice(store.getState().doc));
    await vi.waitFor(() => expect(postTransaction).toHaveBeenCalledOnce());
    const queued = store.getState().submit(intent(store.getState().doc, 5));
    finish(failure);
    await Promise.all([first, queued]);

    expect(postTransaction).toHaveBeenCalledOnce();
    expect(store.getState()).toMatchObject({
      readOnly: true,
      saved: 'not-saved',
      error: expect.stringContaining('Reload'),
    });
    expect(notifyState().toasts.map((toast) => toast.text)).toContain(store.getState().error);
    await store.getState().submit(intent(store.getState().doc, 6));
    expect(postTransaction).toHaveBeenCalledOnce();
  });

  it('bounds an asset conflict refresh that never returns', async () => {
    vi.useFakeTimers();
    const { store, postTransaction, getSnapshot } = setup([{ ok: false, kind: 'conflict', headRev: 5 }]);
    getSnapshot.mockImplementationOnce(() => new Promise(() => {}));

    const first = store.getState().submit(assetChoice(store.getState().doc));
    await vi.advanceTimersByTimeAsync(0);
    const queued = store.getState().submit(intent(store.getState().doc, 5));
    await vi.advanceTimersByTimeAsync(11_000);

    expect(getSnapshot).toHaveBeenCalledOnce();
    expect(store.getState()).toMatchObject({
      readOnly: true,
      saved: 'not-saved',
      error: expect.stringContaining('Reload'),
    });
    expect(postTransaction).toHaveBeenCalledOnce();
    await Promise.all([first, queued]);
  });

  it('fences queued edits when a retried asset transaction conflicts again', async () => {
    const { store, postTransaction } = setup([], snapshot(5, 2));
    let finish!: (result: TransactionPostResult) => void;
    postTransaction.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
    postTransaction.mockResolvedValueOnce({ ok: false, kind: 'conflict', headRev: 6 });

    const first = store.getState().submit(assetChoice(store.getState().doc));
    await vi.waitFor(() => expect(postTransaction).toHaveBeenCalledOnce());
    const queued = store.getState().submit(intent(store.getState().doc, 5));
    finish({ ok: false, kind: 'conflict', headRev: 5 });
    await Promise.all([first, queued]);

    expect(postTransaction).toHaveBeenCalledTimes(2);
    expect(store.getState()).toMatchObject({
      readOnly: true,
      saved: 'not-saved',
      error: expect.stringContaining('Reload'),
    });
    expect(notifyState().toasts.map((toast) => toast.text)).toContain(store.getState().error);
  });

  it('rejects a stale snapshot after an asset transaction conflicts', async () => {
    const { store, postTransaction } = setup([{ ok: false, kind: 'conflict', headRev: 5 }], snapshot(4));
    await store.getState().submit(assetChoice(store.getState().doc));

    expect(postTransaction).toHaveBeenCalledOnce();
    expect(store.getState()).toMatchObject({
      readOnly: true,
      saved: 'not-saved',
      error: expect.stringContaining('Reload'),
    });
  });

  it('fences an asset change that cannot be replayed after a conflict', async () => {
    const latest = { ...snapshot(5), doc: { ...doc(), entities: {} } };
    const { store, postTransaction } = setup([{ ok: false, kind: 'conflict', headRev: 5 }], latest);
    const change = createIntent(
      store.getState().doc,
      [
        {
          op: 'set',
          control: 'enemy.animation',
          targets: [entityId],
          value: { id: 't1:animation/run@1', clip: 'run' },
        },
      ],
      'Change animation',
    );

    await expect(store.getState().submit(change)).resolves.toBeUndefined();
    expect(postTransaction).toHaveBeenCalledOnce();
    expect(store.getState()).toMatchObject({
      readOnly: true,
      saved: 'not-saved',
      error: expect.stringContaining('Reload'),
    });
    expect(notifyState().toasts.map((toast) => toast.text)).toContain(store.getState().error);
  });
});
