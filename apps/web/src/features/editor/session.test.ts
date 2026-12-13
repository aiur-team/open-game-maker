import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Transaction } from '@ogm/contracts/browser';
import { canonical, reduce } from '@ogm/design-log/browser';

import { ApiError } from '../../lib/api/client';
import type { DesignSnapshot, TransactionBody, TransactionPostResult } from './api';
import { createEditorSession as createSession, type EditorSessionOptions } from './session';
import { createIntent, deleteEntityIntent } from './transactions';
import { assetChoice, buildId, doc, entityId, intent, setup as setupSession, snapshot } from './session-test-fixtures';

const createEditorSession = (options: EditorSessionOptions) => createSession({ ...options, liveEdit: true });
const setup = (results: TransactionPostResult[], authoritative = snapshot()) =>
  setupSession(results, authoritative, true);

afterEach(() => {
  vi.useRealTimers();
});

describe('editor session', () => {
  it('waits for a released gesture to submit and save before Play', async () => {
    let finishProjection!: () => void;
    let finishSave!: (result: TransactionPostResult) => void;
    const projected = new Promise<void>((resolve) => {
      finishProjection = resolve;
    });
    const response = new Promise<TransactionPostResult>((resolve) => {
      finishSave = resolve;
    });
    const { store, postTransaction } = setup([]);
    postTransaction.mockReturnValueOnce(response);
    const state = store.getState();
    state.trackGesture?.(projected.then(() => state.submit(intent())));
    const ready = vi.fn();
    const flushing = state.flush().then(ready);
    await Promise.resolve();
    expect(ready).not.toHaveBeenCalled();
    finishProjection();
    await vi.waitFor(() => expect(postTransaction).toHaveBeenCalledOnce());
    expect(ready).not.toHaveBeenCalled();
    finishSave({ ok: true, rev: 5 });
    await flushing;
    expect(ready).toHaveBeenCalledWith(true);
    expect(store.getState().headRev).toBe(5);
  });

  it('returns control if a design write never finishes', async () => {
    let finish!: (value: TransactionPostResult) => void;
    const postTransaction = vi.fn(
      () =>
        new Promise<TransactionPostResult>((resolve) => {
          finish = resolve;
        }),
    );
    const store = createEditorSession({
      sessionId: 'session-a',
      leaseToken: 8,
      snapshot: snapshot(),
      api: { postTransaction, getSnapshot: async () => snapshot() },
    });
    const writing = store.getState().submit(intent());
    await vi.waitFor(() => expect(postTransaction).toHaveBeenCalledOnce());
    await expect(store.getState().flush(20)).resolves.toBe(false);
    finish({ ok: true, rev: 5 });
    await writing;
  });

  it('shows a new review warning after an earlier flush timed out', async () => {
    let finish!: (result: TransactionPostResult) => void;
    const postTransaction = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      )
      .mockResolvedValueOnce({ ok: false, kind: 'conflict', headRev: 5 });
    const store = createEditorSession({
      sessionId: 'session-a',
      leaseToken: 8,
      snapshot: snapshot(),
      maxTransportRetries: 1,
      retryDelayMs: 0,
      api: { postTransaction, getSnapshot: async () => snapshot(5) },
    });
    const writing = store.getState().submit(intent());
    await vi.waitFor(() => expect(postTransaction).toHaveBeenCalledOnce());
    await expect(store.getState().flush(20)).resolves.toBe(false);
    finish({ ok: false, kind: 'retryable', message: 'timeout' });
    await writing;
    await expect(store.getState().flush()).resolves.toBe(false);
    expect(store.getState().error).toContain('press Play again');
    await expect(store.getState().flush()).resolves.toBe(true);
  });

  it('aborts a stalled transaction and retries through the existing revision-safe path', async () => {
    let signal: AbortSignal | undefined;
    const postTransaction = vi
      .fn()
      .mockImplementationOnce((_body, abort) => {
        signal = abort;
        return new Promise(() => undefined);
      })
      .mockResolvedValueOnce({ ok: true, rev: 5 });
    const store = createEditorSession({
      sessionId: 'session-a',
      leaseToken: 8,
      snapshot: snapshot(),
      operationTimeoutMs: 20,
      retryDelayMs: 0,
      maxTransportRetries: 1,
      api: { postTransaction, getSnapshot: async () => snapshot() },
    });
    await store.getState().submit(intent());
    expect(signal?.aborted).toBe(true);
    expect(postTransaction).toHaveBeenCalledTimes(2);
    await expect(store.getState().flush()).resolves.toBe(true);
  });

  it('includes a failed edit when a later edit is saved', async () => {
    const postTransaction = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, kind: 'retryable', message: 'offline' })
      .mockResolvedValueOnce({ ok: true, rev: 5 })
      .mockResolvedValueOnce({ ok: true, rev: 6 });
    const store = createEditorSession({
      sessionId: 'session-a',
      leaseToken: 8,
      snapshot: snapshot(),
      maxTransportRetries: 0,
      api: { postTransaction, getSnapshot: async () => snapshot() },
    });
    const first = intent();
    await store.getState().submit(first);
    const second = createIntent(
      first.doc,
      [{ op: 'set', control: 'enemy.health', targets: [entityId], value: 7 }],
      'Health',
    );
    await store.getState().submit(second);
    expect(postTransaction.mock.calls[1]![0].commands).toEqual([expect.objectContaining({ control: 'enemy.speed' })]);
    expect(postTransaction.mock.calls[2]![0].commands).toEqual([expect.objectContaining({ control: 'enemy.health' })]);
    await expect(store.getState().flush()).resolves.toBe(true);
  });

  it('saves an offline entity creation before an edit that depends on it', async () => {
    const { createEntityIntent } = await import('./transactions');
    const extraId = 'e_01BX5ZZKBKACTAV9WEVGEMMVS0';
    const base = doc();
    const first = createEntityIntent(base, { ...base.entities[entityId]!, id: extraId, origin: 'creator' }, 'Add');
    const second = createIntent(
      first.doc,
      [{ op: 'set', control: 'enemy.speed', targets: [extraId], value: 7 }],
      'Speed',
    );
    const postTransaction = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, kind: 'retryable', message: 'offline' })
      .mockResolvedValueOnce({ ok: true, rev: 5 })
      .mockResolvedValueOnce({ ok: true, rev: 6 });
    const store = createEditorSession({
      sessionId: 'session-a',
      leaseToken: 8,
      snapshot: snapshot(),
      maxTransportRetries: 0,
      api: { postTransaction, getSnapshot: async () => snapshot() },
    });
    await store.getState().submit(first);
    await store.getState().submit(second);
    expect(postTransaction.mock.calls.map(([body]) => body.baseRev)).toEqual([4, 4, 5]);
    expect(postTransaction.mock.calls[1]![0].commands).toEqual([expect.objectContaining({ command: 'entity.create' })]);
    expect(postTransaction.mock.calls[2]![0].commands).toEqual([expect.objectContaining({ control: 'enemy.speed' })]);
    await expect(store.getState().flush()).resolves.toBe(true);
  });

  it('retries a retained edit when the creator presses play again', async () => {
    const postTransaction = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, kind: 'retryable', message: 'offline' })
      .mockResolvedValueOnce({ ok: true, rev: 5 });
    const store = createEditorSession({
      sessionId: 'session-a',
      leaseToken: 8,
      snapshot: snapshot(),
      maxTransportRetries: 0,
      api: { postTransaction, getSnapshot: async () => snapshot() },
    });
    await store.getState().submit(intent());
    await expect(store.getState().flush()).resolves.toBe(true);
    expect(postTransaction).toHaveBeenCalledTimes(2);
    expect(postTransaction.mock.calls[1]![0].commands).toEqual(postTransaction.mock.calls[0]![0].commands);
  });

  it('does not replay a retained edit if its later retry conflicts', async () => {
    const postTransaction = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, kind: 'retryable', message: 'timeout' })
      .mockResolvedValueOnce({ ok: false, kind: 'conflict', headRev: 5 });
    const getSnapshot = vi.fn(async () => snapshot(5));
    const store = createEditorSession({
      sessionId: 'session-a',
      leaseToken: 8,
      snapshot: snapshot(),
      maxTransportRetries: 0,
      api: { postTransaction, getSnapshot },
    });
    await store.getState().submit(intent());
    await expect(store.getState().flush()).resolves.toBe(false);
    expect(postTransaction).toHaveBeenCalledTimes(2);
    expect(getSnapshot).toHaveBeenCalledOnce();
    expect(store.getState().error).toContain('could not be confirmed');
  });

  it('retries at the original base when a transaction stream reports the uncertain write', async () => {
    let finish!: (result: TransactionPostResult) => void;
    const postTransaction = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      )
      .mockResolvedValueOnce({ ok: false, kind: 'conflict', headRev: 5 });
    const store = createEditorSession({
      sessionId: 'session-a',
      leaseToken: 8,
      snapshot: snapshot(),
      maxTransportRetries: 0,
      api: { postTransaction, getSnapshot: async () => snapshot(5, 4) },
    });
    const change = intent();
    const writing = store.getState().submit(change);
    await vi.waitFor(() => expect(postTransaction).toHaveBeenCalledOnce());
    store.getState().receive({ rev: 5, baseRev: 4, patches: change.patches, inverse: change.inverse } as Transaction);
    finish({ ok: false, kind: 'retryable', message: 'timeout' });
    await writing;
    await expect(store.getState().flush()).resolves.toBe(false);
    expect(postTransaction.mock.calls[1]![0].baseRev).toBe(4);
  });

  it('keeps a later queued edit visible and unsaved when an earlier edit needs review', async () => {
    let finish!: (result: TransactionPostResult) => void;
    const postTransaction = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      )
      .mockResolvedValueOnce({ ok: false, kind: 'conflict', headRev: 5 })
      .mockResolvedValueOnce({ ok: true, rev: 6 });
    const store = createEditorSession({
      sessionId: 'session-a',
      leaseToken: 8,
      snapshot: snapshot(),
      maxTransportRetries: 0,
      api: { postTransaction, getSnapshot: async () => snapshot(5, 4) },
    });
    const first = intent();
    const writing = store.getState().submit(first);
    await vi.waitFor(() => expect(postTransaction).toHaveBeenCalledOnce());
    const second = createIntent(
      first.doc,
      [{ op: 'set', control: 'enemy.health', targets: [entityId], value: 7 }],
      'Health',
    );
    const queued = store.getState().submit(second);
    finish({ ok: false, kind: 'retryable', message: 'timeout' });
    await Promise.all([writing, queued]);
    expect(store.getState().doc.entities[entityId]?.props['enemy.health']).toBe(7);
    expect(store.getState().error).toContain('unsaved');
    await expect(store.getState().flush()).resolves.toBe(false);
    await expect(store.getState().flush()).resolves.toBe(true);
    expect(postTransaction.mock.calls[2]![0].commands).toEqual([expect.objectContaining({ control: 'enemy.health' })]);
    expect(store.getState().doc.entities[entityId]?.props['enemy.health']).toBe(7);
  });

  it('rebuilds queued previews after the authoritative lease-loss refresh', async () => {
    let finish!: (result: TransactionPostResult) => void;
    const postTransaction = vi.fn(
      () =>
        new Promise<TransactionPostResult>((resolve) => {
          finish = resolve;
        }),
    );
    const store = createEditorSession({
      sessionId: 'session-a',
      leaseToken: 8,
      snapshot: snapshot(),
      api: { postTransaction, getSnapshot: async () => snapshot(5, 4) },
    });
    const first = intent();
    const writing = store.getState().submit(first);
    await vi.waitFor(() => expect(postTransaction).toHaveBeenCalledOnce());
    const second = createIntent(
      first.doc,
      [{ op: 'set', control: 'enemy.health', targets: [entityId], value: 7 }],
      'Health',
    );
    const queued = store.getState().submit(second);
    const losing = store.getState().loseLease();
    finish({ ok: true, rev: 5 });
    await Promise.all([writing, queued, losing]);
    expect(store.getState().doc.entities[entityId]?.props['enemy.health']).toBe(7);
    await expect(store.getState().flush()).resolves.toBe(false);
    await expect(store.getState().flush()).resolves.toBe(true);
    expect(store.getState().doc.entities[entityId]?.props['enemy.health']).toBeUndefined();
  });

  it.each(['resolves', 'rejects'] as const)(
    'keeps the pending edit for review when the conflict refresh %s after lease loss',
    async (outcome) => {
      const authoritative = snapshot(5, 2);
      let finishRefresh!: () => void;
      const refresh = new Promise<DesignSnapshot>((resolve, reject) => {
        finishRefresh = () => {
          if (outcome === 'resolves') resolve(authoritative);
          else reject(new Error('refresh offline'));
        };
      });
      const { store, getSnapshot, postTransaction } = setup(
        [{ ok: false, kind: 'conflict', headRev: authoritative.rev }],
        authoritative,
      );
      getSnapshot.mockReturnValueOnce(refresh);

      const writing = store.getState().submit(intent());
      await vi.waitFor(() => expect(getSnapshot).toHaveBeenCalledOnce());
      const losing = store.getState().loseLease();
      finishRefresh();
      await Promise.all([writing, losing]);

      expect(postTransaction).toHaveBeenCalledOnce();
      expect(store.getState().readOnly).toBe(true);
      expect(store.getState().doc.entities[entityId]?.props['enemy.speed']).toBe(4);
      await expect(store.getState().flush()).resolves.toBe(false);
      await expect(store.getState().flush()).resolves.toBe(true);
      expect(store.getState().doc).toEqual(authoritative.doc);
    },
  );

  it('marks the editor read-only immediately while refreshing after a rejected edit', async () => {
    let finish!: (value: DesignSnapshot) => void;
    const getSnapshot = vi.fn(
      () =>
        new Promise<DesignSnapshot>((resolve) => {
          finish = resolve;
        }),
    );
    const postTransaction = vi.fn().mockResolvedValue({ ok: false, kind: 'lease-lost' });
    const store = createEditorSession({
      sessionId: 'session-a',
      leaseToken: 8,
      snapshot: snapshot(),
      api: { postTransaction, getSnapshot },
    });
    const writing = store.getState().submit(intent());
    await vi.waitFor(() => expect(getSnapshot).toHaveBeenCalledOnce());
    expect(store.getState().readOnly).toBe(true);
    const following = store.getState().submit(intent(store.getState().doc, 5));
    finish(snapshot(5));
    await Promise.all([writing, following]);
    expect(postTransaction).toHaveBeenCalledOnce();
    await expect(store.getState().flush()).resolves.toBe(false);
  });

  it('does not resume after an unconfirmed edit or a rejected lease-lost edit', async () => {
    const postTransaction = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, kind: 'retryable', message: 'timeout' })
      .mockResolvedValueOnce({ ok: false, kind: 'conflict', headRev: 5 });
    const store = createEditorSession({
      sessionId: 'session-a',
      leaseToken: 8,
      snapshot: snapshot(),
      sleep: async () => {},
      api: { postTransaction, getSnapshot: async () => snapshot(5) },
    });
    await store.getState().submit(intent());
    await expect(store.getState().flush()).resolves.toBe(false);
    const lost = setup([{ ok: false, kind: 'lease-lost', holder: 'other-session' }]);
    await lost.store.getState().submit(intent());
    await expect(lost.store.getState().flush()).resolves.toBe(false);
  });

  it('does not resume if a retained edit loses its lease', async () => {
    const store = createEditorSession({
      sessionId: 'session-a',
      leaseToken: 8,
      snapshot: snapshot(),
      maxTransportRetries: 0,
      api: {
        postTransaction: async () => ({ ok: false, kind: 'retryable', message: 'offline' }),
        getSnapshot: async () => snapshot(),
      },
    });
    await store.getState().submit(intent());
    await store.getState().loseLease();
    await expect(store.getState().flush()).resolves.toBe(false);
  });

  it('refreshes instead of endlessly retrying an edit that the server rejected', async () => {
    const postTransaction = vi.fn().mockResolvedValue({ ok: false, kind: 'invalid', reason: 'invalid_patches' });
    const store = createEditorSession({
      sessionId: 'session-a',
      leaseToken: 8,
      snapshot: snapshot(),
      api: { postTransaction, getSnapshot: async () => snapshot() },
    });
    await store.getState().submit(intent());
    await expect(store.getState().flush()).resolves.toBe(false);
    expect(postTransaction).toHaveBeenCalledOnce();
    expect(store.getState().doc.entities[entityId]?.props['enemy.speed']).toBe(4);
    expect(store.getState().error).toContain('rejected');
    await expect(store.getState().flush()).resolves.toBe(true);
    expect(store.getState().doc).toEqual(snapshot().doc);
  });

  it('keeps a newer streamed revision while reviewing an unconfirmed edit', async () => {
    const postTransaction = vi.fn().mockResolvedValue({ ok: false, kind: 'invalid', reason: 'invalid_patches' });
    const store = createEditorSession({
      sessionId: 'session-a',
      leaseToken: 8,
      snapshot: snapshot(),
      api: { postTransaction, getSnapshot: async () => snapshot() },
    });
    await store.getState().submit(intent());
    await expect(store.getState().flush()).resolves.toBe(false);
    const remote = createIntent(
      snapshot().doc,
      [{ op: 'set', control: 'enemy.health', targets: [entityId], value: 7 }],
      'Health',
    );
    store.getState().receive({ rev: 5, baseRev: 4, patches: remote.patches, inverse: remote.inverse } as Transaction);
    await expect(store.getState().flush()).resolves.toBe(false);
    await expect(store.getState().flush()).resolves.toBe(true);
    expect(store.getState().headRev).toBe(5);
    expect(store.getState().doc.entities[entityId]?.props).toMatchObject({ 'enemy.speed': 1, 'enemy.health': 7 });
  });

  it('does not restore an older snapshot returned after a newer streamed revision', async () => {
    let finish!: (value: DesignSnapshot) => void;
    const newest = snapshot(5);
    newest.doc.entities[entityId]!.props['enemy.health'] = 7;
    const getSnapshot = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      )
      .mockResolvedValue(newest);
    const postTransaction = vi.fn().mockResolvedValue({ ok: false, kind: 'invalid', reason: 'invalid_patches' });
    const store = createEditorSession({
      sessionId: 'session-a',
      leaseToken: 8,
      snapshot: snapshot(),
      api: { postTransaction, getSnapshot },
    });
    const writing = store.getState().submit(intent());
    await vi.waitFor(() => expect(getSnapshot).toHaveBeenCalledOnce());
    const remote = createIntent(
      snapshot().doc,
      [{ op: 'set', control: 'enemy.health', targets: [entityId], value: 7 }],
      'Health',
    );
    store.getState().receive({ rev: 5, baseRev: 4, patches: remote.patches, inverse: remote.inverse } as Transaction);
    finish(snapshot());
    await writing;
    expect(store.getState().headRev).toBe(5);
    await expect(store.getState().flush()).resolves.toBe(false);
    await expect(store.getState().flush()).resolves.toBe(true);
    expect(store.getState().doc.entities[entityId]?.props['enemy.health']).toBe(7);
  });

  it('warns when an unconfirmed change cannot be previewed on the current design', async () => {
    const latest = snapshot();
    latest.doc.entities = {};
    const postTransaction = vi.fn().mockResolvedValue({ ok: false, kind: 'invalid', reason: 'invalid_patches' });
    const store = createEditorSession({
      sessionId: 'session-a',
      leaseToken: 8,
      snapshot: snapshot(),
      api: { postTransaction, getSnapshot: async () => latest },
    });
    await store.getState().submit(intent());
    await expect(store.getState().flush()).resolves.toBe(false);
    expect(store.getState().error).toContain('cannot be previewed');
  });

  it('lets play resume after reviewing an edit whose target was deleted', async () => {
    const latest = { ...snapshot(5), doc: { ...doc(), entities: {} } };
    const { store, postTransaction } = setup([{ ok: false, kind: 'conflict', headRev: 5 }], latest);

    await store.getState().submit(intent());

    expect(postTransaction).toHaveBeenCalledOnce();
    await expect(store.getState().flush()).resolves.toBe(false);
    expect(store.getState().error).toContain('Change speed cannot be previewed');
    await expect(store.getState().flush()).resolves.toBe(true);
    expect(store.getState().doc).toEqual(latest.doc);
  });

  it('does not resume after an unconfirmed timed-out reset', async () => {
    const resetInstances = vi.fn().mockRejectedValue(new DOMException('aborted', 'AbortError'));
    const store = createEditorSession({
      sessionId: 'session-a',
      leaseToken: 8,
      snapshot: snapshot(),
      api: { postTransaction: vi.fn(), getSnapshot: async () => snapshot(), resetInstances },
    });
    await store.getState().resetInstances({ groups: [], resets: [] });
    await expect(store.getState().flush()).resolves.toBe(false);
    expect(store.getState().error).toContain('could not be confirmed');
  });

  it('retries a failed design refresh after the server rejects a reset', async () => {
    const authoritative = snapshot(5, 3);
    const getSnapshot = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(authoritative);
    const resetInstances = vi.fn().mockRejectedValue(new ApiError(409, { error: 'conflict' }));
    const applyDesign = vi.fn();
    const store = createEditorSession({
      sessionId: 'session-a',
      leaseToken: 8,
      snapshot: snapshot(),
      api: { postTransaction: vi.fn(), getSnapshot, resetInstances },
      applyDesign,
    });

    await store.getState().resetInstances({ groups: [], resets: [] });
    expect(store.getState().saved).toBe('not-saved');
    await expect(store.getState().flush()).resolves.toBe(false);
    expect(getSnapshot).toHaveBeenCalledTimes(2);
    await expect(store.getState().flush()).resolves.toBe(true);
    expect(store.getState()).toMatchObject({ saved: 'saved', headRev: 5, doc: authoritative.doc });
    expect(applyDesign).toHaveBeenLastCalledWith(authoritative.doc, [], 5);
    expect(resetInstances).toHaveBeenCalledOnce();
  });

  it('recovers Play after an asset is rejected while the design refresh is unavailable', async () => {
    const authoritative = snapshot(5, 3);
    const { store, getSnapshot, postTransaction, applyDesign } = setup(
      [{ ok: false, kind: 'asset-unavailable', message: 'Asset could not be added.' }],
      authoritative,
    );
    getSnapshot.mockRejectedValueOnce(new Error('offline'));

    await store.getState().submit(assetChoice(store.getState().doc));
    await store.getState().submit(intent(store.getState().doc));
    expect(postTransaction).toHaveBeenCalledOnce();
    expect(store.getState()).toMatchObject({ saved: 'not-saved', readOnly: true });
    await expect(store.getState().flush()).resolves.toBe(false);
    expect(getSnapshot).toHaveBeenCalledTimes(2);
    await expect(store.getState().flush()).resolves.toBe(true);
    expect(store.getState()).toMatchObject({ saved: 'read-only', readOnly: true, headRev: 5, doc: authoritative.doc });
    expect(applyDesign).toHaveBeenLastCalledWith(authoritative.doc, [], 5);
  });

  it('refreshes a fenced asset conflict before resuming Play', async () => {
    const authoritative = snapshot(5, 3);
    const { store, getSnapshot, postTransaction, applyDesign } = setup(
      [{ ok: false, kind: 'conflict', headRev: authoritative.rev }],
      authoritative,
    );
    getSnapshot.mockRejectedValueOnce(new Error('offline'));

    await store.getState().submit(assetChoice(store.getState().doc));
    expect(store.getState()).toMatchObject({ saved: 'not-saved', readOnly: true });
    await expect(store.getState().flush()).resolves.toBe(false);
    await expect(store.getState().flush()).resolves.toBe(true);

    expect(getSnapshot).toHaveBeenCalledTimes(2);
    expect(postTransaction).toHaveBeenCalledOnce();
    expect(store.getState()).toMatchObject({ saved: 'read-only', readOnly: true, doc: authoritative.doc });
    expect(applyDesign).toHaveBeenLastCalledWith(authoritative.doc, [], authoritative.rev);
  });

  it('allows play after a lost lease only when the authoritative design was refreshed', async () => {
    const { store } = setup([]);
    await store.getState().loseLease();
    await expect(store.getState().flush()).resolves.toBe(true);
    const failed = createEditorSession({
      sessionId: 'session-a',
      leaseToken: 8,
      snapshot: snapshot(),
      api: {
        postTransaction: vi.fn(),
        getSnapshot: async () => {
          throw new Error('offline');
        },
      },
    });
    await failed.getState().loseLease();
    await expect(failed.getState().flush()).resolves.toBe(false);
  });

  it('retries the design refresh on Play after a transient lease-loss failure', async () => {
    const authoritative = snapshot(5);
    const getSnapshot = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(authoritative);
    const applyDesign = vi.fn();
    const store = createEditorSession({
      sessionId: 'session-a',
      leaseToken: 8,
      snapshot: snapshot(),
      api: { postTransaction: vi.fn(), getSnapshot },
      applyDesign,
    });

    await store.getState().loseLease('another device');
    expect(applyDesign).not.toHaveBeenCalled();
    await expect(store.getState().flush()).resolves.toBe(true);
    expect(getSnapshot).toHaveBeenCalledTimes(2);
    expect(store.getState()).toMatchObject({ headRev: 5, readOnly: true, error: 'Editing moved to another device' });
    expect(applyDesign).toHaveBeenCalledWith(authoritative.doc, [], authoritative.rev);
  });

  it('waits for the authoritative refresh when a lease is lost during play handoff', async () => {
    let finish!: (value: DesignSnapshot) => void;
    const getSnapshot = vi.fn(
      () =>
        new Promise<DesignSnapshot>((resolve) => {
          finish = resolve;
        }),
    );
    const store = createEditorSession({
      sessionId: 'session-a',
      leaseToken: 8,
      snapshot: snapshot(),
      api: { postTransaction: vi.fn(), getSnapshot },
    });
    const losing = store.getState().loseLease();
    const flush = store.getState().flush();
    let completed = false;
    void flush.then(() => {
      completed = true;
    });
    await vi.waitFor(() => expect(getSnapshot).toHaveBeenCalledOnce());
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(completed).toBe(false);
    finish(snapshot(5));
    await losing;
    await expect(flush).resolves.toBe(true);
  });

  it('waits for all queued design writes before a mode change', async () => {
    let finish!: (value: TransactionPostResult) => void;
    const postTransaction = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      )
      .mockResolvedValueOnce({ ok: true, rev: 6 });
    const store = createEditorSession({
      sessionId: 'session-a',
      leaseToken: 8,
      snapshot: snapshot(),
      api: { postTransaction, getSnapshot: async () => snapshot() },
    });
    void store.getState().submit(intent());
    await vi.waitFor(() => expect(postTransaction).toHaveBeenCalledOnce());
    void store.getState().submit(intent(store.getState().doc, 5));
    let completed = false;
    const flushed = store
      .getState()
      .flush()
      .then((ok) => {
        completed = true;
        return ok;
      });
    await Promise.resolve();
    expect(completed).toBe(false);
    finish({ ok: true, rev: 5 });
    await expect(flushed).resolves.toBe(true);
    expect(postTransaction).toHaveBeenCalledTimes(2);
    expect(store.getState().saved).toBe('saved');
  });

  it('keeps an ephemeral preview marked unsaved after local edits', async () => {
    const store = createEditorSession({
      sessionId: 'preview',
      leaseToken: 0,
      snapshot: snapshot(),
      ephemeral: true,
      api: { postTransaction: async () => ({ ok: true, rev: 5 }), getSnapshot: async () => snapshot() },
    });
    await store.getState().submit(intent());
    expect(store.getState()).toMatchObject({ saved: 'not-saved', headRev: 5, canUndo: true });
    expect(store.getState().doc.entities[entityId]?.props['enemy.speed']).toBe(4);
  });
  it('reloads and replays once after a 409 before reporting saved', async () => {
    const { store, postTransaction, getSnapshot } = setup(
      [
        { ok: false, kind: 'conflict', headRev: 7 },
        { ok: true, rev: 8 },
      ],
      snapshot(7, 3),
    );

    await store.getState().submit(intent());

    expect(getSnapshot).toHaveBeenCalledOnce();
    expect(postTransaction.mock.calls.map(([body]) => body.baseRev)).toEqual([4, 7]);
    expect(store.getState()).toMatchObject({ headRev: 8, saved: 'saved', readOnly: false, canUndo: true });
    expect(store.getState().doc.entities[entityId]?.props['enemy.speed']).toBe(4);
  });

  it('reloads authoritative state and clears local history after a 423', async () => {
    const { store, postTransaction, getSnapshot } = setup(
      [{ ok: false, kind: 'lease-lost', holder: 'other-session' }],
      snapshot(6, 9),
    );

    await store.getState().submit(intent());
    await store.getState().submit(intent(store.getState().doc, 5));

    expect(getSnapshot).toHaveBeenCalledOnce();
    expect(postTransaction).toHaveBeenCalledOnce();
    expect(store.getState()).toMatchObject({ headRev: 6, saved: 'read-only', readOnly: true, canUndo: false });
    expect(store.getState().doc.entities[entityId]?.props['enemy.speed']).toBe(4);
    await expect(store.getState().flush()).resolves.toBe(false);
    await expect(store.getState().flush()).resolves.toBe(true);
    expect(store.getState().doc.entities[entityId]?.props['enemy.speed']).toBe(9);
  });

  it('keeps the authoritative design after lease loss with queued legacy edits', async () => {
    const authoritative = snapshot(6, 9);
    const { store, postTransaction, applyDesign } = setupSession([], authoritative);
    let finishSave!: (result: TransactionPostResult) => void;
    postTransaction.mockReturnValueOnce(
      new Promise((resolve) => {
        finishSave = resolve;
      }),
    );

    const saving = store.getState().submit(intent());
    await vi.waitFor(() => expect(postTransaction).toHaveBeenCalledOnce());
    const queued = store.getState().submit(intent(store.getState().doc, 5));
    await store.getState().loseLease();
    finishSave({ ok: true, rev: 5 });
    await Promise.all([saving, queued]);

    expect(postTransaction).toHaveBeenCalledOnce();
    expect(store.getState()).toMatchObject({ saved: 'read-only', readOnly: true, doc: authoritative.doc });
    expect(applyDesign).toHaveBeenLastCalledWith(authoritative.doc, [], authoritative.rev);
  });

  it('keeps a network failure retryable and resends the unchanged intent', async () => {
    vi.useFakeTimers();
    const { store, postTransaction } = setup([
      { ok: false, kind: 'retryable', message: 'offline' },
      { ok: true, rev: 5 },
    ]);

    const saved = store.getState().submit(intent());
    await vi.advanceTimersByTimeAsync(1);
    await saved;

    expect(postTransaction).toHaveBeenCalledTimes(2);
    expect(postTransaction.mock.calls[1]?.[0]).toEqual(postTransaction.mock.calls[0]?.[0]);
    expect(store.getState().saved).toBe('saved');
  });

  it('reports a failed conflict refresh instead of staying on Saving', async () => {
    const { store, getSnapshot } = setup([{ ok: false, kind: 'conflict', headRev: 7 }]);
    getSnapshot.mockRejectedValueOnce(new Error('refresh offline'));

    await expect(store.getState().submit(intent())).resolves.toBeUndefined();

    expect(store.getState()).toMatchObject({ saved: 'not-saved', error: 'refresh offline' });
  });

  it('appends an inverse transaction for undo and preserves redo', async () => {
    const { store, postTransaction } = setup([
      { ok: true, rev: 5 },
      { ok: true, rev: 6 },
    ]);
    const change = intent();

    await store.getState().submit(change);
    await store.getState().undo();

    expect(postTransaction.mock.calls[1]?.[0].patches).toEqual(change.inverse);
    expect(canonical(store.getState().doc)).toBe(canonical(doc()));
    expect(store.getState()).toMatchObject({ headRev: 6, canUndo: false, canRedo: true });
  });

  it('coalesces a stroke into one post and one undo entry', async () => {
    const { store, postTransaction } = setup([{ ok: true, rev: 5 }]);
    let current = doc();
    const steps = Array.from({ length: 40 }, (_, index) => {
      const step = intent(current, index + 2);
      current = step.doc;
      return step;
    });

    await store.getState().commitStroke(steps, 'Move skeleton');

    expect(postTransaction).toHaveBeenCalledOnce();
    expect(postTransaction.mock.calls[0]?.[0].patches).toHaveLength(1);
    expect(store.getState().canUndo).toBe(true);
  });

  it('applies a remote revision once and ignores reconciled duplicates', () => {
    const { store, applyDesign } = setup([]);
    const remoteIntent = intent(doc(), 3);
    const transaction = {
      rev: 5,
      baseRev: 4,
      patches: remoteIntent.patches,
      inverse: remoteIntent.inverse,
    } as Transaction;

    store.getState().receive(transaction);
    store.getState().receive(transaction);

    expect(store.getState().headRev).toBe(5);
    expect(store.getState().doc.entities[entityId]?.props['enemy.speed']).toBe(3);
    expect(applyDesign).toHaveBeenCalledOnce();
  });

  it('lets a legacy editor refresh and save after it misses a streamed revision', async () => {
    const { store, postTransaction, getSnapshot } = setupSession(
      [
        { ok: false, kind: 'conflict', headRev: 6 },
        { ok: true, rev: 7 },
      ],
      snapshot(6),
    );
    const remote = intent(doc(), 3);
    store.getState().receive({ rev: 6, baseRev: 5, patches: remote.patches, inverse: remote.inverse } as Transaction);

    await store.getState().submit(intent());

    expect(getSnapshot).toHaveBeenCalledOnce();
    expect(postTransaction.mock.calls.map(([body]) => body.baseRev)).toEqual([4, 6]);
    expect(store.getState()).toMatchObject({ headRev: 7, saved: 'saved' });
  });
});

