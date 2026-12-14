import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { ResourceChip } from './ResourceChip';

vi.mock('./api', () => ({
  useEnergy: () => ({
    data: {
      sources: [
        { id: 'codex:day', usedPercent: 38, stale: false },
        { id: 'claude:week', usedPercent: 20, stale: false },
        { id: 'fal', usedPercent: 12, stale: true },
      ],
    },
  }),
}));

it('shows remaining known limits and leaves stale limits unknown', () => {
  const onToggle = vi.fn();
  render(<ResourceChip onToggle={onToggle} />);
  const chip = screen.getByRole('button', { name: 'Minerals 62 percent remaining, Gas unknown' });
  fireEvent.click(chip);
  expect(onToggle).toHaveBeenCalledOnce();
});

it('is the library resource chip and shows an unknown reading as a dash, never zero (core #2423)', () => {
  render(<ResourceChip onToggle={vi.fn()} />);
  const chip = screen.getByRole('button', { name: 'Minerals 62 percent remaining, Gas unknown' });
  expect(chip).toHaveClass('ogm-glass-resources');
  expect(chip).not.toHaveClass('ogm-out');
  expect(chip).toHaveTextContent('62–');
});
