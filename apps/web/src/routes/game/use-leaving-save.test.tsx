import { act, cleanup } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { readAway } from './away-pause';
import { fakeFrame, mount } from './away-pause.test-fixture';
import { wentOnFrom } from './away-storage';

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

it.each([
  ['a game on its menus', { inPlay: false }, {}, {}],
  ['a game that does not say where it is', {}, {}, {}],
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

it('notes which stored save the run goes on from, also through a second reload', async () => {
  const { controller } = playing({ inPlay: true });
  const first = mount({ frame: controller });
  first.result.current.onSavePersisted(run(4));
  await reload();
  expect(wentOnFrom(readAway('game', 'b1')!, run(4))).toBe(true);
  expect(wentOnFrom(readAway('game', 'b1')!, run(5))).toBe(false);

  /* The next page starts from that note, and is gone again before the game could answer. */
  const note = sessionStorage.getItem('ogm.away.game')!;
  first.unmount();
  sessionStorage.setItem('ogm.away.game', note);
  mount({ frame: playing({ inPlay: true }).controller });
  act(() => void window.dispatchEvent(new Event('pagehide')));
  expect(readAway('game', 'b1')?.save).toEqual(run(9));
  expect(wentOnFrom(readAway('game', 'b1')!, run(4))).toBe(true);
});

it('never lets an older autosave pass for the successor of a newer stored save', () => {
  const { controller, write } = playing({ inPlay: true });
  const { result } = mount({ frame: controller });
  write({ ...run(6), reason: 'interval' });
  result.current.onSavePersisted(run(8));
  act(() => void window.dispatchEvent(new Event('pagehide')));
  const away = readAway('game', 'b1')!;
  expect(away.save).toEqual(run(6));
  expect(wentOnFrom(away, run(8))).toBe(false);
});

/** The browser asks whether to leave, and the game answers with its save. */
const askToLeave = () =>
  act(async () => {
    window.dispatchEvent(new Event('beforeunload'));
    await Promise.resolve();
  });

it.each([
  ['asked once', 1],
  ['asked again after staying', 2],
])('goes on from the last autosave also when that is stored only after the question, %s', async (_name, times) => {
  const { controller, write } = playing({ inPlay: true });
  const { result } = mount({ frame: controller });
  result.current.onSavePersisted(run(4));
  write({ ...run(8), reason: 'interval' });
  for (let asked = 0; asked < times; asked += 1) await askToLeave();
  result.current.onSavePersisted(run(8));
  act(() => void window.dispatchEvent(new Event('pagehide')));
  expect(readAway('game', 'b1')?.save).toEqual(run(9));
  expect(wentOnFrom(readAway('game', 'b1')!, run(8))).toBe(true);
});

it('does not follow a save that the game sent after the question', async () => {
  const { controller, write } = playing({ inPlay: true });
  const { result } = mount({ frame: controller });
  write({ ...run(4), reason: 'interval' });
  result.current.onSavePersisted(run(4));
  await askToLeave();
  result.current.onSavePersisted(run(12));
  act(() => void window.dispatchEvent(new Event('pagehide')));
  expect(wentOnFrom(readAway('game', 'b1')!, run(12))).toBe(false);
});

it('goes on from the save that the player chose, before the game saved again', async () => {
  const { controller } = playing({ inPlay: true });
  const { result } = mount({ frame: controller });
  result.current.resetAway(run(3));
  await reload();
  expect(wentOnFrom(readAway('game', 'b1')!, run(3))).toBe(true);
});