it('records a server structural reset for undo and redo with its inverse commands', async () => {
  const extraId = 'e_01BX5ZZKBKACTAV9WEVGEMMVS0';
  const before = doc();
  before.entities[extraId] = { ...before.entities[entityId]!, id: extraId, origin: 'creator' };
  const after = doc();
  const reset = { op: 'invoke' as const, command: 'entity.reset', args: { entityId: extraId } };
  const restore = {
    op: 'invoke' as const,
    command: 'entity.create',
    args: { entityId: extraId, prefab: 'skeleton', parent: 'crypt', props: before.entities[extraId]!.props },
  };
  const transaction: Transaction = {
    id: 'tx_01ARZ3NDEKTSV4RRFFQ69G5FAV',
    gameId: 'g_01ARZ3NDEKTSV4RRFFQ69G5FAV',
    branchId: 'b_01ARZ3NDEKTSV4RRFFQ69G5FAV',
    rev: 5,
    baseRev: 4,
    leaseToken: 8,
    actor: 'u_01ARZ3NDEKTSV4RRFFQ69G5FAV',
    kind: 'manual',
    label: 'Reverted instances',
    baseBuildId: buildId,
    commands: [reset],
    patches: [{ op: 'remove', path: ['entities', extraId] }],
    inverse: [{ op: 'add', path: ['entities', extraId], value: before.entities[extraId] }],
    createdAt: '2026-11-01T12:00:00.000Z',
  };
  let rev = 5;
  const post = vi.fn(async (body: TransactionBody) => {
    void body;
    return { ok: true as const, rev: ++rev };
  });
  const store = createEditorSession({
    sessionId: 'session-a',
    leaseToken: 8,
    snapshot: { rev: 4, buildId, doc: before },
    api: {
      postTransaction: post,
      getSnapshot: async () => snapshot(),
      resetInstances: async () => ({ transaction, doc: after, inverseCommands: [restore] }),
    },
  });
  await store
    .getState()
    .resetInstances({ groups: [{ controlId: 'enemy.count', prefab: 'skeleton', entityIds: [extraId] }], resets: [] });
  expect(store.getState().doc.entities[extraId]).toBeUndefined();
  await store.getState().undo();
  expect(post.mock.calls[0]![0].commands).toEqual([restore]);
  expect(store.getState().doc.entities[extraId]).toEqual(before.entities[extraId]);
  await store.getState().redo();
  expect(post.mock.calls[1]![0].commands).toEqual([reset]);
  expect(store.getState().doc.entities[extraId]).toBeUndefined();
});

