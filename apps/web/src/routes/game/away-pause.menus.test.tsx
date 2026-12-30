import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { readAway, useEarlyAwayHold } from './away-pause';
import { fakeFrame, mount, setVisibility } from './away-pause.test-fixture';

beforeEach(() => sessionStorage.clear());

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(document, 'visibilityState');
});

describe('leaving from the title or menus of the game (#3985)', () => {
  it('finds the game as it was, without the pause menu', () => {
    const { frame, said, controller, write } = fakeFrame();
    const hold = { current: false };
    const early = vi.fn();
    renderHook(() => useEarlyAwayHold(true, 'game', hold, early, undefined, controller));
    const { openMenu } = mount({ frame: controller });
    said.inPlay = false;

    act(() => setVisibility('hidden'));
    write({ saveSchemaVersion: 1, data: { coins: 3 }, reason: 'hidden' });
    act(() => window.dispatchEvent(new Event('pagehide')));
    expect(frame.pause).toHaveBeenCalled();
    expect(frame.resume).not.toHaveBeenCalled();
    act(() => setVisibility('visible'));

    expect(frame.resume).toHaveBeenCalledOnce();
    expect(openMenu).not.toHaveBeenCalled();
    expect(early).not.toHaveBeenCalled();
    expect(hold.current).toBe(false);
    expect(sessionStorage.getItem('ogm.away.game')).toBeNull();
  });

  it('pauses as soon as the game says that play has begun', () => {
    const { frame, said, controller } = fakeFrame();
    const { openMenu } = mount({ frame: controller });
    said.inPlay = false;
    act(() => setVisibility('hidden'));
    act(() => setVisibility('visible'));
    frame.resume.mockClear();
    said.inPlay = true;
    act(() => setVisibility('hidden'));
    act(() => setVisibility('visible'));
    expect(openMenu).toHaveBeenCalledOnce();
    expect(frame.resume).not.toHaveBeenCalled();
  });

  it('keeps the game still on return while a menu of the app is open', () => {
    const { frame, said, controller } = fakeFrame();
    mount({ frame: controller, mayResume: () => false });
    said.inPlay = false;
    act(() => setVisibility('hidden'));
    act(() => setVisibility('visible'));
    expect(frame.resume).not.toHaveBeenCalled();
  });

  it('starts without the pause menu when the browser dropped the tab meanwhile, and keeps the save', () => {
    const left = fakeFrame();
    left.said.inPlay = false;
    mount({ frame: left.controller });
    left.write({ saveSchemaVersion: 1, data: { coins: 3 } });
    act(() => setVisibility('hidden'));
    expect(readAway('game', 'b1')).toMatchObject({ inPlay: false, save: { data: { coins: 3 } } });
    Reflect.deleteProperty(document, 'visibilityState');

    const { frame, controller } = fakeFrame();
    const { openMenu } = mount({ frame: controller });
    expect(openMenu).not.toHaveBeenCalled();
    expect(frame.pause).not.toHaveBeenCalled();
  });

  it('leaves a room to its own rules', () => {
    const { said, controller } = fakeFrame();
    said.inPlay = false;
    const requestRoomPause = vi.fn();
    const { openMenu } = mount({ frame: controller, solo: false, requestRoomPause });
    act(() => setVisibility('hidden'));
    expect(requestRoomPause).toHaveBeenCalledOnce();
    expect(openMenu).toHaveBeenCalledOnce();
  });
});

describe('a game that never says whether it is in play (#4945)', () => {
  it('counts as in menus: no pause menu on return, and the game goes on', () => {
    const { frame, controller } = fakeFrame({});
    const hold = { current: false };
    const early = vi.fn();
    renderHook(() => useEarlyAwayHold(true, 'game', hold, early, undefined, controller, true));
    const { openMenu } = mount({ frame: controller });
    act(() => setVisibility('hidden'));
    act(() => window.dispatchEvent(new Event('pagehide')));
    act(() => setVisibility('visible'));
    expect(openMenu).not.toHaveBeenCalled();
    expect(early).not.toHaveBeenCalled();
    expect(frame.resume).toHaveBeenCalledOnce();
  });

  it('keeps its save for a reload, which starts without the pause menu', () => {
    const left = fakeFrame({});
    mount({ frame: left.controller });
    left.write({ saveSchemaVersion: 1, data: { coins: 3 } });
    act(() => setVisibility('hidden'));
    expect(readAway('game', 'b1')).toMatchObject({ inPlay: false, save: { data: { coins: 3 } } });
    Reflect.deleteProperty(document, 'visibilityState');

    const { frame, controller } = fakeFrame({});
    const { openMenu } = mount({ frame: controller });
    expect(openMenu).not.toHaveBeenCalled();
    expect(frame.pause).not.toHaveBeenCalled();
  });

  it('leaves a game that says it is in play its pause menu after switching apps', () => {
    const { frame, controller } = fakeFrame({ inPlay: true });
    const hold = { current: false };
    renderHook(() => useEarlyAwayHold(true, 'game', hold, vi.fn(), undefined, controller, true));
    const { openMenu } = mount({ frame: controller });
    act(() => setVisibility('hidden'));
    act(() => setVisibility('visible'));
    expect(frame.pause).toHaveBeenCalled();
    expect(openMenu).toHaveBeenCalled();
    expect(frame.resume).not.toHaveBeenCalled();
  });

  it('in a room, still pauses by the room rules', () => {
    const { controller } = fakeFrame({});
    const requestRoomPause = vi.fn();
    const hold = { current: false };
    const early = vi.fn();
    renderHook(() => useEarlyAwayHold(true, '', hold, early, undefined, undefined, false));
    const { openMenu } = mount({ frame: controller, solo: false, requestRoomPause });
    act(() => setVisibility('hidden'));
    expect(requestRoomPause).toHaveBeenCalledOnce();
    expect(openMenu).toHaveBeenCalledOnce();
    expect(early).toHaveBeenCalled();
  });
});
