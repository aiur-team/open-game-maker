import { afterEach, describe, expect, it, vi } from 'vitest';

import { dismissToast, notifyState } from '../../lib/notify/slice';
import { doc } from './session-test-fixtures';
import { open, REFUSED, toasts } from './unsent-edits-test-fixture';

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