it('undoes a reset with a set command so the override folds again', async () => {
  const initial = snapshot(4, 4);
  const { store, postTransaction } = setup(
    [
      { ok: true, rev: 5, inverseCommands: [{ op: 'set', control: 'enemy.speed', targets: [entityId], value: 4 }] },
      { ok: true, rev: 6 },
    ],
    initial,
  );
  store.setState({ doc: initial.doc });
  const reset = createIntent(initial.doc, [{ op: 'reset', control: 'enemy.speed', targets: [entityId] }], 'Revert', {
    baseValues: { [`enemy.speed@${entityId}`]: 1 },
  });
  await store.getState().submit(reset);
  await store.getState().undo();
  expect(postTransaction.mock.calls[1]![0].commands).toEqual([
    { op: 'set', control: 'enemy.speed', targets: [entityId], value: 4 },
  ]);
  expect(store.getState().doc.entities[entityId]!.props['enemy.speed']).toBe(4);
});

it('reverts preview membership and scalar values locally, with undo and redo', async () => {
  const extraId = 'e_01BX5ZZKBKACTAV9WEVGEMMVS0';
  const base = doc(1);
  const post = vi.fn(async (body: TransactionBody) => ({ ok: true as const, rev: body.baseRev + 1 }));
  const applyDesign = vi.fn();
  const store = createEditorSession({
    sessionId: 'preview',
    leaseToken: 0,
    snapshot: { rev: 4, buildId, doc: base },
    ephemeral: true,
    api: { postTransaction: post, getSnapshot: async () => snapshot() },
    applyDesign,
  });
  const { createEntityIntent } = await import('./transactions');
  const extra = { ...base.entities[entityId]!, id: extraId, origin: 'creator' as const };
  await store.getState().submit(createEntityIntent(store.getState().doc, extra, 'Add skeleton'));
  await store.getState().submit(intent(store.getState().doc, 4));
  await store.getState().resetInstances({
    groups: [{ controlId: 'enemy.count', prefab: 'skeleton', entityIds: [extraId] }],
    resets: [{ op: 'reset', control: 'enemy.speed', targets: [entityId] }],
  });
  expect(store.getState().doc).toEqual(base);
  expect(store.getState().saved).toBe('not-saved');
  expect(applyDesign).toHaveBeenLastCalledWith(base, [], 7);
  await store.getState().undo();
  expect(store.getState().doc.entities[extraId]).toEqual(extra);
  expect(store.getState().doc.entities[entityId]!.props['enemy.speed']).toBe(4);
  await store.getState().redo();
  expect(store.getState().doc).toEqual(base);
});

