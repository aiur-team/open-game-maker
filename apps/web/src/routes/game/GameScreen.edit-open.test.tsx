import { fireEvent, screen, waitFor } from '@testing-library/react';
import { expect, it } from 'vitest';

import { host, renderGame } from './GameScreen.test.fixture';

/* Kevin 2026-12-17: the editor opens with Edit pressed, as on board EditorUiLibrary.dc.html (replaces #2521's Play-on-open). */
it('opens the editor with Edit pressed and keeps the mounted game container when returning to play', async () => {
  const { container } = renderGame('/g/game?mode=edit');
  await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalled());
  const options = host.mountGameFrame.mock.calls.at(-1)![0]!;
  expect(host.controller.setMode).toHaveBeenLastCalledWith('edit');
  expect(screen.getByRole('button', { name: /^Edit$/ })).toHaveAttribute('aria-pressed', 'true');
  expect(options.canHandleGamepadStart!()).toBe(false);
  const frame = container.querySelector('.game-frame');
  expect(frame).not.toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /^Play$/ }));
  await waitFor(() => expect(host.controller.setMode).toHaveBeenLastCalledWith('play'));
  expect(container.querySelector('.game-screen')).not.toHaveClass('is-playing');
  fireEvent.click(screen.getByRole('button', { name: /^Play$/ }));
  await waitFor(() => expect(container.querySelector('.game-screen')).toHaveClass('is-playing'));
  expect(container.querySelector('.game-frame')).toBe(frame);
  expect(options.canHandleGamepadStart!()).toBe(true);
});
