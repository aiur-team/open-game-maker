import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { EditorToolRail } from './EditorToolRail';

afterEach(cleanup);

it('keeps the approved rail and disables canvas tools a game has not declared', () => {
  const onTool = vi.fn();
  render(<EditorToolRail active="select" onTool={onTool} />);
  const toolbar = screen.getByRole('toolbar', { name: 'Tools' });
  const buttons = within(toolbar).getAllByRole('button');
  expect(buttons.map((button) => button.getAttribute('aria-label'))).toEqual([
    'Select',
    'Place',
    'Paint terrain',
    'Erase',
    'Scenes',
    'Undo',
  ]);
  for (const button of buttons) {
    expect(button).toBeDisabled();
    expect(button.querySelector('svg')).toBeInTheDocument();
    fireEvent.click(button);
  }
  expect(onTool).not.toHaveBeenCalled();
});

it('selects only declared tools and routes scene and undo actions independently', () => {
  const onTool = vi.fn();
  const onScenes = vi.fn();
  const onUndo = vi.fn();
  const { rerender } = render(
    <EditorToolRail
      tools={['select', 'brush']}
      active="brush"
      canUndo
      onTool={onTool}
      onScenes={onScenes}
      onUndo={onUndo}
    />,
  );
  const paint = screen.getByRole('button', { name: 'Paint terrain', pressed: true });
  fireEvent.click(paint);
  expect(onTool).toHaveBeenLastCalledWith('brush');
  fireEvent.click(screen.getByRole('button', { name: 'Place' }));
  expect(onTool).toHaveBeenCalledTimes(1);

  fireEvent.click(screen.getByRole('button', { name: 'Scenes', pressed: false }));
  fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
  expect(onScenes).toHaveBeenCalledTimes(1);
  expect(onUndo).toHaveBeenCalledTimes(1);

  rerender(
    <EditorToolRail
      tools={['select', 'brush']}
      active="select"
      readOnly
      canUndo
      sceneOpen
      onTool={onTool}
      onScenes={onScenes}
      onUndo={onUndo}
    />,
  );
  expect(screen.getByRole('button', { name: 'Select', pressed: true })).toBeEnabled();
  expect(screen.getByRole('button', { name: 'Scenes', pressed: true })).toBeEnabled();
  expect(paint).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Undo' })).toBeDisabled();
});

it('moves focus in rail order and skips disabled tools', () => {
  render(<EditorToolRail tools={['select', 'erase']} onTool={vi.fn()} />);
  const select = screen.getByRole('button', { name: 'Select' });
  const erase = screen.getByRole('button', { name: 'Erase' });
  select.focus();
  fireEvent.keyDown(select, { key: 'ArrowDown' });
  expect(erase).toHaveFocus();
  fireEvent.keyDown(erase, { key: 'ArrowDown' });
  expect(select).toHaveFocus();
});

it('allows agent-backed preview placement without enabling other read-only edits', () => {
  const onTool = vi.fn();
  const onUndo = vi.fn();
  render(
    <EditorToolRail
      tools={['place', 'brush', 'erase']}
      readOnly
      allowReadOnlyPlacement
      canUndo
      onTool={onTool}
      onUndo={onUndo}
    />,
  );
  const place = screen.getByRole('button', { name: 'Place' });
  expect(place).toBeEnabled();
  fireEvent.click(place);
  expect(onTool).toHaveBeenCalledExactlyOnceWith('place');
  expect(screen.getByRole('button', { name: 'Paint terrain' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Erase' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Undo' })).toBeDisabled();
});
