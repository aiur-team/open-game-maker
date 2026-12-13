import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { GlassEditorActivityBanner, GlassEditorTopBar } from './GlassEditorChrome';

it('shows the current mode and delegates changes, navigation and menu actions', () => {
  const onModeChange = vi.fn();
  const onBack = vi.fn();
  const onMenu = vi.fn();
  render(
    <GlassEditorTopBar
      mode="edit"
      onModeChange={onModeChange}
      onBack={onBack}
      resources={<span>Resource balance</span>}
      onMenu={onMenu}
      menuOpen={false}
      attentionCount={2}
    />,
  );

  const mode = within(screen.getByRole('group', { name: 'Mode' }));
  const play = mode.getByRole('button', { name: 'Play' });
  const edit = mode.getByRole('button', { name: 'Edit' });
  expect(play).toHaveAttribute('aria-pressed', 'false');
  expect(edit).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(edit);
  fireEvent.click(play);
  expect(onModeChange).toHaveBeenCalledExactlyOnceWith('play');

  expect(screen.getByText('Resource balance')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Back to games' }));
  expect(onBack).toHaveBeenCalledOnce();
  const menu = screen.getByRole('button', { name: 'Menu, 2 needs you' });
  expect(menu).toHaveAttribute('aria-expanded', 'false');
  expect(menu).toHaveTextContent('2');
  fireEvent.click(menu);
  expect(onMenu).toHaveBeenCalledOnce();
});

it('disables switching modes when the host controls the mode', () => {
  const onModeChange = vi.fn();
  render(
    <GlassEditorTopBar
      mode="play"
      modeDisabled
      onModeChange={onModeChange}
      onBack={vi.fn()}
      resources={null}
      onMenu={vi.fn()}
    />,
  );

  const mode = within(screen.getByRole('group', { name: 'Mode' }));
  expect(mode.getByRole('button', { name: 'Play' })).toBeDisabled();
  const edit = mode.getByRole('button', { name: 'Edit' });
  expect(edit).toBeDisabled();
  fireEvent.click(edit);
  expect(onModeChange).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: 'Menu' }).querySelector('.ogm-glass-badge')).toBeNull();
});

it('opens the activity view once the game has a working agent', () => {
  const onOpen = vi.fn();
  const { rerender } = render(<GlassEditorActivityBanner count={0} onOpen={onOpen} />);
  expect(screen.queryByRole('button')).toBeNull();

  rerender(<GlassEditorActivityBanner count={1} onOpen={onOpen} />);
  fireEvent.click(screen.getByRole('button', { name: '1 agent working on this game' }));
  expect(onOpen).toHaveBeenCalledOnce();

  rerender(<GlassEditorActivityBanner count={2} onOpen={onOpen} />);
  expect(screen.getByRole('button', { name: '2 agents working on this game' })).toBeInTheDocument();
});
