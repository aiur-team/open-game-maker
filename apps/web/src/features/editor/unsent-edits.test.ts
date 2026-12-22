import { afterEach, describe, expect, it, vi } from 'vitest';

import type { EditorCommand, Transaction } from '@ogm/contracts/browser';
import { apply } from '@ogm/design-log/browser';

import { dismissToast, notifyState } from '../../lib/notify/slice';
import type { LeaseResult, TransactionBody, TransactionPostResult } from './api';
import type { DesignRefused } from './frame-designs';
import { createEditorSession } from './session';
import { buildId, doc } from './session-test-fixtures';
import { createIntent } from './transactions';

const OWN_LEASE = 8;
const REFUSED = 'Could not apply this change. Please try again.';
const toasts = () => notifyState().toasts.map(({ text }) => text);

afterEach(() => {
  vi.useRealTimers();
  for (const toast of notifyState().toasts) dismissToast(toast.id);
});

/**
 * An editor on a server that saves each edit once at most and keeps a log, as the design API does. The server can be
 * `away`, save an edit without its answer arriving (`unheard`) or answer with a status of its own.
 */
function open({ renewLease }: { renewLease?: () => Promise<LeaseResult | undefined> } = {}) {
  const server = {
    is: 'well' as 'well' | 'away' | 'unheard' | number,
    doc: doc(),
    rev: 4,
    lease: OWN_LEASE,
    log: [] as Transaction[],
    tries: [] as string[],
    refuses: undefined as string | undefined,
  };
  const overrides = new Map<string, unknown>();
  const save = (body: Pick<TransactionBody, 'label' | 'commands' | 'patches' | 'inverse'>, leaseToken: number) => {
    const inverseCommands = body.commands.map((command): EditorCommand => {
      if (command.op === 'invoke') throw new Error('unexpected invoke');
      const { control, targets } = command;
      const before = overrides.has(control)
        ? { op: 'set' as const, control, targets, value: overrides.get(control) }
        : { op: 'reset' as const, control, targets };
      if (command.op === 'set') overrides.set(control, command.value);
      else overrides.delete(control);
      return before;
    });
    server.doc = apply(server.doc, body.patches);
    server.rev += 1;
    server.log.push({ ...body, rev: server.rev, leaseToken } as Transaction);
    return inverseCommands;
  };
  const reach = <Answer>(answer: Answer): Promise<Answer> =>
    server.is === 'away' ? Promise.reject(new Error('offline')) : Promise.resolve(answer);
  const postTransaction = vi.fn(async (body: TransactionBody): Promise<TransactionPostResult> => {
    server.tries.push(body.label);
    await reach(undefined);
    if (typeof server.is === 'number') return { ok: false, kind: 'failure', status: server.is, message: 'api' };
    if (body.baseRev !== server.rev) return { ok: false, kind: 'conflict', headRev: server.rev };
    if (body.label === server.refuses) return { ok: false, kind: 'failure', status: 422, message: 'api 422' };
    if (body.leaseToken !== server.lease) return { ok: false, kind: 'lease-lost', holder: 'other-session' };
    const inverseCommands = save(body, body.leaseToken);
    if (server.is === 'unheard') throw new Error('offline');
    return { ok: true, rev: server.rev, inverseCommands };
  });
  /** What the running game was sent last, and how it can refuse it. */
  const game = { shows: doc(), refused: undefined as DesignRefused | undefined };
  const active = { now: true };
  const store = createEditorSession({
    sessionId: 'session-a',
    leaseToken: OWN_LEASE,
    snapshot: { rev: 4, buildId, doc: doc() },
    retryDelayMs: 1,
    isActive: () => active.now,
    api: {
      postTransaction,
      getSnapshot: () => reach({ rev: server.rev, buildId, doc: server.doc }),
      getTransactions: (after) => reach(server.log.filter(({ rev }) => rev > after)),
      renewLease,
    },
    applyDesign: (shows, _patches, _rev, refused) => Object.assign(game, { shows, refused }),
  });
  const set = (control: string, value: unknown) =>
    createIntent(store.getState().doc, [{ op: 'set', control, targets: 'global', value }], `${control} ${value}`);
  return {
    server,
    game,
    active,
    store,
    postTransaction,
    edit: (control: string, value: unknown) => store.getState().submit(set(control, value)),
    /** Somebody else saves this, in another tab or on another device. */
    another(control: string, value: unknown) {
      const other = createIntent(server.doc, [{ op: 'set', control, targets: 'global', value }], `other ${control}`);
      save(other, 9);
      return server.log.at(-1)!;
    },
    saved: () => server.log.map(({ label }) => label),
    allSaved: () => vi.waitFor(() => expect(store.getState().saved).toBe('saved')),
    /** Time for some more tries. */
    later: () => new Promise((resolve) => setTimeout(resolve, 20)),
  };
}

