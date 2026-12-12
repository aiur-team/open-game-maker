import { afterEach, describe, expect, it, vi } from 'vitest';
import { dismissToast, notifyState } from '../../lib/notify/slice';
import { createEditorSession } from './session';

import type { DesignDoc, EditorCommand, Patch } from '@ogm/contracts/browser';
import { apply } from '@ogm/design-log/browser';
import type { DesignSnapshot, TransactionPostResult } from './api';
import { createIntent, type EditorIntent } from './transactions';
import { doc, entityId, intent, setup, snapshot } from './session-test-fixtures';

function patchIntent(source: DesignDoc, patch: Patch, inverse: Patch, commands: EditorCommand[] = []): EditorIntent {
  return {
    label: 'Change setting',
    beforeDoc: source,
    commands,
    patches: [patch],
    inverse: [inverse],
    doc: apply(source, [patch]),
  };
}

afterEach(() => {
  vi.useRealTimers();
  for (const toast of notifyState().toasts) dismissToast(toast.id);
});

describe('asset transaction races', () => {
  it.each<{
    name: string;
    path: string[];
    value: unknown;
    commands: EditorCommand[];
  }>([
    { name: 'patch only', path: ['globals', 'setting'], value: { id: 't1:music/a@1' }, commands: [] },
    {
      name: 'nested array and unrelated command',
      path: ['globals', 'setting'],
      value: { layers: [{ audio: { id: 't2:music/b@1' } }] },
      commands: [{ op: 'set', control: 'enemy.speed', targets: [entityId], value: 5 }],
    },
    {
      name: 'mismatched asset command',
      path: ['globals', 'setting'],
      value: { id: 't1:music/a@1' },
      commands: [{ op: 'set', control: 'floor.music', targets: 'global', value: { id: 't3:game/local' } }],
    },
    { name: 'ID-only scalar', path: ['globals', 'setting', 'id'], value: 't2:music/b@1', commands: [] },
  ])('fences queued edits after a failed asset selection in $name', async ({ path, value, commands }) => {
    const { store, postTransaction } = setup([]);
    const before = { ...store.getState().doc, globals: { setting: { id: 't3:game/old' } } };
    store.setState({ doc: before });
    const previous = path.length === 3 ? 't3:game/old' : before.globals.setting;
    const change = patchIntent(
      before,
      { op: 'replace', path, value },
      { op: 'replace', path, value: previous },
      commands,
    );
    let finish!: (result: TransactionPostResult) => void;
    postTransaction.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
    const first = store.getState().submit(change);
    await vi.waitFor(() => expect(postTransaction).toHaveBeenCalledOnce());
    const queued = store.getState().submit(intent(store.getState().doc, 5));
    finish({ ok: false, kind: 'failure', status: 422, message: 'invalid transaction' });
    await Promise.all([first, queued]);

    expect(postTransaction).toHaveBeenCalledOnce();
    expect(store.getState()).toMatchObject({ readOnly: true, saved: 'not-saved' });
    expect(store.getState().error).toContain('Reload');
  });

  it('bounds a stalled patch-only asset save', async () => {
    vi.useFakeTimers();
    const { store, postTransaction } = setup([]);
    postTransaction.mockImplementationOnce(() => new Promise(() => {}));
    const before = store.getState().doc;
    const change = patchIntent(
      before,
      { op: 'add', path: ['globals', 'music'], value: { id: 't1:music/a@1' } },
      { op: 'remove', path: ['globals', 'music'] },
    );
    const saved = store.getState().submit(change);
    await vi.advanceTimersByTimeAsync(121_000);
    expect(store.getState()).toMatchObject({ readOnly: true, saved: 'not-saved' });
    await saved;
  });

  it('fences a patch-only asset change when conflict recovery fails', async () => {
    const { store, postTransaction, getSnapshot } = setup([{ ok: false, kind: 'conflict', headRev: 5 }]);
    getSnapshot.mockRejectedValueOnce(new Error('offline'));
    const before = store.getState().doc;
    await store
      .getState()
      .submit(
        patchIntent(
          before,
          { op: 'add', path: ['globals', 'music'], value: { id: 't1:music/a@1' } },
          { op: 'remove', path: ['globals', 'music'] },
        ),
      );
    expect(postTransaction).toHaveBeenCalledOnce();
    expect(store.getState()).toMatchObject({ readOnly: true, saved: 'not-saved' });
  });

  it('does not save a mismatched asset patch lost during conflict replay', async () => {
    const { store, postTransaction } = setup(
      [
        { ok: false, kind: 'conflict', headRev: 5 },
        { ok: true, rev: 6 },
      ],
      snapshot(5),
    );
    const before = store.getState().doc;
    await store
      .getState()
      .submit(
        patchIntent(
          before,
          { op: 'add', path: ['globals', 'music'], value: { id: 't1:music/a@1' } },
          { op: 'remove', path: ['globals', 'music'] },
          [{ op: 'set', control: 'enemy.speed', targets: [entityId], value: 5 }],
        ),
      );
    expect(postTransaction).toHaveBeenCalledOnce();
    expect(store.getState()).toMatchObject({ readOnly: true, saved: 'not-saved' });
  });

  it.each(['whole asset', 'clip only'] as const)(
    'does not save a mismatched animation clip during conflict replay: %s',
    async (patchShape) => {
      const id = 't1:animation/hero@1';
      const authoritative = snapshot(5);
      authoritative.doc.globals['hero.animation'] = { id, clip: 'idle' };
      const { store, postTransaction } = setup(
        [
          { ok: false, kind: 'conflict', headRev: 5 },
          { ok: true, rev: 6 },
        ],
        authoritative,
      );
      const before = { ...store.getState().doc, globals: { 'hero.animation': { id, clip: 'idle' } } };
      store.setState({ doc: before });
      await store
        .getState()
        .submit(
          patchIntent(
            before,
            patchShape === 'whole asset'
              ? { op: 'replace', path: ['globals', 'hero.animation'], value: { id, clip: 'run' } }
              : { op: 'replace', path: ['globals', 'hero.animation', 'clip'], value: 'run' },
            patchShape === 'whole asset'
              ? { op: 'replace', path: ['globals', 'hero.animation'], value: { id, clip: 'idle' } }
              : { op: 'replace', path: ['globals', 'hero.animation', 'clip'], value: 'idle' },
            [{ op: 'set', control: 'hero.animation', targets: 'global', value: { id, clip: 'walk' } }],
          ),
        );
      expect(postTransaction).toHaveBeenCalledOnce();
      expect(store.getState()).toMatchObject({ readOnly: true, saved: 'not-saved' });
    },
  );

  it('replays a represented asset selection after an unrelated conflict', async () => {
    const { store, postTransaction } = setup(
      [
        { ok: false, kind: 'conflict', headRev: 5 },
        { ok: true, rev: 6 },
      ],
      snapshot(5, 2),
    );
    const choice = createIntent(
      store.getState().doc,
      [{ op: 'set', control: 'floor.music', targets: 'global', value: { id: 't1:music/a@1' } }],
      'Change music',
    );
    await store.getState().submit(choice);
    expect(postTransaction).toHaveBeenCalledTimes(2);
    expect(store.getState()).toMatchObject({ readOnly: false, saved: 'saved', headRev: 6 });
    expect(store.getState().doc.globals['floor.music']).toEqual({ id: 't1:music/a@1' });
    expect(store.getState().doc.entities[entityId]?.props['enemy.speed']).toBe(2);
  });

  it('does not save a mismatched asset patch lost while rebasing queued edits', async () => {
    const { store, postTransaction } = setup([]);
    let finish!: (result: TransactionPostResult) => void;
    postTransaction.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
    postTransaction.mockResolvedValueOnce({ ok: true, rev: 6, inverseCommands: [] });
    const first = store.getState().submit(intent(store.getState().doc, 2));
    await vi.waitFor(() => expect(postTransaction).toHaveBeenCalledOnce());
    const captured = store.getState().doc;
    const queuedEdit = store.getState().submit(intent(captured, 3));
    const queuedAsset = store
      .getState()
      .submit(
        patchIntent(
          captured,
          { op: 'add', path: ['globals', 'music'], value: { id: 't1:music/a@1' } },
          { op: 'remove', path: ['globals', 'music'] },
          [{ op: 'set', control: 'enemy.speed', targets: [entityId], value: 4 }],
        ),
      );
    finish({ ok: true, rev: 5, inverseCommands: [] });
    await Promise.all([first, queuedEdit, queuedAsset]);
    expect(postTransaction).toHaveBeenCalledTimes(2);
    expect(store.getState()).toMatchObject({ readOnly: true, saved: 'not-saved' });
  });

  it('fences a failed patch-only undo that restores a catalogue asset', async () => {
    const { store, postTransaction } = setup([
      { ok: true, rev: 5 },
      { ok: false, kind: 'failure', status: 504, message: 'gateway timeout' },
    ]);
    const music = { id: 't1:music/a@1' };
    const before = { ...store.getState().doc, globals: { music } };
    store.setState({ doc: before });
    await store
      .getState()
      .submit(
        patchIntent(
          before,
          { op: 'remove', path: ['globals', 'music'], value: music },
          { op: 'add', path: ['globals', 'music'], value: music },
        ),
      );
    expect(postTransaction.mock.calls[0]).toHaveLength(1);
    expect(store.getState().canUndo).toBe(true);
    await store.getState().undo();
    expect(postTransaction).toHaveBeenCalledTimes(2);
    expect(store.getState()).toMatchObject({ readOnly: true, saved: 'not-saved' });
    expect(store.getState().error).toContain('Reload');
  });

  it('retries a game-owned asset patch without treating it as a catalogue lock', async () => {
    const { store, postTransaction } = setup([
      { ok: false, kind: 'retryable', message: 'offline' },
      { ok: true, rev: 5 },
    ]);
    const before = store.getState().doc;
    await store
      .getState()
      .submit(
        patchIntent(
          before,
          { op: 'add', path: ['globals', 'music'], value: { id: 't3:game/local' } },
          { op: 'remove', path: ['globals', 'music'] },
        ),
      );
    expect(postTransaction).toHaveBeenCalledTimes(2);
    expect(postTransaction.mock.calls[0]).toHaveLength(1);
    expect(store.getState()).toMatchObject({ readOnly: false, saved: 'saved' });
  });

  it('keeps a backdrop assetId failure on the ordinary edit path', async () => {
    const { store, postTransaction } = setup([
      { ok: false, kind: 'failure', status: 422, message: 'invalid backdrop' },
    ]);
    const before = store.getState().doc;
    await store
      .getState()
      .submit(
        patchIntent(
          before,
          { op: 'add', path: ['globals', 'scenery.backdrop'], value: { assetId: 't1:art/backdrop@1' } },
          { op: 'remove', path: ['globals', 'scenery.backdrop'] },
        ),
      );
    expect(postTransaction).toHaveBeenCalledOnce();
    expect(postTransaction.mock.calls[0]).toHaveLength(1);
    expect(store.getState()).toMatchObject({ readOnly: false, saved: 'not-saved', error: 'invalid backdrop' });
  });

  it('keeps an unchanged catalogue ID in a root replacement on the ordinary edit path', async () => {
    const { store, postTransaction } = setup([{ ok: false, kind: 'failure', status: 422, message: 'invalid setting' }]);
    const before = {
      ...store.getState().doc,
      globals: { music: { id: 't1:music/a@1' }, volume: 1 },
    };
    store.setState({ doc: before });
    await store
      .getState()
      .submit(
        patchIntent(
          before,
          { op: 'replace', path: ['globals'], value: { ...before.globals, volume: 2 } },
          { op: 'replace', path: ['globals'], value: before.globals },
        ),
      );
    expect(postTransaction).toHaveBeenCalledOnce();
    expect(postTransaction.mock.calls[0]).toHaveLength(1);
    expect(store.getState()).toMatchObject({ readOnly: false, saved: 'not-saved', error: 'invalid setting' });
  });

  it('fences a root replacement that changes a nested catalogue ID', async () => {
    const { store, postTransaction } = setup([{ ok: false, kind: 'failure', status: 422, message: 'invalid setting' }]);
    const before = {
      ...store.getState().doc,
      globals: { music: { id: 't1:music/old@1' }, volume: 1 },
    };
    store.setState({ doc: before });
    await store
      .getState()
      .submit(
        patchIntent(
          before,
          { op: 'replace', path: ['globals'], value: { music: { id: 't2:music/new@1' }, volume: 2 } },
          { op: 'replace', path: ['globals'], value: before.globals },
        ),
      );
    expect(postTransaction).toHaveBeenCalledOnce();
    expect(store.getState()).toMatchObject({ readOnly: true, saved: 'not-saved' });
  });

  it('fences a patch-only animation change that keeps the same catalogue ID', async () => {
    const { store, postTransaction } = setup([{ ok: false, kind: 'failure', status: 422, message: 'invalid setting' }]);
    const id = 't1:animation/hero@1';
    const before = { ...store.getState().doc, globals: { 'hero.animation': { id, clip: 'idle' } } };
    store.setState({ doc: before });
    await store
      .getState()
      .submit(
        patchIntent(
          before,
          { op: 'replace', path: ['globals', 'hero.animation'], value: { id, clip: 'run' } },
          { op: 'replace', path: ['globals', 'hero.animation'], value: { id, clip: 'idle' } },
        ),
      );
    expect(postTransaction).toHaveBeenCalledOnce();
    expect(store.getState()).toMatchObject({ readOnly: true, saved: 'not-saved' });
  });

  it('fences a patch-only scalar clip change for a catalogue asset', async () => {
    const { store, postTransaction } = setup([{ ok: false, kind: 'failure', status: 422, message: 'invalid setting' }]);
    const before = {
      ...store.getState().doc,
      globals: { 'hero.animation': { id: 't1:animation/hero@1', clip: 'idle' } },
    };
    store.setState({ doc: before });
    await store
      .getState()
      .submit(
        patchIntent(
          before,
          { op: 'replace', path: ['globals', 'hero.animation', 'clip'], value: 'run' },
          { op: 'replace', path: ['globals', 'hero.animation', 'clip'], value: 'idle' },
        ),
      );
    expect(postTransaction).toHaveBeenCalledOnce();
    expect(store.getState()).toMatchObject({ readOnly: true, saved: 'not-saved' });
  });

  it.each([
    { name: 'game-owned asset', id: 't3:game/local', op: 'replace' as const },
    { name: 'removal', id: 't1:animation/hero@1', op: 'remove' as const },
  ])('keeps a scalar $name edit on the ordinary path', async ({ id, op }) => {
    const { store, postTransaction } = setup([{ ok: false, kind: 'failure', status: 422, message: 'invalid setting' }]);
    const before = { ...store.getState().doc, globals: { 'hero.animation': { id, clip: 'idle' } } };
    store.setState({ doc: before });
    await store
      .getState()
      .submit(
        patchIntent(
          before,
          { op, path: ['globals', 'hero.animation', 'clip'], value: 'run' },
          { op: 'replace', path: ['globals', 'hero.animation', 'clip'], value: 'idle' },
        ),
      );
    expect(postTransaction).toHaveBeenCalledOnce();
    expect(postTransaction.mock.calls[0]).toHaveLength(1);
    expect(store.getState()).toMatchObject({ readOnly: false, saved: 'not-saved', error: 'invalid setting' });
  });

  it('retries and undoes an ordinary edit even when the document contains a catalogue asset', async () => {
    const { store, postTransaction } = setup([
      { ok: false, kind: 'retryable', message: 'offline' },
      { ok: true, rev: 5 },
      { ok: true, rev: 6 },
    ]);
    const before = { ...store.getState().doc, globals: { music: { id: 't1:music/a@1' } } };
    store.setState({ doc: before });
    await store.getState().submit(intent(before, 5));
    await store.getState().undo();
    expect(postTransaction).toHaveBeenCalledTimes(3);
    expect(postTransaction.mock.calls.every((call) => call.length === 1)).toBe(true);
    expect(store.getState()).toMatchObject({ readOnly: false, saved: 'saved', doc: before });
  });

  it('rebases a stroke started before asset recovery and completed after it', async () => {
    const { store, postTransaction } = setup([
      { ok: false, kind: 'asset-unavailable', message: 'Could not save this asset. Please try again.' },
      { ok: true, rev: 5 },
    ]);
    const choice = createIntent(
      doc(),
      [{ op: 'set', control: 'floor.music', targets: 'global', value: { id: 't1:music/track@1.0' } }],
      'Change music',
    );
    const staleStroke = intent(choice.doc, 5);
    await store.getState().submit(choice);
    await store.getState().commitStroke([staleStroke], 'Move skeleton');
    expect(postTransaction).toHaveBeenCalledTimes(2);
    expect(store.getState().doc.globals).toEqual({});
    expect(store.getState().doc.entities[entityId]?.props['enemy.speed']).toBe(5);
  });

  it('restores the preview if a stale stroke cannot be replayed', async () => {
    const savedDoc = { ...doc(), entities: {} };
    const { store, postTransaction, applyDesign } = setup(
      [{ ok: false, kind: 'asset-unavailable', message: 'Could not save this asset. Please try again.' }],
      { ...snapshot(5), doc: savedDoc },
    );
    const choice = createIntent(
      doc(),
      [{ op: 'set', control: 'floor.music', targets: 'global', value: { id: 't1:music/track@1.0' } }],
      'Change music',
    );
    const staleStroke = intent(choice.doc, 5);
    await store.getState().submit(choice);
    applyDesign.mockClear();
    await store.getState().commitStroke([staleStroke], 'Move skeleton');
    expect(postTransaction).toHaveBeenCalledOnce();
    expect(applyDesign).toHaveBeenCalledWith(savedDoc, [], 5);
  });

  it('does not retry an asset swap when its first response was lost', async () => {
    vi.useFakeTimers();
    const { store, postTransaction } = setup([
      { ok: false, kind: 'retryable', message: 'offline' },
      { ok: false, kind: 'asset-unavailable', message: 'Could not save this asset. Please try again.' },
    ]);
    const choice = createIntent(
      doc(),
      [{ op: 'set', control: 'floor.music', targets: 'global', value: { id: 't1:music/track@1.0' } }],
      'Change music',
    );
    const saved = store.getState().submit(choice);
    await vi.advanceTimersByTimeAsync(20_000);
    await saved;
    expect(postTransaction).toHaveBeenCalledOnce();
    expect(store.getState()).toMatchObject({ readOnly: true, saved: 'not-saved' });
    expect(store.getState().error).toContain('Reload');
  });

  it('fences queued edits when a proxy times out during an asset swap', async () => {
    const { store, postTransaction } = setup([
      { ok: false, kind: 'failure', status: 504, message: 'api 504' },
      { ok: true, rev: 5 },
    ]);
    const choice = createIntent(
      doc(),
      [{ op: 'set', control: 'floor.music', targets: 'global', value: { id: 't1:music/track@1.0' } }],
      'Change music',
    );
    const first = store.getState().submit(choice);
    const second = store.getState().submit(intent(choice.doc, 5));
    await Promise.all([first, second]);
    expect(postTransaction).toHaveBeenCalledOnce();
    expect(store.getState()).toMatchObject({ readOnly: true, saved: 'not-saved' });
    expect(store.getState().error).toContain('Reload');
  });

  it('times out a stalled asset save without assuming the server rejected it', async () => {
    vi.useFakeTimers();
    const { store, postTransaction } = setup([]);
    postTransaction.mockImplementationOnce(() => new Promise(() => {}));
    const choice = createIntent(
      doc(),
      [{ op: 'set', control: 'floor.music', targets: 'global', value: { id: 't1:music/track@1.0' } }],
      'Change music',
    );
    const saved = store.getState().submit(choice);
    await vi.advanceTimersByTimeAsync(121_000);
    expect(store.getState()).toMatchObject({ readOnly: true, saved: 'not-saved' });
    await saved;
  });

  it('stops waiting when the snapshot refresh after an asset lock failure hangs', async () => {
    vi.useFakeTimers();
    const { store, getSnapshot } = setup([
      { ok: false, kind: 'asset-unavailable', message: 'Could not save this asset. Please try again.' },
    ]);
    getSnapshot.mockImplementationOnce(() => new Promise(() => {}));
    const saved = store.getState().submit(intent());
    await vi.advanceTimersByTimeAsync(11_000);
    expect(store.getState()).toMatchObject({ readOnly: true, saved: 'not-saved' });
    await saved;
  });

  it('keeps the lease-loss state if the lease is lost during asset recovery', async () => {
    const { store, getSnapshot } = setup([
      { ok: false, kind: 'asset-unavailable', message: 'Could not save this asset. Please try again.' },
    ]);
    let finish!: (value: DesignSnapshot) => void;
    getSnapshot.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const saved = store.getState().submit(intent());
    await vi.waitFor(() => expect(getSnapshot).toHaveBeenCalledOnce());
    await store.getState().loseLease('another editor');
    finish(snapshot());
    await saved;
    expect(store.getState()).toMatchObject({
      readOnly: true,
      saved: 'read-only',
      error: 'Editing moved to another editor',
    });
  });

  it('fences editing as soon as lease loss starts, even if its refresh is still pending', async () => {
    const { store, getSnapshot } = setup([
      { ok: false, kind: 'asset-unavailable', message: 'Could not save this asset. Please try again.' },
    ]);
    let finishRecovery!: (value: DesignSnapshot) => void;
    let finishLease!: (value: DesignSnapshot) => void;
    getSnapshot.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishRecovery = resolve;
        }),
    );
    getSnapshot.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishLease = resolve;
        }),
    );
    const saved = store.getState().submit(intent());
    await vi.waitFor(() => expect(getSnapshot).toHaveBeenCalledOnce());
    const lost = store.getState().loseLease('another editor');
    await vi.waitFor(() => expect(getSnapshot).toHaveBeenCalledTimes(2));
    finishRecovery(snapshot());
    await saved;
    expect(store.getState()).toMatchObject({
      readOnly: true,
      saved: 'read-only',
      error: 'Editing moved to another editor',
    });
    finishLease(snapshot());
    await lost;
  });

  it('does not update the preview or notify after its editor session has ended', async () => {
    let active = true;
    let finish!: (value: DesignSnapshot) => void;
    const getSnapshot = vi.fn(
      () =>
        new Promise<DesignSnapshot>((resolve) => {
          finish = resolve;
        }),
    );
    const applyDesign = vi.fn();
    const store = createEditorSession({
      sessionId: 'session-a',
      leaseToken: 8,
      snapshot: snapshot(),
      isActive: () => active,
      api: {
        postTransaction: async () => ({ ok: false, kind: 'asset-unavailable', message: 'Could not save this asset.' }),
        getSnapshot,
      },
      applyDesign,
    });
    const saved = store.getState().submit(intent());
    await vi.waitFor(() => expect(getSnapshot).toHaveBeenCalledOnce());
    active = false;
    finish(snapshot());
    await saved;
    expect(applyDesign).toHaveBeenCalledOnce();
    expect(notifyState().toasts).toEqual([]);
  });

  it('keeps lease loss authoritative when an earlier save response arrives late', async () => {
    const { store, postTransaction } = setup([], snapshot(6, 9));
    let finish!: (result: TransactionPostResult) => void;
    postTransaction.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const saved = store.getState().submit(intent());
    await vi.waitFor(() => expect(postTransaction).toHaveBeenCalledOnce());
    await store.getState().loseLease('another editor');
    finish({ ok: true, rev: 5 });
    await saved;
    expect(store.getState()).toMatchObject({
      readOnly: true,
      saved: 'read-only',
      headRev: 6,
      canUndo: false,
      error: 'Editing moved to another editor',
    });
  });

  it('does not replay a conflict after the editor session has ended', async () => {
    let active = true;
    let finish!: (value: DesignSnapshot) => void;
    const getSnapshot = vi.fn(
      () =>
        new Promise<DesignSnapshot>((resolve) => {
          finish = resolve;
        }),
    );
    const postTransaction = vi.fn(async () => ({ ok: false as const, kind: 'conflict' as const, headRev: 5 }));
    const applyDesign = vi.fn();
    const store = createEditorSession({
      sessionId: 'session-a',
      leaseToken: 8,
      snapshot: snapshot(),
      isActive: () => active,
      api: { postTransaction, getSnapshot },
      applyDesign,
    });
    const saved = store.getState().submit(intent());
    await vi.waitFor(() => expect(getSnapshot).toHaveBeenCalledOnce());
    active = false;
    finish(snapshot(5));
    await saved;
    expect(postTransaction).toHaveBeenCalledOnce();
    expect(applyDesign).toHaveBeenCalledOnce();
  });

  it('does not replay a conflict after the edit lease is lost', async () => {
    const { store, postTransaction, getSnapshot } = setup(
      [{ ok: false, kind: 'conflict', headRev: 5 }],
      snapshot(6, 9),
    );
    let finish!: (value: DesignSnapshot) => void;
    getSnapshot.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const saved = store.getState().submit(intent());
    await vi.waitFor(() => expect(getSnapshot).toHaveBeenCalledOnce());
    await store.getState().loseLease('another editor');
    finish(snapshot(5));
    await saved;
    expect(postTransaction).toHaveBeenCalledOnce();
    expect(store.getState()).toMatchObject({ readOnly: true, saved: 'read-only', headRev: 6 });
  });
});
