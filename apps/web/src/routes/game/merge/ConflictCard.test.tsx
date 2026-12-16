import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { MergeConflict } from '@ogm/contracts/browser';

import { rawControls } from '../../../test/library-controls';

import { ConflictCard } from './ConflictCard';

vi.mock('./SideBySide', () => ({
  displayValue: (value: unknown) => String(value),
  SideBySide: ({ mineValue, theirsValue }: { mineValue: unknown; theirsValue: unknown }) => (
    <div>
      {String(mineValue)} / {String(theirsValue)}
    </div>
  ),
}));

const conflict = (kind: MergeConflict['kind'], ours: unknown = false, theirs: unknown = true): MergeConflict => ({
  id: 'conflict_one',
  path: '/entities/door/props/locked',
  entityId: 'door',
  controlId: 'locked',
  kind,
  ours: { path: '/locked', before: 0, after: ours, txId: 'ours' },
  theirs: { path: '/locked', before: 0, after: theirs, txId: 'theirs' },
});

describe('ConflictCard', () => {
  it('keeps the target when Mine is selected for an offered deletion', () => {
    const resolved = vi.fn();
    render(
      <ConflictCard
        conflict={{
          ...conflict('delete_vs_edit'),
          ours: 'deleted',
          theirs: { path: '/door', before: null, after: 'target door', txId: 'target' },
        }}
        gameId="game"
        mine={{ buildId: 'mine', rev: 1, doc: { schemaVersion: 1, globals: {}, entities: {} } }}
        theirs={{ buildId: 'theirs', rev: 1, doc: { schemaVersion: 1, globals: {}, entities: {} } }}
        onResolve={resolved}
      />,
    );
    expect(screen.getByText('target door').closest('p')).toHaveTextContent('Mine: target door');
    expect(screen.getByText('deleted').closest('p')).toHaveTextContent('Theirs: deleted');
    fireEvent.click(screen.getByRole('button', { name: 'Mine' }));
    expect(resolved).toHaveBeenLastCalledWith('theirs');
    fireEvent.click(screen.getByRole('button', { name: 'Theirs' }));
    expect(resolved).toHaveBeenLastCalledWith('ours');
  });

  it('offers Both only for delete-versus-edit and persists a typed scalar value', () => {
    const resolved = vi.fn();
    const view = render(
      <ConflictCard
        conflict={conflict('both_changed', 1, 2)}
        gameId="game"
        mine={{ buildId: 'mine', rev: 1, doc: { schemaVersion: 1, globals: {}, entities: {} } }}
        theirs={{ buildId: 'theirs', rev: 1, doc: { schemaVersion: 1, globals: {}, entities: {} } }}
        onResolve={resolved}
      />,
    );

    expect(screen.queryByRole('button', { name: 'Both' })).not.toBeInTheDocument();
    const input = screen.getByRole('textbox', { name: 'Custom value' });
    fireEvent.change(input, { target: { value: '7' } });
    fireEvent.blur(input);
    expect(resolved).toHaveBeenCalledWith({ value: 7 });

    view.rerender(
      <ConflictCard
        conflict={conflict('delete_vs_edit', 1, 2)}
        gameId="game"
        mine={{ buildId: 'mine', rev: 1, doc: { schemaVersion: 1, globals: {}, entities: {} } }}
        theirs={{ buildId: 'theirs', rev: 1, doc: { schemaVersion: 1, globals: {}, entities: {} } }}
        resolution={{ value: 7 }}
        onResolve={resolved}
      />,
    );

    expect(screen.getByRole('button', { name: 'Both' })).toBeVisible();
    expect(screen.getByRole('textbox', { name: 'Custom value' })).toHaveValue('7');
  });
});

// Core #2423: the resolution choices are one library segmented control, the custom value a library field.
it('offers the resolution as a library segmented control and field', () => {
  const resolved = vi.fn();
  const { container } = render(
    <ConflictCard
      conflict={conflict('delete_vs_edit', 1, 2)}
      gameId="game"
      mine={{ buildId: 'mine', rev: 1, doc: { schemaVersion: 1, globals: {}, entities: {} } }}
      theirs={{ buildId: 'theirs', rev: 1, doc: { schemaVersion: 1, globals: {}, entities: {} } }}
      resolution="theirs"
      onResolve={resolved}
    />,
  );

  expect(screen.getByRole('article', { name: 'Conflict /entities/door/props/locked' })).toHaveClass('ogm-glass-pane');
  expect(screen.getByRole('group', { name: 'Resolution' })).toHaveClass('ogm-glass-segmented');
  expect(screen.getByRole('button', { name: 'Mine' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByRole('button', { name: 'Theirs' })).toHaveAttribute('aria-pressed', 'false');
  fireEvent.click(screen.getByRole('button', { name: 'Both' }));
  expect(resolved).toHaveBeenCalledWith('both');
  expect(screen.getByRole('textbox', { name: 'Custom value' })).toHaveClass('ogm-glass-input');
  expect(rawControls(container)).toEqual([]);
});

it('does not save a custom resolution when controller text entry opens', async () => {
  const { ControllerKeyboard } = await import('../../../lib/input/ControllerKeyboard');
  const resolved = vi.fn();
  render(
    <>
      <ConflictCard
        conflict={conflict('both_changed', 1, 2)}
        gameId="game"
        mine={{ buildId: 'mine', rev: 1, doc: { schemaVersion: 1, globals: {}, entities: {} } }}
        theirs={{ buildId: 'theirs', rev: 1, doc: { schemaVersion: 1, globals: {}, entities: {} } }}
        onResolve={resolved}
      />
      <ControllerKeyboard />
    </>,
  );
  const input = screen.getByRole('textbox', { name: 'Custom value' });
  input.focus();
  const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, composed: true });
  Object.defineProperty(event, 'ogmGamepad', { value: true });
  fireEvent(input, event);
  expect(screen.getByRole('dialog', { name: 'Keyboard' })).toBeVisible();
  expect(resolved).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(resolved).not.toHaveBeenCalled();
});
