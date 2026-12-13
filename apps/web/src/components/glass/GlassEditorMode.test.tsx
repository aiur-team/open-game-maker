import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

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
