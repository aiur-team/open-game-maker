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

  // #5137: a New Game's parts say why they wait or failed, and the request says when none could be built.
  it('says why a part of a New Game waits or failed, and when none of its parts could be built', () => {
    const part = (id: string, over: object) =>
      buildChatJob({ id, kind: 'feature', idempotencyKey: `planner:j_new:${id}`, ...over });
    const parts = [
      part('a', { state: 'queued', failureReasons: ['waiting_other_job'] }),
      part('b', { state: 'failed', failureReasons: ['planner_base_missing'] }),
    ];
    const row = (job: ReturnType<typeof buildChatJob>, jobs = parts) =>
      render(<JobRow job={job} jobs={jobs} unitLabel="coin" onOpen={vi.fn()} onEdit={vi.fn()} onCancel={vi.fn()} />);
    row(parts[0]!);
    expect(screen.getByText('Waiting for your other build to finish')).toBeInTheDocument();
    row(parts[1]!);
    expect(screen.getByText("Couldn't start: the plan left this part without a starting point")).toBeInTheDocument();
    const request = buildChatJob({ id: 'j_new', kind: 'new_game', state: 'done' });
    row(request, [request, { ...parts[0]!, state: 'cancelled' }, parts[1]!]);
    expect(screen.getByText('None of its parts could be built. Try it again.')).toBeInTheDocument();
  });
});
