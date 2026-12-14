import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { CatalogueDetail } from './CatalogueDetail';

it('shows the asset and delegates both header actions', () => {
  const back = vi.fn();
  const flag = vi.fn();
  render(
    <CatalogueDetail title="Sword attack" subtitle="Quaternius UAL" onBack={back} onFlag={flag}>
      <div>Player</div>
    </CatalogueDetail>,
  );
  expect(screen.getByRole('heading', { name: 'Sword attack' })).toBeVisible();
  expect(screen.getByText('Player')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  fireEvent.click(screen.getByRole('button', { name: 'Useful for a game' }));
  expect(back).toHaveBeenCalledOnce();
  expect(flag).toHaveBeenCalledOnce();
});
