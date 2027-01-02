import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { GameFrameController } from '../../features/editor/frame';
import { useReturnMenu } from './use-return-menu';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const named = { comeBack: { run: ['local'] } };
function open(manifest: object | undefined, shown: boolean, menuOpen = false) {
  const menuResume = vi.fn();
  const resume = vi.fn();
  const frame = { state: () => ({ manifest }), menuResume, resume } as unknown as GameFrameController;
  const hook = renderHook((now: boolean) => useReturnMenu({ frame, shown: now, menuOpen: now && menuOpen }), {
    initialProps: shown,
  });
  hook.result.current.opened();
  return { ...hook, menu: hook.result.current, menuResume, resume };
}

it('lets a game go on that asks for the menu the player just closed, and only then', () => {
  const { menu, menuResume, resume } = open(named, true);
  menu.closed();
  expect(resume).not.toHaveBeenCalled(); // The pause menu itself lets go.
  vi.advanceTimersByTime(500);
  expect(menu.repeats()).toBe(true);
  expect(menuResume).toHaveBeenCalledOnce();
  // The next one is a pause of its own, however soon.
  expect(menu.repeats()).toBe(false);
  const late = open(named, true).menu;
  late.closed();
  vi.advanceTimersByTime(1_100);
  expect(late.repeats()).toBe(false);
});

it('counts a Resume made while the game loads from the moment it shows', () => {
  const { menu, rerender, resume } = open(undefined, false);
  menu.closed();
  expect(resume).toHaveBeenCalledOnce();
  vi.advanceTimersByTime(5_000);
  rerender(true);
  vi.advanceTimersByTime(500);
  expect(menu.repeats()).toBe(true);
});

it('says nothing while another menu is open', () => {
  const { menu, menuResume } = open(named, true, true);
  menu.closed();
  expect(menu.repeats()).toBe(false);
  expect(menuResume).not.toHaveBeenCalled();
});

it('forgets that menu once the game leaves the screen', () => {
  const { menu, rerender } = open(named, true);
  menu.closed();
  rerender(false);
  expect(menu.repeats()).toBe(false);
});

it('leaves a game alone that names no run, and every menu after that one', () => {
  const other = open({}, true);
  other.menu.closed();
  expect(other.menu.repeats()).toBe(false);
  const { menu } = open(named, true);
  menu.closed();
  menu.closed();
  expect(menu.repeats()).toBe(false);
});