describe('edits made while the server is away', () => {
  it('wait on the screen and are saved in their order once it is back', async () => {
    const { server, store, game, edit, saved, allSaved, later } = open();
    await edit('light', 'cave');
    server.is = 'away';
    await edit('light', 'night');
    await edit('fog', true);
    await edit('light', 'warm');
    await later();
    expect(store.getState()).toMatchObject({ saved: 'retrying', readOnly: false, canUndo: true, headRev: 5 });
    expect(store.getState().doc.globals).toEqual({ light: 'warm', fog: true });
    expect(game.shows).toBe(store.getState().doc);
    expect(saved()).toEqual(['light cave']);
    expect(toasts()).toEqual(['Not saved yet']);

    server.is = 'well';
    await allSaved();
    expect(saved()).toEqual(['light cave', 'light night', 'fog true', 'light warm']);
    expect(server.doc).toEqual(store.getState().doc);
    expect(store.getState()).toMatchObject({ headRev: 8, error: undefined });
    expect(toasts()).toEqual([]);
  });

  it.each([502, 503, 504, 530, 408, 429])(
    'wait too when something in front of the server answers %d',
    async (status) => {
      const { server, store, edit, saved, allSaved, later } = open();
      server.is = status;
      await edit('light', 'night');
      await later();
      expect(store.getState().saved).toBe('retrying');
      server.is = 'well';
      await allSaved();
      expect(saved()).toEqual(['light night']);
    },
  );

  it('are not saved twice when only the answer got lost', async () => {
    const { server, store, edit, saved, allSaved } = open();
    server.is = 'unheard';
    await edit('light', 'night');
    server.is = 'away';
    await edit('fog', true);
    server.is = 'well';
    await allSaved();
    expect(saved()).toEqual(['light night', 'fog true']);
    expect(store.getState()).toMatchObject({ headRev: 6, canUndo: true });
  });

  it('are made again on what another tab has saved meanwhile', async () => {
    const { server, store, edit, another, saved, allSaved } = open();
    server.is = 'away';
    await edit('light', 'night');
    await edit('fog', true);
    another('light', 'cave');
    another('music', 'calm');
    server.is = 'well';
    await allSaved();
    expect(saved()).toEqual(['other light', 'other music', 'light night', 'fog true']);
    expect(server.doc.globals).toEqual({ light: 'night', music: 'calm', fog: true });
    expect(store.getState().doc).toEqual(server.doc);

    await store.getState().undo();
    await store.getState().undo();
    expect(server.doc.globals).toEqual({ light: 'cave', music: 'calm' });
  });

  it('are not saved twice either when another tab has saved after the lost answer', async () => {
    const { server, store, edit, another, saved, allSaved } = open();
    server.is = 'unheard';
    await edit('light', 'night');
    server.is = 'away';
    await edit('fog', true);
    another('light', 'cave');
    server.is = 'well';
    await allSaved();
    expect(saved()).toEqual(['light night', 'other light', 'fog true']);
    expect(server.doc.globals).toEqual({ light: 'cave', fog: true });
    expect(store.getState().doc).toEqual(server.doc);
  });
});

