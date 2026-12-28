import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Transaction } from '@ogm/contracts/browser';
import { canonical, reduce } from '@ogm/design-log/browser';

import type { TransactionBody } from './api';
import { createEditorSession } from './session';
import { createIntent } from './transactions';
import { buildId, doc, entityId, intent, setup, snapshot } from './session-test-fixtures';

afterEach(() => {
  vi.useRealTimers();
});

describe('editor session', () => {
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
    expect(store.getState().doc.entities[entityId]?.props['enemy.speed']).toBe(9);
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

  it('keeps an edit whose conflict refresh failed and saves it later, instead of staying on Saving', async () => {
    const { store, getSnapshot } = setup([{ ok: false, kind: 'conflict', headRev: 7 }]);
    getSnapshot.mockRejectedValueOnce(new Error('refresh offline'));

    await expect(store.getState().submit(intent())).resolves.toBeUndefined();
    expect(store.getState().saved).toBe('retrying');
    await vi.waitFor(() => expect(store.getState()).toMatchObject({ saved: 'saved', headRev: 99, doc: doc(4) }));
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
  expect(applyDesign).toHaveBeenLastCalledWith(base, [], 7, expect.any(Function));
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

it('does not replay an edit that is in the log when a retry conflicts after an uncertain write', async () => {
  const post = vi
    .fn()
    .mockResolvedValueOnce({ ok: false, kind: 'retryable', message: 'offline' })
    .mockResolvedValueOnce({ ok: false, kind: 'conflict', headRev: 5 });
  const store = createEditorSession({
    sessionId: 'session',
    leaseToken: 8,
    snapshot: snapshot(),
    sleep: async () => {},
    api: {
      postTransaction: post,
      getSnapshot: async () => snapshot(),
      getTransactions: async () => [{ rev: 5, leaseToken: 8, patches: intent().patches } as Transaction],
    },
  });
  await store.getState().submit(intent());
  await vi.waitFor(() => expect(store.getState().saved).toBe('saved'));
  expect(post).toHaveBeenCalledTimes(2);
  expect(store.getState()).toMatchObject({ headRev: 5, canUndo: false, error: undefined, doc: doc(4) });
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
    saved: 'saved',
    canUndo: false,
    error: expect.stringContaining('undo or redo'),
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
