import { afterEach, describe, expect, it, vi } from 'vitest';

import { dismissToast, notifyState } from '../../lib/notify/slice';
import { doc } from './session-test-fixtures';
import { open, REFUSED, toasts } from './unsent-edits-test-fixture';
import { LAST_LOST, MOVED_AWAY } from './unsent-edits';

afterEach(() => {
  vi.useRealTimers();
  for (const toast of notifyState().toasts) dismissToast(toast.id);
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

  it.each(['comes', 'gets lost'])('leaves the newest revision when it %s after a newer change', async (answer) => {
    const { server, store, edit, another, postTransaction, allSaved } = open();
    const save = postTransaction.getMockImplementation()!;
    postTransaction.mockImplementationOnce(async (body) => {
      const result = await save(body);
      store.getState().receive(server.log.at(-1)!);
      store.getState().receive(another('music', 'calm'));
      if (answer === 'gets lost') throw new Error('offline');
      return result;
    });
    await edit('light', 'night');
    await allSaved();
    store.getState().receive(another('fog', true));
    expect(store.getState()).toMatchObject({ headRev: 7, saved: 'saved', doc: server.doc });
  });
});

describe('a tab that another one has taken over from', () => {
  it('shows what that one saves, also while its own last save has no answer', async () => {
    vi.useFakeTimers();
    const { server, store, game, edit, another, postTransaction } = open();
    postTransaction.mockReturnValueOnce(new Promise(() => undefined));
    void edit('light', 'night');
    await vi.advanceTimersByTimeAsync(2_100);
    await store.getState().loseLease('other-session');
    expect(toasts()).toEqual([`${MOVED_AWAY} ${LAST_LOST}`]);
    for (const light of ['night', 'cave']) {
      store.getState().receive(another('light', light));
      expect(store.getState()).toMatchObject({ saved: 'read-only', headRev: server.rev, doc: server.doc });
      expect(game.shows).toEqual(server.doc);
    }
  });

  it.each([false, true])(
    'shows it also when that one saves while this one reads the design (behind: %s)',
    async (behind) => {
      const { server, store, edit, another } = open();
      if (behind) {
        server.is = 'away';
        await edit('light', 'night');
        store.getState().receive(another('fog', true));
        server.is = 'well';
      }
      const lost = store.getState().loseLease('other-session');
      store.getState().receive(another('light', 'cave'));
      await lost;
      expect(store.getState()).toMatchObject({ saved: 'read-only', headRev: server.rev, doc: server.doc });
    },
  );

  it.each(['in line', 'just made'])('shows it once the server answers again, with a change %s', async (change) => {
    const { server, store, game, edit, another, later } = open();
    server.is = 'away';
    if (change === 'in line') await edit('light', 'night');
    else void edit('light', 'night');
    store.getState().receive(another('fog', true));
    void store.getState().loseLease('other-session');
    await later();
    store.getState().receive(another('music', 'calm'));
    await later();
    expect(toasts()).toEqual([`${MOVED_AWAY} ${LAST_LOST}`]);

    server.is = 'well';
    await vi.waitFor(() => expect(store.getState().headRev).toBe(6));
    expect(server.doc.globals).toEqual({ fog: true, music: 'calm' });
    for (const light of ['cave', 'day']) {
      expect(store.getState()).toMatchObject({ saved: 'read-only', headRev: server.rev, doc: server.doc });
      expect(game.shows).toEqual(server.doc);
      store.getState().receive(another('light', light));
    }
  });

  it('says it once, and keeps saying it until Reload', async () => {
    const { store } = open();
    await store.getState().loseLease('other-session');
    await store.getState().loseLease('other-session');
    expect(notifyState().toasts).toEqual([expect.objectContaining({ text: MOVED_AWAY, stays: true })]);
    expect(notifyState().toasts[0]?.choices?.map(({ label }) => label)).toEqual(['Reload']);
  });

  it('stops asking for it when the editor closes', async () => {
    const { active, server, store, later } = open();
    server.is = 'away';
    const lost = store.getState().loseLease('other-session');
    await later();
    active.now = false;
    store.getState().leave();
    await lost;
    expect(store.getState()).toMatchObject({ saved: 'read-only', headRev: 4 });
  });

  it.each([
    ['only that editing moved away when its change is saved', false],
    ['that the change behind it is lost', true],
  ])('says %s', async (_, another) => {
    const { server, store, edit, postTransaction, saved } = open();
    const save = postTransaction.getMockImplementation()!;
    postTransaction.mockImplementation(async (body) => {
      await save(body);
      store.getState().receive(server.log.at(-1)!);
      return new Promise(() => undefined);
    });
    void edit('light', 'night');
    if (another) void edit('fog', true);
    await vi.waitFor(() => expect(store.getState().headRev).toBe(5));
    await store.getState().loseLease('other-session');
    expect(saved()).toEqual(['light night']);
    expect(toasts()).toEqual([another ? `${MOVED_AWAY} ${LAST_LOST}` : MOVED_AWAY]);
    expect(store.getState().doc).toEqual(server.doc);
  });
});