describe('edits that wait when', () => {
  it('the lease ran out are saved, unless somebody else has taken it', async () => {
    const renewLease = vi.fn(async (): Promise<LeaseResult> => {
      editor.server.lease = OWN_LEASE;
      return { ok: true, lease: { token: OWN_LEASE, expiresAt: '2026-12-22T19:00:00Z' } };
    });
    const editor = open({ renewLease });
    editor.server.is = 'away';
    await editor.edit('light', 'night');
    editor.server.lease = 0;
    editor.server.is = 'well';
    await editor.allSaved();
    expect(renewLease).toHaveBeenCalledOnce();
    expect(editor.saved()).toEqual(['light night']);

    editor.server.is = 'away';
    await editor.edit('light', 'cave');
    await editor.edit('fog', true);
    renewLease.mockResolvedValue({ ok: false, kind: 'lease-lost', holder: 'other-session' });
    editor.server.lease = 9;
    editor.server.is = 'well';
    await vi.waitFor(() => expect(editor.store.getState().readOnly).toBe(true));
    await editor.later();
    expect(editor.store.getState()).toMatchObject({ saved: 'read-only', doc: editor.server.doc });
    expect(editor.saved()).toEqual(['light night']);
    expect(toasts()).toEqual(['Not saved']);
  });

  it('the editor closes are lost, but not without a word', async () => {
    const { server, active, edit } = open();
    server.is = 'away';
    await edit('light', 'night');
    active.now = false;
    await vi.waitFor(() => expect(toasts()).toEqual(['Not saved']));
  });

  it('a catalogue asset is picked go on waiting without it, as only the server can allow it', async () => {
    const { server, store, edit, saved, allSaved } = open();
    server.is = 'away';
    await edit('light', 'night');
    await edit('music', { id: 't1:music/track@1.0' });
    expect(store.getState()).toMatchObject({ readOnly: false, doc: { globals: { light: 'night' } } });
    expect(toasts()).toContain(REFUSED);
    server.is = 'well';
    await allSaved();
    expect(saved()).toEqual(['light night']);
  });
});

describe('Undo and Redo while the server is away', () => {
  it('go in line behind the edits, with the undo the server knows', async () => {
    const { server, store, edit, postTransaction, saved, allSaved } = open();
    await edit('light', 'cave');
    server.is = 'away';
    await edit('light', 'night');
    const { undo, redo } = store.getState();
    await undo();
    expect(store.getState().doc.globals).toEqual({ light: 'cave' });
    await undo();
    expect(store.getState()).toMatchObject({ doc: doc(), canUndo: false, canRedo: true, saved: 'retrying' });
    await redo();
    server.is = 'well';
    await allSaved();
    expect(saved()).toEqual(['light cave', 'light night', 'Undo light night', 'Undo light cave', 'light cave']);
    expect(server.doc.globals).toEqual({ light: 'cave' });
    expect(postTransaction.mock.calls.map(([body]) => body.commands[0]!.op).slice(-2)).toEqual(['reset', 'set']);

    await undo();
    expect(server.doc).toEqual(doc());
    expect(store.getState()).toMatchObject({ canUndo: false, canRedo: true });
  });

  it('do not take back what somebody else has done since', async () => {
    const { server, store, edit, another, saved, allSaved } = open();
    await edit('light', 'cave');
    server.is = 'away';
    await store.getState().undo();
    await edit('fog', true);
    another('light', 'warm');
    server.is = 'well';
    await allSaved();
    expect(saved()).toEqual(['light cave', 'other light', 'fog true']);
    expect(server.doc.globals).toEqual({ light: 'warm', fog: true });
    expect(store.getState().doc).toEqual(server.doc);
    expect(toasts()).toEqual([REFUSED]);
  });
});

