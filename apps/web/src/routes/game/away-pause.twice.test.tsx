import { act, cleanup } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { readAway } from './away-pause';
import { leavesAgain } from './away-storage';
import { fakeFrame, mount, setVisibility } from './away-pause.test-fixture';

beforeEach(() => sessionStorage.clear());

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(document, 'visibilityState');
});

describe('a tab the browser closes again before the player is back (#5337)', () => {
  const left = Date.now() - 4 * 60_000;
  const save = { saveSchemaVersion: 1, data: { counter: 7 } };
  const note = (kept?: typeof save) =>
    sessionStorage.setItem('ogm.away.game', JSON.stringify({ buildId: 'b1', save: kept, at: left }));

  it.each([
    ['with the save', save],
    ['without a save', undefined],
  ])('still knows, %s, that the player was in play and when they left', (_name, kept) => {
    note(kept);
    setVisibility('hidden');
    // A game just loaded says nothing yet, and writes a save of its own.
    const again = fakeFrame({});
    const { result } = mount({ frame: again.controller });
    again.write({ saveSchemaVersion: 1, data: { counter: 0 } });
    act(() => result.current.onSavePersisted(save, true));
    act(() => window.dispatchEvent(new Event('pagehide')));
    expect(readAway('game', 'b1')).toMatchObject({ at: left });
    expect(readAway('game', 'b1')).not.toHaveProperty('inPlay');
  });

  it('opens under the pause menu, and stays there when the player comes back', () => {
    note(save);
    setVisibility('hidden');
    const { frame, controller } = fakeFrame({});
    const { openMenu } = mount({ frame: controller });
    act(() => setVisibility('visible'));
    expect(openMenu).toHaveBeenCalled();
    expect(frame.resume).not.toHaveBeenCalled();
    expect(readAway('game', 'b1')).toMatchObject({ save });
  });

  it('counts anew from the next time the player leaves the pause menu', () => {
    note(save);
    setVisibility('hidden');
    mount({ frame: fakeFrame({}).controller });
    act(() => setVisibility('visible'));
    act(() => setVisibility('hidden'));
    const again = readAway('game', 'b1');
    expect(again!.at).toBeGreaterThan(left);
    expect(again).not.toHaveProperty('inPlay');
  });

  it('asks the game again once the player went on', () => {
    note(save);
    setVisibility('hidden');
    const { frame, controller, said } = fakeFrame({});
    const { rerender, initial, openMenu } = mount({ frame: controller, menuOpen: true });
    act(() => setVisibility('visible'));
    rerender({ ...initial, menuOpen: false });
    openMenu.mockClear();
    said.inPlay = false;
    act(() => setVisibility('hidden'));
    expect(readAway('game', 'b1')).toMatchObject({ inPlay: false });
    act(() => setVisibility('visible'));
    expect(openMenu).not.toHaveBeenCalled();
    expect(frame.resume).toHaveBeenCalled();
  });

  it('counts from now when the player saw the page load before they left', () => {
    note(save);
    setVisibility('visible');
    const { rerender, initial } = mount({ frame: undefined });
    setVisibility('hidden');
    rerender({ ...initial, frame: fakeFrame({}).controller });
    act(() => window.dispatchEvent(new Event('pagehide')));
    expect(readAway('game', 'b1')!.at).toBeGreaterThan(left);
  });

  it.each([true, false])('still knows it after Try again, with the pause menu open: %s', (menuOpen) => {
    note();
    const { rerender, initial, openMenu } = mount({ frame: fakeFrame({}).controller, menuOpen: true });
    rerender({ ...initial, menuOpen });
    openMenu.mockClear();
    // What Try again does, before the next frame comes.
    note();
    leavesAgain.add('ogm.away.game');
    rerender({ ...initial, menuOpen, frame: undefined });
    const next = fakeFrame({});
    rerender({ ...initial, menuOpen, frame: next.controller });
    expect(openMenu).toHaveBeenCalled();
    expect(next.frame.pause).toHaveBeenCalled();
    act(() => setVisibility('hidden'));
    expect(readAway('game', 'b1')).not.toHaveProperty('inPlay');
    expect(leavesAgain.size).toBe(0);
  });
});