describe('a design that was read before somebody else’s last change', () => {
  it('does not take that change off the screen after an Undo that came too late', async () => {
    const { server, store, edit, another } = open();
    await edit('light', 'night');
    const first = another('fog', true);
    server.meanwhile = () => {
      store.getState().receive(first);
      store.getState().receive(another('music', 'calm'));
    };
    await store.getState().undo();
    expect(server.doc.globals).toEqual({ light: 'night', fog: true, music: 'calm' });
    expect(store.getState()).toMatchObject({ saved: 'saved', headRev: 7, doc: server.doc });
  });

  it('does not take it off the screen when the end of editing is heard of twice', async () => {
    const { server, store, another } = open();
    server.meanwhile = async () => {
      const theirs = another('light', 'cave');
      await store.getState().loseLease('other-session');
      store.getState().receive(theirs);
    };
    await store.getState().loseLease('other-session');
    expect(store.getState()).toMatchObject({ saved: 'read-only', headRev: 5, doc: server.doc });
  });
});

describe('an answer that gets lost after the stream has brought the change', () => {
  async function streamFirst() {
    const editor = open();
    const { server, store, edit, postTransaction } = editor;
    const save = postTransaction.getMockImplementation()!;
    postTransaction.mockImplementationOnce(async (body) => {
      await save(body);
      store.getState().receive(server.log.at(-1)!);
      server.is = 'away';
      throw new Error('offline');
    });
    await edit('light', 'night');
    return editor;
  }

  it('is asked for again, as only the answer says how to undo it', async () => {
    const { server, store, saved, allSaved } = await streamFirst();
    server.is = 'well';
    await allSaved();
    expect(saved()).toEqual(['light night']);
    expect(store.getState()).toMatchObject({ headRev: 5, canUndo: true });
    await store.getState().undo();
    expect(server.doc).toEqual(doc());
  });

  it('holds nothing up when the server fails on it', async () => {
    const { server, store, edit, postTransaction, saved, allSaved } = await streamFirst();
    const answer = postTransaction.getMockImplementation()!;
    postTransaction.mockImplementation(async (body) =>
      body.baseRev === 4 ? { ok: false, kind: 'failure', status: 500, message: 'api 500' } : answer(body),
    );
    server.is = 'well';
    await edit('fog', true);
    await allSaved();
    expect(saved()).toEqual(['light night', 'fog true']);
    expect(store.getState().doc).toEqual(server.doc);
  });

  it('is not missed when the editor closes, as the change is saved', async () => {
    const { server, store } = await streamFirst();
    store.getState().leave();
    expect(toasts()).toEqual([]);
    expect(store.getState()).toMatchObject({ doc: server.doc, saved: 'saved', headRev: 5 });
  });
});

describe('an asset picked before the answer', () => {
  it('goes after the edit', async () => {
    vi.useFakeTimers();
    const { server, edit, postTransaction, saved } = open();
    const save = postTransaction.getMockImplementation()!;
    let answer!: () => void;
    postTransaction.mockImplementationOnce(async (body) => {
      await new Promise<void>((resolve) => (answer = resolve));
      return save(body);
    });
    void edit('light', 'night');
    await vi.advanceTimersByTimeAsync(2_100);
    void edit('music', { id: 't1:music/track@1.0' });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(postTransaction).toHaveBeenCalledOnce();
    answer();
    await vi.advanceTimersByTimeAsync(10);
    expect(saved()).toHaveLength(2);
    expect(server.doc.globals).toEqual({ light: 'night', music: { id: 't1:music/track@1.0' } });
    expect(toasts()).toEqual([]);
  });

  it('is refused when somebody else has changed the design since, and editing goes on', async () => {
    vi.useFakeTimers();
    const { server, store, edit, another, postTransaction, saved } = open();
    const save = postTransaction.getMockImplementation()!;
    let answer!: () => void;
    postTransaction.mockImplementationOnce(async (body) => {
      const result = await save(body);
      await new Promise<void>((resolve) => (answer = resolve));
      return result;
    });
    void edit('light', 'night');
    await vi.advanceTimersByTimeAsync(2_100);
    void edit('music', { id: 't1:music/track@1.0' });
    store.getState().receive(server.log[0]!);
    store.getState().receive(another('fog', true));
    answer();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(toasts()).toEqual([REFUSED]);
    expect(store.getState()).toMatchObject({ readOnly: false, saved: 'saved', doc: server.doc });
    void edit('light', 'day');
    await vi.advanceTimersByTimeAsync(10);
    expect(saved()).toEqual(['light night', 'other fog', 'light day']);
  });
});
