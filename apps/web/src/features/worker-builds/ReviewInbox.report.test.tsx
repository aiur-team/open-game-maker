import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { CreatorCommand } from '@ogm/contracts';
import { afterEach, expect, it, vi } from 'vitest';
import { queryClient } from '../../app/query';
import { ReviewInbox } from './ReviewInbox';

const answer = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('../commands-inbox/commands', () => ({
  answerCommand: answer,
  creatorCommandsQueryKey: ['creator-commands'],
  gameCommandsQueryKey: (id: string) => ['game-commands', id],
}));
vi.mock('../../lib/api/client', async (original) => ({
  ...(await original<typeof import('../../lib/api/client')>()),
  api: vi.fn(async () => ({ reviews: [], drafts: [] })),
}));
afterEach(() => {
  cleanup();
  queryClient.clear();
});

it.each([false, true])('opens the report card from Tasks with screenshot %s', async (screenshot) => {
  const media = { url: 'https://example.test/shot.webp', width: 390, height: 844 };
  const command: CreatorCommand = {
    game_id: 'g1',
    game_title: 'Cellar',
    job_id: null,
    ticket: null,
    title: 'Bug report',
    command_id: 'report:r1',
    decision_id: 'report:r1',
    version: 1,
    question: 'The door is stuck.',
    blocking: false,
    opened_at: '2026-12-14T12:00:00.000Z',
    options: [
      { id: 'approve', label: 'Approve', ...(screenshot ? { media } : {}) },
      { id: 'archive', label: 'Archive', ...(screenshot ? { media } : {}) },
    ],
    report: {
      reporter: { role: 'player' },
      created_at: '2026-12-14T12:00:00.000Z',
      text: 'The door is stuck.',
      build_label: 'Build unknown',
      diagnostics: [],
      ...(screenshot ? { screenshot: media } : {}),
    },
    ...(!screenshot ? { text_only: true } : {}),
  };
  const view = render(
    <QueryClientProvider client={queryClient}>
      <ReviewInbox embedded commands={[command]} reviews={[]} initialCommand={command} onClose={() => {}} />
    </QueryClientProvider>,
  );
  expect(within(view.container).getByRole('dialog', { name: 'Bug report' })).toHaveAttribute('aria-modal', 'false');
  expect(screen.getAllByRole('heading', { name: 'Bug report' })).toHaveLength(1);
  expect(screen.getByText(/The door is stuck/)).toBeVisible();
  expect(Boolean(screen.queryByRole('button', { name: 'Open screenshot from now' }))).toBe(screenshot);
  fireEvent.click(screen.getByRole('button', { name: 'Archive, no fix' }));
  expect(await screen.findByText('Archived')).toBeVisible();
  view.rerender(
    <QueryClientProvider client={queryClient}>
      <ReviewInbox embedded commands={[]} reviews={[]} error initialCommand={command} onClose={() => {}} />
    </QueryClientProvider>,
  );
  expect(screen.queryByText(/The door is stuck/)).toBeNull();
  expect(screen.getByRole('alert')).toHaveTextContent('could not be loaded');
  expect(screen.getByRole('button', { name: 'Close' })).toBeVisible();
});
