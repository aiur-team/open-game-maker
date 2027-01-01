import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import type { PoolRoll } from '@ogm/contracts/browser';

import type { FrameControls } from '../frame-controls';
import { usePoolRoll } from './PoolRoll';
import type { ListedScene } from './scene-api';

const hall: ListedScene = {
  ...{ id: 'crypt-hall', name: 'Crypt hall', rev: 1, author: 'kim', updatedAt: '2026-12-21T10:00:00.000Z' },
  ...{ agents: {}, fields: {}, inPool: true, checked: true },
};
const plan = (label: string): PoolRoll => ({
  label,
  rows: ['..#', '#..'],
  scenes: [
    { id: 'crypt-hall', cells: [{ x: 1, y: 0 }] },
    { id: 'gone', cells: [{ x: 0, y: 0 }] },
  ],
  gaps: ['No room for floors 7–9'],
});
const open = vi.fn();
function Pool({ frame, pool }: { frame: Partial<FrameControls>; pool: readonly ListedScene[] }) {
  const { button, picture, colours } = usePoolRoll(frame as FrameControls, pool, open);
  return (
    <>
      {button}
      {picture}
      <i data-testid="coloured">{[...colours.keys()].join()}</i>
    </>
  );
}
const show = (rollPool: FrameControls['rollPool'], pool = [hall], supports = true) =>
  render(<Pool frame={{ rollPool, supports: () => supports }} pool={pool} />);
const roll = () => fireEvent.click(screen.getByRole('button', { name: 'Roll' }));

afterEach(() => {
  cleanup();
  open.mockReset();
});

it('shows the newest draw, and its cells are a way to the scene', async () => {
  const answers: ((roll: PoolRoll) => void)[] = [];
  const { rerender } = show(() => new Promise((resolve) => answers.push(resolve)));
  roll();
  roll();
  await act(async () => answers[1]!(plan('Floor 3')));
  await act(async () => answers[0]!(plan('Floor 8')));
  /* A scene the list does not show in the pool is none of the creator's here. */
  const picture = screen.getByRole('img', { name: 'Floor 3: Crypt hall' });
  expect(screen.getByText('No room for floors 7–9')).toBeVisible();
  expect(screen.getByTestId('coloured')).toHaveTextContent(/^crypt-hall$/);
  fireEvent.click(picture.querySelector('.part')!);
  expect(open).toHaveBeenCalledWith('crypt-hall');
  /* It is a draw from this pool and no other. */
  rerender(<Pool frame={{ supports: () => true }} pool={[{ ...hall, rev: 2 }]} />);
  expect(screen.queryByRole('img')).toBeNull();
});

it('names the scenes of a draw without a plan', async () => {
  show(async () => ({ label: 'Order of levels', scenes: [{ id: 'crypt-hall' }] }));
  roll();
  expect(await screen.findByText('Order of levels: Crypt hall')).toBeVisible();
});

it('has no button for an empty pool, or in a build that cannot draw', () => {
  show(vi.fn(), []);
  show(vi.fn(), [hall], false);
  expect(screen.queryByRole('button', { name: 'Roll' })).toBeNull();
});
