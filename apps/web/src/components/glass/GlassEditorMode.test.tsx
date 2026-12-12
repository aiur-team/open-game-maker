import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { setFocus } from '@noriginmedia/norigin-spatial-navigation';
import { afterEach, expect, it, vi } from 'vitest';

import { FocusZone, initFocus, startGamepadPoller } from '../../lib/input';
import { GlassEditorMode } from './GlassEditorMode';

afterEach(() => vi.unstubAllGlobals());

it('selects the other mode and prevents changes while disabled', () => {
  const changeMode = vi.fn();
  const { rerender } = render(<GlassEditorMode mode="edit" onModeChange={changeMode} />);
  const controls = within(screen.getByRole('group', { name: 'Mode' }));
  const play = controls.getByRole('button', { name: 'Play' });
  const edit = controls.getByRole('button', { name: 'Edit' });

  expect(edit).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(edit);
  fireEvent.click(play);
  expect(changeMode).toHaveBeenCalledExactlyOnceWith('play');

  rerender(<GlassEditorMode mode="play" onModeChange={changeMode} disabled />);
  expect(play).toHaveAttribute('aria-pressed', 'true');
  expect(edit).toBeDisabled();
  fireEvent.click(edit);
  expect(changeMode).toHaveBeenCalledOnce();
});

it('offers one action in compact landscape and updates when the viewport rotates', () => {
  const viewport = Object.assign(new EventTarget(), { matches: true });
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => viewport),
  );
  const changeMode = vi.fn();
  const { rerender } = render(<GlassEditorMode mode="edit" onModeChange={changeMode} />);

  const controls = within(screen.getByRole('group', { name: 'Mode' }));
  expect(controls.getAllByRole('button')).toHaveLength(1);
  fireEvent.click(controls.getByRole('button', { name: 'Play' }));
  expect(changeMode).toHaveBeenCalledExactlyOnceWith('play');

  rerender(<GlassEditorMode mode="play" onModeChange={changeMode} />);
  const edit = controls.getByRole('button', { name: 'Edit' });
  fireEvent.click(edit);
  expect(changeMode).toHaveBeenLastCalledWith('edit');

  act(() => {
    viewport.matches = false;
    viewport.dispatchEvent(new Event('change'));
  });
  expect(within(screen.getByRole('group', { name: 'Mode' })).getAllByRole('button')).toHaveLength(2);
});

it('switches modes with Enter on a keyboard-focused segment', () => {
  initFocus();
  const changeMode = vi.fn();
  render(<GlassEditorMode mode="play" onModeChange={changeMode} />);
  const edit = screen.getByRole('button', { name: 'Edit' });
  edit.focus();

  fireEvent.keyDown(edit, { key: 'Enter', code: 'Enter', keyCode: 13 });

  expect(changeMode).toHaveBeenCalledExactlyOnceWith('edit');
});

it('switches modes with controller A on the spatially focused compact action', () => {
  initFocus();
  vi.stubGlobal('matchMedia', () => Object.assign(new EventTarget(), { matches: true }));
  vi.stubGlobal('navigator', {
    getGamepads: () => [{ index: 0, axes: [], buttons: [{ pressed: true, value: 1 }] }],
  });
  let tick!: FrameRequestCallback;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    tick = callback;
    return 1;
  });
  const changeMode = vi.fn();
  render(
    <FocusZone id="test-mode">
      <GlassEditorMode mode="edit" onModeChange={changeMode} />
    </FocusZone>,
  );
  act(() => setFocus('test-mode'));
  expect(screen.getByRole('button', { name: 'Play' })).toHaveFocus();

  const stop = startGamepadPoller();
  try {
    act(() => tick(0));
    expect(changeMode).toHaveBeenCalledExactlyOnceWith('play');
  } finally {
    stop();
  }
});
