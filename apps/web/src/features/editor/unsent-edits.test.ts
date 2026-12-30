import { afterEach, describe, expect, it, vi } from 'vitest';

import { dismissToast, notifyState } from '../../lib/notify/slice';
import type { LeaseResult } from './api';
import { doc } from './session-test-fixtures';
import { open, OWN_LEASE, REFUSED, toasts } from './unsent-edits-test-fixture';
import { LAST_LOST, MOVED_AWAY } from './unsent-edits';

/** The browser asks in its own words. */
const asksBeforeReload = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));

afterEach(() => {
  for (const toast of notifyState().toasts) dismissToast(toast.id);
});

it('says so when Revert gets no answer, and the editor stays usable', async () => {
  const { server, store, edit, saved } = open();
  server.is = 'away';
  await store.getState().resetInstances({ groups: [], resets: [] });
  expect(store.getState()).toMatchObject({ saved: 'saved', readOnly: false, doc: doc() });
  expect(toasts()).toEqual([REFUSED]);
  server.is = 'well';
  await edit('light', 'night');
  expect(saved()).toEqual(['light night']);
});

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
    expect(asksBeforeReload()).toBe(true);

    server.is = 'well';
    await allSaved();
    expect(saved()).toEqual(['light cave', 'light night', 'fog true', 'light warm']);
    expect(server.doc).toEqual(store.getState().doc);
    expect(store.getState()).toMatchObject({ headRev: 8, error: undefined });
    expect(toasts()).toEqual([]);
    expect(asksBeforeReload()).toBe(false);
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

  it('are not saved twice when only the answer got lost, and can be undone', async () => {
    const { server, store, edit, saved, allSaved } = open();
    server.is = 'unheard';
    await edit('light', 'night');
    server.is = 'away';
    await edit('fog', true);
    server.is = 'well';
    await allSaved();
    expect(saved()).toEqual(['light night', 'fog true']);
    expect(store.getState().headRev).toBe(6);
    await store.getState().undo();
    await store.getState().undo();
    expect(server.doc).toEqual(doc());
    expect(saved().slice(2)).toEqual(['Undo fog true', 'Undo light night']);
  });

  it('are made again on what another tab has saved meanwhile, except where that changed the same', async () => {
    const { server, store, edit, another, saved, allSaved } = open();
    server.is = 'away';
    await edit('light', 'night');
    await edit('fog', true);
    another('light', 'cave');
    another('music', 'calm');
    server.is = 'well';
    await allSaved();
    expect(toasts()).toContain(REFUSED);
    expect(saved()).toEqual(['other light', 'other music', 'fog true']);
    expect(server.doc.globals).toEqual({ light: 'cave', music: 'calm', fog: true });
    expect(store.getState().doc).toEqual(server.doc);

    await store.getState().undo();
    expect(server.doc.globals).toEqual({ light: 'cave', music: 'calm' });
  });

  it.each([true, false])(
    'are not saved twice when another tab has saved after the lost answer (old: %s)',
    async (old) => {
      const { server, store, edit, another, saved, allSaved } = open({ old });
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
    },
  );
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
    expect(toasts()).toEqual([`${MOVED_AWAY} ${LAST_LOST}`]);
  });

  it('the editor closes are lost, but not without a word, also while a post hangs', async () => {
    const { server, store, active, edit, postTransaction } = open();
    server.is = 'away';
    await edit('light', 'night');
    postTransaction.mockClear().mockReturnValue(new Promise(() => undefined));
    await vi.waitFor(() => expect(postTransaction).toHaveBeenCalled());
    active.now = false;
    store.getState().leave();
    expect(toasts()).toEqual(['Not saved']);
    expect(asksBeforeReload()).toBe(false);
    // The game that is played next starts with this design.
    expect(store.getState()).toMatchObject({ doc: doc(), saved: 'saved', headRev: 4 });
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

  it('take an edit back too when only its answer got lost', async () => {
    const { server, store, edit, postTransaction, saved, allSaved } = open();
    await edit('light', 'cave');
    server.is = 'unheard';
    await edit('light', 'night');
    server.is = 'away';
    await store.getState().undo();
    server.is = 'well';
    await allSaved();
    expect(saved()).toEqual(['light cave', 'light night', 'Undo light night']);
    expect(server.doc.globals).toEqual({ light: 'cave' });
    // The next build makes the design again from the commands.
    const undone = { op: 'set', control: 'light', targets: 'global', value: 'cave' };
    expect(postTransaction.mock.calls.at(-1)![0].commands).toEqual([undone]);
  });

  it('take it back also when the stream brings the edit between two tries', async () => {
    const editor = open({
      sleep: async () => {
        if (editor.server.is === 'well') editor.store.getState().receive(editor.server.log[0]!);
        await new Promise((resolve) => setTimeout(resolve, 1));
      },
    });
    const { server, store, edit, saved, allSaved } = editor;
    server.is = 'unheard';
    await edit('light', 'night');
    server.is = 'away';
    await store.getState().undo();
    server.is = 'well';
    await allSaved();
    expect(saved()).toEqual(['light night', 'Undo light night']);
    expect(store.getState().doc).toEqual(server.doc);
    expect(toasts()).toEqual([]);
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

  it.each<LeaseResult>([
    { ok: false, kind: 'failure', status: 500, message: 'api 500' },
    { ok: true, lease: { token: OWN_LEASE, expiresAt: '2026-12-22T19:00:00Z' } },
  ])('is none when the server cannot write or cannot read anything: %o', async (lease) => {
    const { server, store, edit, postTransaction, saved, allSaved } = open({ renewLease: async () => lease });
    server.is = 500;
    await edit('light', 'night');
    await vi.waitFor(() => expect(postTransaction.mock.calls.length).toBeGreaterThan(20));
    expect(store.getState()).toMatchObject({ saved: 'retrying', doc: { globals: { light: 'night' } } });
    server.is = 'well';
    await allSaved();
    expect(saved()).toEqual(['light night']);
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
