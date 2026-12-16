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
  expect(within(lane as HTMLElement).queryByText('Complete')).toBeNull();
});