it('restores a removed preview entity without losing edits made before deletion', async () => {
  const base = doc(1);
  const store = createEditorSession({
    sessionId: 'preview',
    leaseToken: 0,
    snapshot: { rev: 4, buildId, doc: base },
    ephemeral: true,
    api: {
      postTransaction: async (body) => ({ ok: true, rev: body.baseRev + 1 }),
      getSnapshot: async () => snapshot(),
    },
  });
  const { deleteEntityIntent } = await import('./transactions');
  await store.getState().submit(intent(store.getState().doc, 4));
  await store.getState().submit(deleteEntityIntent(store.getState().doc, entityId, 'Remove skeleton'));
  await store
    .getState()
    .resetInstances({ groups: [{ controlId: 'enemy.count', prefab: 'skeleton', entityIds: [entityId] }], resets: [] });
  expect(store.getState().doc.entities[entityId]!.props['enemy.speed']).toBe(4);
});

it('recovers from a failed server reset and permits retry after refreshing the snapshot', async () => {
  const authoritative = snapshot(8, 3);
  const resetInstances = vi
    .fn()
    .mockRejectedValueOnce(new Error('Membership changed'))
    .mockResolvedValueOnce({
      transaction: { rev: 9, label: 'Reset', commands: [], patches: [], inverse: [] },
      doc: authoritative.doc,
      inverseCommands: [],
    });
  const store = createEditorSession({
    sessionId: 'session',
    leaseToken: 8,
    snapshot: snapshot(),
    api: { postTransaction: vi.fn(), getSnapshot: async () => authoritative, resetInstances },
  });
  const request = { groups: [{ controlId: 'enemy.count', prefab: 'skeleton', entityIds: [entityId] }], resets: [] };
  await store.getState().resetInstances(request);
  expect(store.getState()).toMatchObject({ saved: 'saved', headRev: 8, error: 'Membership changed', canUndo: false });
  await store.getState().resetInstances(request);
  expect(resetInstances).toHaveBeenCalledTimes(2);
  expect(store.getState()).toMatchObject({ saved: 'saved', headRev: 9, error: undefined });
});

