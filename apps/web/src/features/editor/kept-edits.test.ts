import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { dismissToast, notifyState } from '../../lib/notify/slice';
import { forgetUnsavedEdits, UNSAVED_EDITS } from '../../lib/unsaved-edits';
import { doc } from './session-test-fixtures';
import { open, REFUSED, toasts } from './unsent-edits-test-fixture';
import { CANNOT_SAVE, LAST_LOST, MOVED_AWAY } from './unsent-edits';

const BRANCH = 'game/main';
const asAccount = (userId: string) =>
  window.dispatchEvent(new CustomEvent('ogm:access-state', { detail: { userId, capability: 'creator' } }));
const onDevice = () => Object.keys(localStorage).filter((key) => key.startsWith(UNSAVED_EDITS));
const clearToasts = () => notifyState().toasts.forEach(({ id }) => dismissToast(id));
const never = () => new Promise<void>(() => undefined);
/** Whether the browser asks before the page goes. */
const asks = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));

beforeEach(() => asAccount('one'));
afterEach(() => {
  localStorage.clear();
  clearToasts();
  vi.restoreAllMocks();
});

/** A page that has made these edits while the server was away. It stands still from then on, as if it were gone. */
async function gone() {
  const editor = open({ branch: BRANCH, sleep: never });
  editor.server.is = 'away';
  await editor.edit('light', 'night');
  await editor.edit('fog', true);
  expect(toasts()).toEqual(['Not saved yet']);
  expect(asks()).toBe(false);
  clearToasts();
  editor.server.is = 'well';
  return editor;
}

describe('edits that waited when the page ended', () => {
  it('are saved by the next one in their order, and can be undone there', async () => {
    const { next, server } = await gone();
    const { store, saved, allSaved } = await next();
    expect(store.getState().doc.globals).toEqual({ light: 'night', fog: true });
    await allSaved();
    expect(saved()).toEqual(['light night', 'fog true']);
    expect(onDevice()).toEqual([]);
    await store.getState().undo();
    await store.getState().undo();
    expect(server.doc).toEqual(doc());
  });

  it('wait again when the server is still away, and survive that page too', async () => {
    const { next, server } = await gone();
    const second = await next();
    server.is = 'away';
    await second.later();
    expect(onDevice()).toHaveLength(1);
    second.active.now = false;
    server.is = 'well';
    const third = await second.next();
    await third.allSaved();
    expect(server.doc.globals).toEqual({ light: 'night', fog: true });
    expect(new Set(third.saved()).size).toBe(third.saved().length);
  });

  it('are not saved twice when only their answers got lost', async () => {
    const editor = open({ branch: BRANCH, sleep: never });
    editor.server.is = 'unheard';
    await editor.edit('light', 'night');
    editor.server.is = 'away';
    await editor.edit('fog', true);
    editor.server.is = 'well';
    const { saved, allSaved } = await editor.next();
    await allSaved();
    expect(saved()).toEqual(['light night', 'fog true']);
  });

  it('do not go on top of what somebody else has changed since', async () => {
    const { next, another, server } = await gone();
    another('light', 'day');
    another('music', 'calm');
    const { store, saved, allSaved } = await next();
    expect(toasts()).toContain(REFUSED);
    await allSaved();
    expect(saved()).toEqual(['other light', 'other music', 'fog true']);
    expect(server.doc.globals).toEqual({ light: 'day', music: 'calm', fog: true });
    expect(store.getState().doc).toEqual(server.doc);
    expect(onDevice()).toEqual([]);
  });

  it('wait for a page with the newest build', async () => {
    const { next, server } = await gone();
    const { buildId } = server;
    server.buildId = 'b_01BX5ZZKBKACTAV9WEVGEMMVRX';
    expect((await next()).left).toBeUndefined();
    expect(server.log).toEqual([]);
    server.buildId = buildId;
    const { saved, allSaved } = await next();
    await allSaved();
    expect(saved()).toEqual(['light night', 'fog true']);
  });

  it.each(['another account', 'another game', 'another version of the game'])('are not there for %s', async (whose) => {
    const { next, server } = await gone();
    if (whose === 'another account') asAccount('two');
    const branch = { 'another game': 'other/main', 'another version of the game': 'game/b_side' }[whose] ?? BRANCH;
    const { left, later } = await next(branch);
    await later();
    expect(left).toBeUndefined();
    expect(server.log).toEqual([]);
    asAccount('one');
    const { saved, allSaved } = await next();
    await allSaved();
    expect(saved()).toEqual(['light night', 'fog true']);
  });

  it('go from the device when the account signs out', async () => {
    const { next, store } = await gone();
    forgetUnsavedEdits();
    expect((await next()).left).toBeUndefined();
    // Nothing of a page that is still open comes back to it either.
    await store.getState().leave();
    expect(onDevice()).toEqual([]);
    expect(toasts()).toContain('Not saved');
  });
});

