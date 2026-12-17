import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';

import { WorkflowProgress, type WorkflowView } from './WorkflowProgress';

afterEach(cleanup);

const workflow: WorkflowView = {
  title: 'Forest road',
  interpretation: null,
  stages: [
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
    { id: 'props', lane: 'props', needs: ['trees'], kind: 'work', status: 'pending', round: null },
  ],
};

it('shows real stages and an unavailable review without inventing a link', () => {
  render(<WorkflowProgress workflow={workflow} request="Widen the road" onReviews={() => {}} />);
  expect(screen.getByText('Widen the road')).toBeVisible();
  const stages = screen.getByRole('list', { name: 'Workflow stages' });
  expect(within(stages).getByLabelText('Mock: complete')).toBeVisible();
  expect(within(stages).getByLabelText('Prototype: skipped')).toBeVisible();
  expect(within(stages).getByLabelText('Build: complete')).toBeVisible();
  expect(within(stages).getByLabelText('Check: waiting to start')).toBeVisible();
  expect(within(stages).queryByRole('button', { name: 'Review Build' })).toBeNull();
  expect(screen.getByText('Waiting for review · Link unavailable')).toBeVisible();
  expect(screen.getByText('Time estimate unavailable')).toBeVisible();
});

it('shows actual parallel lanes and does not mark an agent-only gate as a creator review', () => {
  render(
    <WorkflowProgress
      workflow={{
        ...workflow,
        stages: workflow.stages.map((stage) =>
          stage.id === 'implementation_review' ? { ...stage, status: 'waiting' } : stage,
        ),
      }}
      onReviews={() => {}}
    />,
  );
  expect(screen.queryByRole('button', { name: 'Review Build' })).toBeNull();
  expect(screen.getByText('Art')).toBeVisible();
  expect(screen.getByText('Props')).toBeVisible();
  expect(screen.getByText('Waiting')).toBeVisible();
});

it('keeps a lane waiting when its work is done but its review gate is not', () => {
  render(
    <WorkflowProgress
      workflow={{
        ...workflow,
        stages: [
          ...workflow.stages,
          { id: 'models', lane: 'modeling', needs: [], kind: 'work', status: 'completed', round: 1 },
          { id: 'models_review', lane: 'modeling', needs: ['models'], kind: 'gate', status: 'waiting', round: 1 },
        ],
      }}
      onReviews={() => {}}
    />,
  );
  const lane = screen.getByText('Modeling').closest('.workflow-lane')!;
  expect(within(lane as HTMLElement).getByText('Waiting')).toBeVisible();
  expect(within(lane as HTMLElement).queryByText('Done')).toBeNull();
});

it('shows the finished state only when every applicable stage and review is complete', () => {
  const finished = {
    ...workflow,
    stages: [
      ...workflow.stages.map((stage) =>
        stage.status === 'skipped' ? stage : { ...stage, status: 'completed' as const },
      ),
      { id: 'unused', lane: 'unused', needs: [], kind: 'work' as const, status: 'skipped' as const, round: null },
    ],
  };
  const { rerender } = render(<WorkflowProgress workflow={finished} onReviews={() => {}} />);
  expect(screen.getByText('Workflow complete')).toBeVisible();
  expect(screen.getByRole('heading', { name: 'Finished 2' })).toBeVisible();
  expect(screen.getAllByText('Done')).toHaveLength(2);
  expect(screen.queryByText('Unused')).toBeNull();
  expect(screen.queryByText('Next review not yet available')).toBeNull();

  rerender(<WorkflowProgress workflow={workflow} onReviews={() => {}} />);
  expect(screen.getByRole('heading', { name: 'Working now 2' })).toBeVisible();
  expect(screen.queryByText('Workflow complete')).toBeNull();
  expect(screen.getByText('Waiting for review · Link unavailable')).toBeVisible();
});

it('does not claim completion when a rounded percentage reaches 100 but a stage is still pending', () => {
  const stages = Array.from({ length: 201 }, (_, index) => ({
    id: `step-${index}`,
    lane: 'request',
    needs: [],
    kind: 'work' as const,
    status: index === 0 ? ('pending' as const) : ('completed' as const),
    round: 1,
  }));
  render(<WorkflowProgress workflow={{ ...workflow, stages }} onReviews={() => {}} />);
  expect(screen.getByRole('progressbar', { name: 'Workflow steps complete' })).toHaveAttribute('aria-valuenow', '100');
  expect(screen.queryByText('Workflow complete')).toBeNull();
});