it('rejects a stale preview membership reset without changing the local design', async () => {
  const base = snapshot();
  const post = vi.fn(async () => ({ ok: true as const, rev: 5 }));
  const store = createEditorSession({
    sessionId: 'preview',
    leaseToken: 0,
    snapshot: base,
    ephemeral: true,
    api: { postTransaction: post, getSnapshot: async () => base },
  });
  await store
    .getState()
    .resetInstances({ groups: [{ controlId: 'enemy.count', prefab: 'skeleton', entityIds: [entityId] }], resets: [] });
  expect(post).not.toHaveBeenCalled();
  expect(store.getState().doc).toEqual(base.doc);
  expect(store.getState().error).toMatch(/membership changed/i);
});

it('undoes an ordinary set with the server inverse and clears the folded override', async () => {
  const bodies: TransactionBody[] = [];
  const store = createEditorSession({
    sessionId: 'session',
    leaseToken: 8,
    snapshot: snapshot(),
    api: {
      postTransaction: async (body) => {
        bodies.push(body);
        return {
          ok: true,
          rev: 4 + bodies.length,
          inverseCommands: [{ op: 'reset', control: 'enemy.speed', targets: [entityId] }],
        };
      },
      getSnapshot: async () => snapshot(),
    },
  });
  await store.getState().submit(intent());
  await store.getState().undo();
  expect(bodies[1]!.commands).toEqual([{ op: 'reset', control: 'enemy.speed', targets: [entityId] }]);
  const txs = bodies.map(
    (body, index) =>
      ({
        id: `tx_01ARZ3NDEKTSV4RRFFQ69G5FA${index}`,
        gameId: 'g_01ARZ3NDEKTSV4RRFFQ69G5FAV',
        branchId: 'b_01ARZ3NDEKTSV4RRFFQ69G5FAV',
        actor: 'u_01ARZ3NDEKTSV4RRFFQ69G5FAV',
        createdAt: '2026-11-01T12:00:00.000Z',
        rev: index + 1,
        ...body,
      }) as Transaction,
  );
  const result = reduce({ gameId: txs[0]!.gameId, branchId: txs[0]!.branchId, buildId, baseDoc: doc(), txs });
  expect(result.entries).toEqual({});
  expect(store.getState().doc).toEqual(doc());
});

