import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { BugSheet, useBugDraft } from './BugButton';
import { sendReport } from './send';
import { agentsStartText } from '../energy/LimitReached';

vi.mock('./send', () => ({ sendReport: vi.fn() }));

function Sheet({ close }: { close(): void }) {
  return <BugSheet draft={useBugDraft()} close={close} />;
}

describe('bug report Energy refusal', () => {
  // At zero Minerals the report is kept and its fix waits for the reset: the creator sees the Limit reached sheet with
  // the report saved, not a dead end (#2255).
  it('shows the Limit reached sheet with the report saved when the fix cannot start', async () => {
    vi.mocked(sendReport).mockResolvedValueOnce({
      reportId: 'report',
      pendingBudget: true,
      resetsAt: '2026-11-30T08:00:00.000Z',
    });
    const close = vi.fn();
    window.history.replaceState(null, '', '/g/g_1');
    render(<Sheet close={close} />);
    fireEvent.change(screen.getByLabelText('What went wrong?'), { target: { value: 'stuck' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    const sheet = await screen.findByRole('dialog', { name: 'Out of Minerals' });
    expect(sheet).toHaveTextContent('“stuck” is saved');
    expect(sheet).toHaveTextContent(`Agents start again ${agentsStartText('2026-11-30T08:00:00.000Z')}.`);
    expect(screen.getByRole('button', { name: 'Edit by hand' })).toBeVisible();
    expect(close).not.toHaveBeenCalled();
    fireEvent.keyDown(sheet, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Out of Minerals' })).not.toBeInTheDocument();
    expect(close).toHaveBeenCalled();
    window.history.replaceState(null, '', '/');
  }, 60_000);

  it('writes the report in library controls (core #2423)', () => {
    render(<Sheet close={vi.fn()} />);
    expect(screen.getByLabelText('What went wrong?')).toHaveClass('ogm-glass-input');
    expect(screen.getByRole('button', { name: 'Send' })).toHaveClass('ogm-glass-button', 'ogm-tone-go');
    expect(screen.getByRole('button', { name: 'Close' })).toHaveClass('ogm-glass-orb');
  });
});
