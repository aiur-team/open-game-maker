import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { GlassAdjustTile } from './GlassNewGame';

it('keeps drilling into a canvas tile separate from its want and avoid choices', () => {
  const onOpen = vi.fn();
  const onChange = vi.fn();
  render(
    <GlassAdjustTile
      title="SmallScaleInt isometric"
      drillCount={{ count: 14, unit: 'pack' }}
      usedInCount={2}
      value="want"
      onOpen={onOpen}
      onChange={onChange}
    />,
  );

  expect(screen.getByLabelText('14 packs')).toBeVisible();
  expect(screen.getByLabelText('Used in 2 games')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Want SmallScaleInt isometric' })).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(screen.getByRole('button', { name: "Don't want SmallScaleInt isometric" }));
  expect(onChange).toHaveBeenCalledWith('avoid');
  expect(onOpen).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole('button', { name: 'Open SmallScaleInt isometric' }));
  expect(onOpen).toHaveBeenCalledOnce();
  expect(onChange).toHaveBeenCalledOnce();
});