it('uses the server inverse when the previous override equals the shipped value', async () => {
  const previous = { op: 'set' as const, control: 'enemy.speed', targets: [entityId], value: 1 };
  const post = vi
    .fn()
    .mockResolvedValueOnce({ ok: true, rev: 5, inverseCommands: [previous] })
    .mockResolvedValueOnce({ ok: true, rev: 6, inverseCommands: [] });
  const store = createEditorSession({
    sessionId: 'session',
    leaseToken: 8,
    snapshot: snapshot(),
    api: { postTransaction: post, getSnapshot: async () => snapshot() },
  });
  await store.getState().submit(intent());
  await store.getState().undo();
  expect(post.mock.calls[1]![0].commands).toEqual([previous]);
});

it('does not expose unsafe set undo when an older server omits the inverse', async () => {
  const post = vi.fn().mockResolvedValue({ ok: true, rev: 5 });
  const store = createEditorSession({
    sessionId: 'session',
    leaseToken: 8,
    snapshot: snapshot(),
    api: { postTransaction: post, getSnapshot: async () => snapshot() },
  });
  await store.getState().submit(intent());
  expect(store.getState().canUndo).toBe(false);
  await store.getState().undo();
  expect(post).toHaveBeenCalledOnce();
});

it('refreshes without replaying when a retry conflicts after an uncertain write', async () => {
  const current = snapshot(5, 4);
  const post = vi
    .fn()
    .mockResolvedValueOnce({ ok: false, kind: 'retryable', message: 'offline' })
    .mockResolvedValueOnce({ ok: false, kind: 'conflict', headRev: 5 });
  const store = createEditorSession({
    sessionId: 'session',
    leaseToken: 8,
    snapshot: snapshot(),
    sleep: async () => {},
    api: { postTransaction: post, getSnapshot: async () => current },
  });
  await store.getState().submit(intent());
  expect(post).toHaveBeenCalledTimes(2);
  expect(store.getState()).toMatchObject({
    headRev: 5,
    saved: 'not-saved',
    canUndo: false,
    error: expect.stringContaining('could not be confirmed'),
  });
  expect(store.getState().doc).toEqual(current.doc);
});

