import { act, cleanup } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { readAway } from './away-pause';
import { fakeFrame, mount } from './away-pause.test-fixture';
import { rememberStored, storageKey, wentOnFrom } from './away-storage';

const run = (counter: number) => ({ saveSchemaVersion: 1, data: { counter } });

beforeEach(() => sessionStorage.clear());
afterEach(cleanup);

function playing(said: { inPlay?: boolean }, state = {}) {
  const fake = fakeFrame(said);
  const captureSave = vi.fn(() => Promise.resolve({ ...run(9), thumbnail: 'data:image/webp;base64,AA' }));
  Object.assign(fake.frame, { captureSave, state: () => ({ ...said, ...state }) });
  return { ...fake, captureSave };
}

/** What a browser sends for a reload: the question whether to leave, then the end of the page. */
async function reload() {
  await act(async () => {
    window.dispatchEvent(new Event('beforeunload'));
    await Promise.resolve();
  });
  act(() => void window.dispatchEvent(new Event('pagehide')));
}

it('notes the run as it is when the page is reloaded, not the last autosave', async () => {
  const { controller, write } = playing({ inPlay: true });
  mount({ frame: controller });
  write({ ...run(4), reason: 'interval' });
  await reload();
  expect(readAway('game', 'b1')?.save).toEqual(run(9));
});

it('leaves no note when the player stays after all', async () => {
  const { controller } = playing({ inPlay: true });
  mount({ frame: controller });
  await act(async () => {
    window.dispatchEvent(new Event('beforeunload'));
    await Promise.resolve();
  });
  expect(sessionStorage.length).toBe(0);
});

it('asks a game that does not say where it is only once it has saved', async () => {
  const { controller, captureSave, write } = playing({});
  mount({ frame: controller });
  window.dispatchEvent(new Event('beforeunload'));
  expect(captureSave).not.toHaveBeenCalled();
  write({ ...run(4), reason: 'interval' });
  window.dispatchEvent(new Event('beforeunload'));
  expect(captureSave).toHaveBeenCalledOnce();
});

it.each([
  ['a game on its menus', { inPlay: false }, {}, {}],
  ['a room', { inPlay: true }, {}, { solo: false }],
  ['a game whose save could not be restored', { inPlay: true }, { startupSaveError: 'x' }, {}],
  ['an imported game', { inPlay: true }, { manifest: { importedSave: {} } }, {}],
  ['play without saves', { inPlay: true }, {}, { captureSaves: false }],
])('does not ask %s', (_name, said, state, props) => {
  const { controller, captureSave, write } = playing(said, state);
  mount({ frame: controller, ...props });
  write({ ...run(4), reason: 'interval' });
  window.dispatchEvent(new Event('beforeunload'));
  expect(captureSave).not.toHaveBeenCalled();
});

it('remembers which stored save the run goes on from', () => {
  const { controller } = playing({ inPlay: true });
  const { result } = mount({ frame: controller });
  const key = storageKey('game');
  result.current.onSavePersisted(run(4));
  expect(wentOnFrom(key, run(4))).toBe(true);
  expect(wentOnFrom(key, run(5))).toBe(false);
  rememberStored(key, { saveSchemaVersion: 1, data: new Uint8Array([1]) });
  expect(wentOnFrom(key, run(4))).toBe(false);
});
