import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { agentsStartText, LimitReachedSheet } from './LimitReached';

const api = vi.hoisted(() => vi.fn());
vi.mock('../../lib/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/api/client')>()),
  api,
}));

afterEach(() => {
  cleanup();
  api.mockReset();
});

describe('LimitReachedSheet', () => {
  it('names the reset as weekday and 24-hour time, like the artboard (“Thu 09:00”)', () => {
    expect(agentsStartText('2026-12-10T17:00:00.000Z')).toMatch(/^\S+ \d{2}:\d{2}$/u);
  });

  // A reminder that silently fails would leave the creator waiting for a notice that never comes.
  it('says so when the reminder cannot be set and lets the creator try again', async () => {
    api.mockRejectedValueOnce(new Error('offline'));
    render(<LimitReachedSheet resetsAt="2026-12-10T17:00:00.000Z" onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Remind me' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The reminder could not be set.');
    expect(screen.getByRole('button', { name: 'Remind me' })).toBeEnabled();
  });

  it('offers Edit by hand only where there is a game to edit', () => {
    const edit = vi.fn();
    const { rerender } = render(
      <LimitReachedSheet resetsAt="2026-12-10T17:00:00.000Z" onEditByHand={edit} onClose={vi.fn()} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Edit by hand' }));
    expect(edit).toHaveBeenCalledOnce();
    rerender(<LimitReachedSheet resetsAt="2026-12-10T17:00:00.000Z" onClose={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'Edit by hand' })).not.toBeInTheDocument();
  });

  it('is a library GlassDialog sheet (core #2423)', () => {
    render(<LimitReachedSheet resetsAt="2026-12-10T17:00:00.000Z" onClose={vi.fn()} />);
    const sheet = screen.getByRole('dialog', { name: 'Out of Minerals' });
    expect(sheet).toHaveClass('ogm-glass-sheet', 'ogm-dialog', 'limit-reached');
    expect(sheet.parentElement).toHaveClass('ogm-glass-scrim', 'limit-reached-scrim');
  });
});