it('can undo a structural reset after undoing a later scalar edit', async () => {
  const extraId = 'e_01BX5ZZKBKACTAV9WEVGEMMVS0';
  const before = doc();
  before.entities[extraId] = { ...before.entities[entityId]!, id: extraId, origin: 'creator' };
  const after = doc();
  const reset = { op: 'invoke' as const, command: 'entity.reset', args: { entityId: extraId, resetToken: 'token' } };
  const restore = {
    op: 'invoke' as const,
    command: 'entity.restore',
    args: { entityId: extraId, resetToken: 'token' },
  };
  const transaction: Transaction = {
    id: 'tx_01ARZ3NDEKTSV4RRFFQ69G5FAV',
    gameId: 'g_01ARZ3NDEKTSV4RRFFQ69G5FAV',
    branchId: 'b_01ARZ3NDEKTSV4RRFFQ69G5FAV',
    rev: 5,
    baseRev: 4,
    leaseToken: 8,
    actor: 'u_01ARZ3NDEKTSV4RRFFQ69G5FAV',
    kind: 'manual',
    label: 'Reverted instances',
    baseBuildId: buildId,
    commands: [reset],
    patches: [{ op: 'remove', path: ['entities', extraId] }],
    inverse: [{ op: 'add', path: ['entities', extraId], value: before.entities[extraId] }],
    createdAt: '2026-11-01T12:00:00.000Z',
  };
  let rev = 5;
  const post = vi.fn(async (body: TransactionBody) => ({
    ok: true as const,
    rev: ++rev,
    ...(body.commands.some((command) => command.op === 'set')
      ? { inverseCommands: [{ op: 'reset' as const, control: 'enemy.speed', targets: [entityId] }] }
      : {}),
  }));
  const store = createEditorSession({
    sessionId: 'session',
    leaseToken: 8,
    snapshot: { rev: 4, buildId, doc: before },
    api: {
      postTransaction: post,
      getSnapshot: async () => snapshot(),
      resetInstances: async () => ({ transaction, doc: after, inverseCommands: [restore] }),
    },
  });
  await store
    .getState()
    .resetInstances({ groups: [{ controlId: 'enemy.count', prefab: 'skeleton', entityIds: [extraId] }], resets: [] });
  await store.getState().submit(intent(store.getState().doc, 4));
  await store.getState().undo();
  expect(post.mock.calls[1]![0].commands).toEqual([{ op: 'reset', control: 'enemy.speed', targets: [entityId] }]);
  await store.getState().undo();
  expect(post.mock.calls[2]![0].commands).toEqual([restore]);
  expect(store.getState().doc).toEqual(before);
});

