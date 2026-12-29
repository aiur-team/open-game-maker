import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ResourceChip } from './ResourceChip';

const gas = vi.hoisted(() => ({ stale: true }));
vi.mock('./api', () => ({
  useEnergy: () => ({
    data: {
      sources: [
        { id: 'codex:day', usedPercent: 38, stale: false },
        { id: 'claude:week', usedPercent: 20, stale: false },
        { id: 'fal', usedPercent: 12, stale: gas.stale },
      ],
    },
  }),
}));
afterEach(() => {
  gas.stale = true;
});

it('shows remaining known limits and leaves stale limits unknown', () => {
  const onToggle = vi.fn();
  render(<ResourceChip onToggle={onToggle} />);
  const chip = screen.getByRole('button', { name: 'Minerals 62 percent remaining, Gas unknown' });
  fireEvent.click(chip);
  expect(onToggle).toHaveBeenCalledOnce();
});

it('shows Minerals and Gas as one figure that combines both', () => {
  gas.stale = false;
  render(<ResourceChip onToggle={vi.fn()} />);
  const chip = screen.getByRole('button', { name: 'Minerals 62 percent remaining, Gas 88 percent remaining' });
  expect(chip).toHaveTextContent(/^75$/);
});

it('is the library resource chip and shows the known reading alone, never an unknown one as zero (core #2423)', () => {
  render(<ResourceChip onToggle={vi.fn()} />);
  const chip = screen.getByRole('button', { name: 'Minerals 62 percent remaining, Gas unknown' });
  expect(chip).toHaveClass('ogm-glass-resources');
  expect(chip).not.toHaveClass('ogm-out');
  expect(chip).toHaveTextContent(/^62$/);
});
