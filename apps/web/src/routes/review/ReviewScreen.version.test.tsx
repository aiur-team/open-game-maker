import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { useEffect } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { GameCommand } from '@ogm/contracts';
import { beginDeckSend, finishDeckSend, markSent, resetReviewDrafts } from '../../features/commands-inbox/drafts';
import { ShortReviewScreen } from './ReviewScreen';

const command: GameCommand = {
  job_id: 'j',
  ticket: null,
  title: 'Choose',
  command_id: 'c',
  decision_id: 'd',
  version: 1,
  question: 'Which?',
  options: [{ id: 'a', label: 'Blue' }],
  blocking: false,
  opened_at: '2026-01-01T00:00:00Z',
  review_number: 1,
  pick: 'many',
};
const state = { commands: [command] };
vi.mock('../play/api', () => ({
  usePlayLink: () => ({ data: { id: 'g', slug: 'game' }, isError: false }),
  playLinkDenial: () => 'missing',
}));
vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: { user: { id: 'u' } } }) }));
vi.mock('../../features/commands-inbox/commands', () => ({
  useGameCommands: () => ({ commands: state.commands, isPending: false, isFetching: false }),
  gameCommandsQueryKey: (id: string) => ['game-commands', id],
}));
vi.mock('../../features/build-chat/jobs', () => ({ useMyJobs: () => ({ jobs: [] }) }));
vi.mock('../../features/commands-inbox/decision-voice', () => ({
  useDucking: () => undefined,
  useDecisionVoice: ({ onLive }: { onLive(live: boolean): void }) => {
    useEffect(() => onLive(true), []);
    return {};
  },
  DecisionVoiceControl: () => null,
}));
vi.mock('../../features/commands-inbox/ReviewDeck', () => ({
  ReviewDeck: ({ onAnswered }: { onAnswered(choice: string): void }) => (
    <button onClick={() => onAnswered('Picked Blue')}>Choose</button>
  ),
}));
vi.mock('../../lib/api/client', async (original) => ({
  ...(await original<typeof import('../../lib/api/client')>()),
  api: vi.fn(async () => ({ drafts: [] })),
}));

const route = () => (
  <MemoryRouter initialEntries={['/game/review/1']}>
    <Routes>
      <Route path="/:slug/review/:number" element={<ShortReviewScreen />} />
    </Routes>
  </MemoryRouter>
);
afterEach(() => {
  cleanup();
  resetReviewDrafts();
  state.commands = [command];
});

it('opens a new version instead of displaying the previous saved choice', () => {
  const client = new QueryClient();
  const view = render(<QueryClientProvider client={client}>{route()}</QueryClientProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'Choose' }));
  expect(screen.getByText('Blue', { selector: '.ogm-status-done' })).toBeVisible();
  state.commands = [{ ...command, version: 2 }];
  view.rerender(<QueryClientProvider client={client}>{route()}</QueryClientProvider>);
  expect(screen.queryByText('Blue', { selector: '.ogm-status-done' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Choose' })).toBeVisible();
  state.commands = [];
  view.rerender(<QueryClientProvider client={client}>{route()}</QueryClientProvider>);
  expect(screen.getByText('Saved')).toBeVisible();
  expect(screen.queryByText('Blue', { selector: '.ogm-status-done' })).toBeNull();
});

it('disables Change until an in-flight correction finishes', () => {
  markSent(command, 'Picked Blue');
  const token = beginDeckSend(command);
  render(<QueryClientProvider client={new QueryClient()}>{route()}</QueryClientProvider>);
  expect(screen.getByRole('button', { name: 'Change' })).toBeDisabled();
  act(() => finishDeckSend(command, token, 'Picked Blue'));
  expect(screen.getByRole('button', { name: 'Change' })).toBeEnabled();
});

it('reports a correction failure while displaying a saved review', () => {
  markSent(command, 'Picked Blue');
  const token = beginDeckSend(command);
  render(<QueryClientProvider client={new QueryClient()}>{route()}</QueryClientProvider>);
  act(() => finishDeckSend(command, token));
  expect(screen.getByRole('alert')).toHaveTextContent('The change did not send');
  expect(screen.getByRole('button', { name: 'Change' })).toBeEnabled();
});