it('does not undo over a later remote change', async () => {
  const { store, postTransaction } = setup([{ ok: true, rev: 5 }]);
  await store.getState().submit(intent());
  const remote = intent(store.getState().doc, 8);
  store.getState().receive({ rev: 6, baseRev: 5, patches: remote.patches, inverse: remote.inverse } as Transaction);
  await store.getState().undo();
  expect(postTransaction).toHaveBeenCalledOnce();
  expect(store.getState().doc.entities[entityId]!.props['enemy.speed']).toBe(8);
  expect(store.getState()).toMatchObject({ canUndo: false, error: expect.stringContaining('before undoing') });
});

it('can resume play when a streamed deletion invalidates a redo', async () => {
  const { store, postTransaction } = setup([
    { ok: true, rev: 5 },
    { ok: true, rev: 6 },
  ]);
  await store.getState().submit(intent());
  await store.getState().undo();
  expect(store.getState().canRedo).toBe(true);
  const deletion = deleteEntityIntent(store.getState().doc, entityId, 'Removed skeleton');
  store.getState().receive({ rev: 7, baseRev: 6, patches: deletion.patches, inverse: deletion.inverse } as Transaction);

  await store.getState().redo();

  expect(postTransaction).toHaveBeenCalledTimes(2);
  expect(store.getState()).toMatchObject({ doc: deletion.doc, headRev: 7, saved: 'saved', canRedo: false });
  await expect(store.getState().flush()).resolves.toBe(true);
});

it('does not replay an inverse command after an undo conflict', async () => {
  const latest = snapshot(6, 8);
  const post = vi
    .fn()
    .mockResolvedValueOnce({
      ok: true,
      rev: 5,
      inverseCommands: [{ op: 'reset', control: 'enemy.speed', targets: [entityId] }],
    })
    .mockResolvedValueOnce({ ok: false, kind: 'conflict', headRev: 6 });
  const store = createEditorSession({
    sessionId: 'session',
    leaseToken: 8,
    snapshot: snapshot(),
    api: { postTransaction: post, getSnapshot: async () => latest },
  });
  await store.getState().submit(intent());
  await store.getState().undo();
  expect(post).toHaveBeenCalledTimes(2);
  expect(store.getState()).toMatchObject({
    headRev: 6,
    doc: latest.doc,
    saved: 'not-saved',
    canUndo: false,
    error: expect.stringContaining('press Play again'),
  });
});

it('does not undo an edit after the build changes even when the effective document is identical', async () => {
  const { store, postTransaction } = setup([{ ok: true, rev: 5 }]);
  await store.getState().submit(intent());
  store.setState({ buildId: 'build_01BX5ZZKBKACTAV9WEVGEMMVS0' });
  await store.getState().undo();
  expect(postTransaction).toHaveBeenCalledOnce();
  expect(store.getState()).toMatchObject({ canUndo: false, error: expect.stringContaining('before undoing') });
  expect(store.getState().doc.entities[entityId]!.props['enemy.speed']).toBe(4);
});

it('retains creator creation defaults for preview property resets', async () => {
  const extraId = 'e_01BX5ZZKBKACTAV9WEVGEMMVS0';
  const base = doc();
  const store = createEditorSession({
    sessionId: 'preview',
    leaseToken: 0,
    snapshot: { rev: 4, buildId, doc: base },
    ephemeral: true,
    api: { postTransaction: async () => ({ ok: true, rev: 5 }), getSnapshot: async () => snapshot() },
  });
  const { createEntityIntent } = await import('./transactions');
  const extra = { ...base.entities[entityId]!, id: extraId, origin: 'creator' as const, props: { 'enemy.speed': 2 } };
  await store.getState().submit(createEntityIntent(store.getState().doc, extra, 'Add skeleton'));
  await store
    .getState()
    .submit(
      createIntent(
        store.getState().doc,
        [{ op: 'set', control: 'enemy.speed', targets: [extraId], value: 4 }],
        'Change speed',
      ),
    );
  const original = store.getState().previewBaseline?.entities[extraId]?.props['enemy.speed'];
  expect(original).toBe(2);
  await store.getState().submit(
    createIntent(store.getState().doc, [{ op: 'reset', control: 'enemy.speed', targets: [extraId] }], 'Revert', {
      baseValues: { [`enemy.speed@${extraId}`]: original },
    }),
  );
  expect(store.getState().doc.entities[extraId]?.props['enemy.speed']).toBe(2);
});
