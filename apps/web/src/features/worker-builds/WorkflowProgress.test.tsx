import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';

import { hasWorkflow, WorkflowProgress, workflowPercent, type WorkflowStage } from './WorkflowProgress';

afterEach(cleanup);

const stages: WorkflowStage[] = [
  { id: 'mock', lane: 'request', needs: [], kind: 'work', status: 'completed', round: 1 },
  { id: 'mock_review', lane: 'request', needs: ['mock'], kind: 'gate', status: 'completed', round: 1 },
  { id: 'prototype', lane: 'request', needs: ['mock_review'], kind: 'work', status: 'skipped', round: null },
  { id: 'implementation', lane: 'request', needs: ['mock_review'], kind: 'work', status: 'completed', round: 2 },
  {
    id: 'implementation_review',
    lane: 'request',
    needs: ['implementation'],
    kind: 'gate',
    status: 'waiting',
    round: 2,
  },
  {
    id: 'verification',
    lane: 'request',
    needs: ['implementation_review'],
    kind: 'work',
    status: 'pending',
    round: null,
  },
  { id: 'trees', lane: 'art', needs: [], kind: 'work', status: 'running', round: 1 },
];
const change = (changes: Record<string, Partial<WorkflowStage>>) =>
  stages.map((stage) => ({ ...stage, ...changes[stage.id] }));

// The approved page (WorkflowProgress.dc.html, state-review): the round itself is the request above the stages.
it('shows real stages and a waiting review as the board’s eye alone, without inventing a link', () => {
  render(<WorkflowProgress stages={stages} />);
  const rail = screen.getByRole('list', { name: 'Workflow stages' });
  expect(within(rail).getByLabelText('Mock: complete')).toBeVisible();
  expect(within(rail).getByLabelText('Prototype: skipped')).toBeVisible();
  expect(within(rail).getByLabelText('Build: complete')).toBeVisible();
  expect(within(rail).getByLabelText('Check: waiting to start')).toBeVisible();
  expect(within(rail).getByLabelText('Build review waiting')).toHaveClass('review-gate', 'waiting');
  expect(within(rail).queryByRole('link')).toBeNull();
  expect(within(rail).queryByRole('button')).toBeNull();
  expect(document.querySelector('.next-review')).toBeNull();
});

it('names the next review after its stage in the board’s purple card while work runs', () => {
  render(
    <WorkflowProgress
      stages={change({
        implementation: { status: 'running' },
        implementation_review: { status: 'pending', round: null },
      })}
    />,
  );
  const next = screen.getByText('Build review').closest('.next-review')!;
  expect(next).toHaveClass('ogm-accent-live');
  expect(within(next as HTMLElement).getByText('After Build')).toBeVisible();
  expect(screen.queryByLabelText('Build review waiting')).toBeNull();
});

// Kevin 2026-12-22 on the third progress bar, "Working now": "having yet a third progress bar is very unnecessary".
it('draws the task’s own stages only, with no progress bar of its own', () => {
  render(<WorkflowProgress stages={stages} />);
  expect(screen.queryByRole('progressbar')).toBeNull();
  expect(screen.queryByText('Trees')).toBeNull();
});

// The page Kevin approved on 2026-12-23 lists it as "Finished", under the stages.
it('lists the work beside the request once it is finished', () => {
  const road: WorkflowStage = { id: 'road', lane: 'road_layout', needs: [], kind: 'work', status: 'running', round: 1 };
  render(<WorkflowProgress stages={[...change({ trees: { status: 'completed' } }), road]} />);
  const finished = screen.getByRole('region', { name: 'Finished' });
  expect(within(finished).getByRole('heading', { name: 'Finished 1' })).toBeVisible();
  expect(within(finished).getByText('Art')).toBeVisible();
  expect(within(finished).getByText('Done')).toBeVisible();
  expect(screen.queryByText('Road layout')).toBeNull();
});

it('names no next review once every stage that applies is complete', () => {
  render(
    <WorkflowProgress
      stages={stages.map((stage) => (stage.status === 'skipped' ? stage : { ...stage, status: 'completed' }))}
    />,
  );
  expect(document.querySelector('.next-review')).toBeNull();
});

// Kevin 2026-12-22: "Workflow stages only need to exist directly embedded in the ticket if the particular ticket either
// contains a workflow within it or is a workflow among multiple tickets."
it('calls a task’s stages a workflow only when its own request has more than one', () => {
  const build = stages.filter(({ id }) => id.startsWith('implementation'));
  expect(hasWorkflow()).toBe(false);
  expect(hasWorkflow([])).toBe(false);
  // A build with its review is only the work itself, and so is one beside work in another lane.
  expect(hasWorkflow(build)).toBe(false);
  expect(hasWorkflow([...build, stages.find(({ id }) => id === 'trees')!])).toBe(false);
  // A stage that does not apply to the task is not one of its stages.
  expect(hasWorkflow([...build, stages.find(({ id }) => id === 'prototype')!])).toBe(false);
  expect(hasWorkflow([...build, stages.find(({ id }) => id === 'mock')!])).toBe(true);
});

it('counts reviews and leaves out skipped stages in the percent', () => {
  expect(workflowPercent(stages)).toBe(50);
  expect(workflowPercent([])).toBe(0);
});
