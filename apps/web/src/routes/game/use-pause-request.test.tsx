import { renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { usePauseRequest } from './use-pause-request';

const setUp = (plays: boolean) => {
  const openMenu = vi.fn();
  const resume = vi.fn();
  const [menuOpen, roomPaused] = [{ current: false }, { current: false }];
  const frame = { current: { menuResume: resume } };
  const hook = renderHook(
    (props: { plays: boolean }) => usePauseRequest(props.plays, menuOpen, roomPaused, openMenu, frame),
    { initialProps: { plays } },
  );
  return { hook, openMenu, resume, menuOpen };
};

it('opens the menu for a game that asks while it plays', () => {
  const { hook, openMenu, resume, menuOpen } = setUp(true);
  hook.result.current('more');
  expect(openMenu).toHaveBeenCalledExactlyOnceWith(true, 'more');
  expect(menuOpen.current).toBe(true);
  hook.rerender({ plays: false });
  hook.rerender({ plays: true });
  expect(resume, 'closing the menu resumes it').not.toHaveBeenCalled();
});

it('opens none over the editor, and lets the game that waits for it go on at the next play, once', () => {
  const { hook, openMenu, resume } = setUp(false);
  hook.result.current();
  expect(resume).not.toHaveBeenCalled();
  hook.rerender({ plays: true });
  expect(resume).toHaveBeenCalledOnce();
  hook.rerender({ plays: false });
  hook.rerender({ plays: true });
  expect(resume).toHaveBeenCalledOnce();
  expect(openMenu).not.toHaveBeenCalled();
});