describe('edits that wait', () => {
  it('do not go on top of a change made between the answer that never came and the reload', async () => {
    const editor = open({ branch: BRANCH, sleep: never });
    let answer: () => void = () => undefined;
    editor.postTransaction.mockImplementationOnce(
      () => new Promise((_, lose) => (answer = () => lose(new Error('offline')))),
    );
    const edit = editor.edit('light', 'night');
    await vi.waitFor(() => expect(editor.postTransaction).toHaveBeenCalled());
    const theirs = editor.another('light', 'day');
    editor.store.getState().receive(theirs);
    await edit;
    answer();
    const { saved, later } = await editor.next();
    await later();
    expect(saved()).toEqual(['other light']);
    expect(toasts()).toContain(REFUSED);
  });

  it('stay when the editor closes, and it says that they are not saved yet', async () => {
    const { store, next } = await gone();
    await store.getState().leave();
    expect(toasts()).toEqual(['Not saved yet']);
    const { saved, allSaved } = await next();
    await allSaved();
    expect(saved()).toEqual(['light night', 'fog true']);
  });

  it('are still said to wait after the notice on the closed editor is gone', async () => {
    const { store, server, edit } = open({ branch: BRANCH, sleep: never });
    server.is = 'away';
    await edit('light', 'night');
    expect(notifyState().toasts).toMatchObject([{ text: 'Not saved yet', stays: true }]);
    await store.getState().leave();
    expect(toasts()).toEqual(['Not saved yet']);
    expect(notifyState().toasts[0]).not.toHaveProperty('stays');
  });

  it.each([
    ['the sign-in has run out', 401 as const],
    ['somebody else has taken over', 'taken' as const],
  ])('are not sent afterwards once %s', async (_why, how) => {
    const editor = open({ branch: BRANCH, sleep: never });
    editor.server.is = 'away';
    await editor.edit('light', 'night');
    expect(onDevice()).toHaveLength(1);
    void editor.store.getState().loseLease(how === 'taken' ? 'other-device' : undefined);
    await editor.later();
    expect(onDevice()).toEqual([]);
    expect(toasts()).toContain(`${how === 'taken' ? MOVED_AWAY : CANNOT_SAVE} ${LAST_LOST}`);
    editor.server.is = 'well';
    expect((await editor.next()).left).toBeUndefined();
    expect(editor.server.log).toEqual([]);
  });

  it('leave the device with the change that is refused', async () => {
    const editor = open({ branch: BRANCH });
    editor.server.refuses = 'light night';
    editor.server.is = 'away';
    await editor.edit('light', 'night');
    editor.server.is = 'well';
    await editor.allSaved();
    expect(toasts()).toEqual([REFUSED]);
    expect(onDevice()).toEqual([]);
  });

  it('are lost with the page when the device cannot keep them, so the browser asks', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    const editor = open({ branch: BRANCH, sleep: never });
    editor.server.is = 'away';
    await editor.edit('light', 'night');
    expect(asks()).toBe(true);
    clearToasts();
    await editor.store.getState().leave();
    expect(toasts()).toEqual(['Not saved']);
    expect(editor.store.getState().doc).toEqual(doc());
  });
});