describe('an edit that is refused', () => {
  it('leaves the screen and Undo, and those behind it are saved', async () => {
    const { server, store, game, edit, saved, allSaved } = open();
    server.refuses = 'fog true';
    server.is = 'away';
    await edit('light', 'night');
    await edit('fog', true);
    await edit('music', 'calm');
    server.is = 'well';
    await allSaved();
    expect(saved()).toEqual(['light night', 'music calm']);
    expect(server.doc.globals).toEqual({ light: 'night', music: 'calm' });
    expect([store.getState().doc, game.shows]).toEqual([server.doc, server.doc]);
    expect(toasts()).toEqual([REFUSED]);

    const { undo } = store.getState();
    await undo();
    await undo();
    expect(server.doc).toEqual(doc());
    expect(store.getState().canUndo).toBe(false);
  });

  it('does so without a gap too, so the next edit does not make it look saved', async () => {
    const { server, store, game, edit } = open();
    server.refuses = 'fog true';
    await edit('fog', true);
    expect(store.getState()).toMatchObject({ doc: doc(), saved: 'saved', readOnly: false, canUndo: false });
    expect(game.shows).toEqual(doc());
    expect(toasts()).toEqual([REFUSED]);
    await edit('light', 'night');
    expect(store.getState().doc).toEqual(server.doc);
  });

  it('is one the server keeps failing on, so the edits behind it do not wait for ever', async () => {
    const { server, store, edit, postTransaction, saved, allSaved } = open();
    const answer = postTransaction.getMockImplementation()!;
    postTransaction.mockImplementation(async (body) =>
      body.label === 'fog true' ? { ok: false, kind: 'failure', status: 500, message: 'api 500' } : answer(body),
    );
    await edit('fog', true);
    await edit('light', 'night');
    await allSaved();
    expect(saved()).toEqual(['light night']);
    expect(store.getState().doc).toEqual(server.doc);
    expect(toasts()).toEqual([REFUSED]);
  });

  it.each([401, 403, 404])('takes the others with it when the server says %d', async (status) => {
    const { server, store, edit, saved, allSaved } = open();
    server.is = 'away';
    await edit('light', 'night');
    await edit('fog', true);
    server.is = status;
    await allSaved();
    expect(saved()).toEqual([]);
    expect(store.getState()).toMatchObject({ doc: doc(), canUndo: false });
    expect(toasts()).toEqual([REFUSED]);
  });

  it('gets an Undo behind it when the game refuses it, so the saved design is without it', async () => {
    const { server, store, game, edit, saved, allSaved } = open();
    server.is = 'away';
    await edit('light', 'night');
    await edit('size', 'huge');
    game.refused!('The cellar is too small', { ...doc(), globals: { light: 'night' } });
    await vi.waitFor(() => expect(store.getState().doc.globals).toEqual({ light: 'night' }));
    server.is = 'well';
    await allSaved();
    expect(saved()).toEqual(['light night', 'size huge', 'Undo size huge']);
    expect(server.doc.globals).toEqual({ light: 'night' });
    expect(store.getState().canUndo).toBe(true);
  });
});

describe('an answer that takes long', () => {
  it('lets the next edit be made, and is not asked for again', async () => {
    vi.useFakeTimers();
    const { store, edit, postTransaction, saved } = open();
    const save = postTransaction.getMockImplementation()!;
    let answer!: () => void;
    postTransaction.mockImplementationOnce(async (body) => {
      const result = await save(body);
      await new Promise<void>((resolve) => (answer = resolve));
      return result;
    });
    const first = edit('light', 'night');
    await vi.advanceTimersByTimeAsync(1_900);
    expect(store.getState().saved).toBe('saving');
    await vi.advanceTimersByTimeAsync(200);
    await first;
    await edit('fog', true);
    expect(store.getState()).toMatchObject({ saved: 'retrying', doc: { globals: { light: 'night', fog: true } } });
    expect(postTransaction).toHaveBeenCalledOnce();

    answer();
    await vi.advanceTimersByTimeAsync(10);
    expect(store.getState().saved).toBe('saved');
    expect(saved()).toEqual(['light night', 'fog true']);
    await store.getState().undo();
    await store.getState().undo();
    expect(store.getState().doc).toEqual(doc());
  });

  it('may come after the change itself, on the stream', async () => {
    const { server, store, edit, postTransaction, saved, allSaved } = open();
    const save = postTransaction.getMockImplementation()!;
    postTransaction.mockImplementationOnce(async (body) => {
      await save(body);
      store.getState().receive(server.log.at(-1)!);
      server.is = 'away';
      throw new Error('offline');
    });
    await edit('light', 'night');
    server.is = 'well';
    await allSaved();
    expect(postTransaction).toHaveBeenCalledOnce();
    expect(saved()).toEqual(['light night']);
    expect(store.getState().headRev).toBe(5);
  });

  it('is of no use once somebody else has saved before it', async () => {
    vi.useFakeTimers();
    const { store, edit, another, postTransaction, saved, server } = open();
    const save = postTransaction.getMockImplementation()!;
    let answer!: () => void;
    postTransaction.mockImplementationOnce(async (body) => {
      store.getState().receive(another('music', 'calm'));
      await new Promise<void>((resolve) => (answer = resolve));
      return save(body);
    });
    const first = edit('light', 'night');
    await vi.advanceTimersByTimeAsync(2_100);
    await first;
    await vi.advanceTimersByTimeAsync(50);
    answer();
    await vi.advanceTimersByTimeAsync(50);
    expect(saved()).toEqual(['other music', 'light night']);
    expect(store.getState()).toMatchObject({ saved: 'saved', doc: server.doc, headRev: 6 });
  });
});
