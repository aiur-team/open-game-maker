import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { DevPanel } from './DevPanel';

afterEach(cleanup);

it('collapses without losing controls and calls the supplied save and revert handlers', () => {
  const save = vi.fn();
  const revert = vi.fn();
  render(
    <DevPanel title="Tuning" changed={2} onSave={save} onRevert={revert}>
      <input aria-label="Speed" />
    </DevPanel>,
  );
  expect(screen.getByLabelText('2 changed')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Collapse panel' }));
  expect(screen.getByLabelText('Speed')).not.toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Expand panel' }));
  expect(screen.getByLabelText('Speed')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Revert' }));
  fireEvent.click(screen.getByRole('button', { name: 'Save as default' }));
  expect(revert).toHaveBeenCalledOnce();
  expect(save).toHaveBeenCalledOnce();
});

it('shows a reset error while allowing the creator to retry', () => {
  const revert = vi.fn();
  render(
    <DevPanel
      title="Tuning"
      changed={1}
      onSave={vi.fn()}
      onRevert={revert}
      error="Membership changed. Review and try again."
    >
      <span>Controls</span>
    </DevPanel>,
  );
  expect(screen.getByRole('alert')).toHaveTextContent('Membership changed. Review and try again.');
  fireEvent.click(screen.getByRole('button', { name: 'Revert' }));
  expect(revert).toHaveBeenCalledOnce();
});
