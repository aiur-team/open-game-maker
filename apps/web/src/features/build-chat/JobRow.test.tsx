import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { JobRow } from './JobRow';
import { buildChatJob } from './test-fixtures';

afterEach(() => cleanup());

describe('JobRow', () => {
  it('shows reset timing, edit, cancel, and the instance unit while queued', () => {
    render(
      <JobRow
        job={buildChatJob({ state: 'queued', start: 'at_reset', startAt: null })}
        unitLabel="coin"
        onOpen={vi.fn()}
        onEdit={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    expect(screen.getByText('Starts at the daily reset')).toBeInTheDocument();
    expect(screen.getByText('1.5 of 4 coins')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit' })).toHaveClass('ogm-glass-button');
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveClass('ogm-glass-button');
  });

  it('hides queue actions once a build is running', () => {
    render(<JobRow job={buildChatJob()} unitLabel="coin" onOpen={vi.fn()} onEdit={vi.fn()} onCancel={vi.fn()} />);

    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();
  });

  it.each([
    ['budget_exhausted', 'Paused: budget used up'],
    ['admin', 'Paused by an admin'],
    ['over_reservation', 'Paused: over reservation'],
  ] as const)('shows %s instead of the previous stage', (pausedReason, label) => {
    render(
      <JobRow
        job={buildChatJob({ state: 'paused_budget', pausedReason })}
        unitLabel="coin"
        onOpen={vi.fn()}
        onEdit={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    expect(screen.getByText(label)).toBeVisible();
    expect(screen.queryByText('Building')).not.toBeInTheDocument();
  });
});
