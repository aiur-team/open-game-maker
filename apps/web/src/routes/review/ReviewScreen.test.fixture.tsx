import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render } from '@testing-library/react';
import { useEffect, type ReactNode } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, vi } from 'vitest';

import type { GameCommand, VoiceTarget } from '@ogm/contracts';

import { resetReviewDrafts } from '../../features/commands-inbox/drafts';
const apiMock = vi.hoisted(() => vi.fn<(typeof import('../../lib/api/client'))['api']>());
export function reviewApiMock() {
  return apiMock;
}
import { ShortReviewScreen } from './ReviewScreen';
import { TicketScenes } from '../../features/worker-builds/TicketScenes';

export const command: GameCommand = {
  job_id: 'j_1',
  ticket: '57',
  title: 'Pick a hero',
  command_id: 'cp_1',
  decision_id: 'd_1',
  version: 1,
  question: 'Which hero look?',
  pick: 'many',
  options: [
    { id: 'knight', label: 'Knight', media: { url: 'https://media.example.test/k.png', width: 8, height: 8 } },
    { id: 'theme', label: 'Theme', media: { url: 'https://media.example.test/t.png', width: 8, height: 8 } },
  ],
  blocking: false,
  opened_at: '2026-11-08T10:00:00.000Z',
  review_number: 1,
};

export const state = { commands: [command] as GameCommand[], isFetching: false };
export const voice = {
  mounts: 0,
  unmounts: 0,
  targets: [] as unknown[],
  availability: 'available' as 'checking' | 'available' | 'unavailable',
};

vi.mock('../play/api', () => ({
  usePlayLink: () => ({ data: { id: 'g_1', slug: 'blobs' }, isError: false }),
  playLinkDenial: () => 'missing',
}));
vi.mock('../../features/commands-inbox/commands', async (original) => ({
  ...(await original<typeof import('../../features/commands-inbox/commands')>()),
  gameCommandsQueryKey: (gameId: string) => ['game-commands', gameId],
  useGameCommands: () => ({ commands: state.commands, isPending: false, isFetching: state.isFetching }),
}));
vi.mock('../../features/build-chat/jobs', () => ({
  isTerminal: (value: string) => ['done', 'failed', 'cancelled'].includes(value),
  useMyJobs: () => ({
    jobs: [
      {
        id: 'j_1',
        gameId: 'g_1',
        branchId: 'main',
        aiurIssueNumber: 57,
        creatorId: 'u_1',
        state: 'running',
        plan: { title: 'Pick a hero' },
      },
    ],
  }),
}));
// The voice call itself is covered in decision-voice.test.tsx; here it only reports a live call and whether it was
// ever unmounted, which is what hangs a real call up.
vi.mock('../../features/commands-inbox/decision-voice', () => ({
  useDucking: () => undefined,
  useDecisionVoice: ({ target, onLive }: { target: unknown; onLive(live: boolean): void }) => {
    useEffect(() => {
      voice.mounts += 1;
      voice.targets.push(target);
      if (voice.availability === 'available') onLive(true);
      return () => {
        voice.unmounts += 1;
      };
    }, []);
    return {
      target,
      available: voice.availability === 'available',
      checkingAvailability: voice.availability === 'checking',
      live: voice.availability === 'available',
      end: vi.fn(),
    };
  },
  DecisionVoiceControl: ({ controller }: { controller: { available: boolean } }) =>
    controller.available ? <button aria-label="End voice" type="button" /> : null,
}));
vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: { user: { id: 'u_1' } } }) }));
vi.mock('../admin/api', async (original) => ({
  ...(await original<typeof import('../admin/api')>()),
  useAdminMe: () => ({
    attested: true,
    isFetchedAfterMount: true,
    data: { user: { id: 'u_1' }, capability: 'creator', platformRole: 'none' },
  }),
}));
vi.mock('../../features/build-chat/AiurComposer', () => ({
  AiurComposer: ({ voiceTarget }: { voiceTarget?: VoiceTarget }) => (
    <div role="group" aria-label="Message bar">
      {voiceTarget && <button type="button">Talk about this task</button>}
    </div>
  ),
}));
vi.mock('../../features/worker-builds/ConversationReviews', () => ({ ConversationReviews: () => null }));
vi.mock('../../features/build-chat/stream', async (original) => ({
  ...(await original<typeof import('../../features/build-chat/stream')>()),
  subscribeChat: () => () => undefined,
}));
vi.mock('../../lib/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/api/client')>()),
  api: apiMock.mockResolvedValue({ drafts: [], messages: [], workerUnavailable: false }),
}));
// The scene links are covered in CommandReviewCard.test.tsx; here they only name the game and ticket they read.
vi.mock('../../features/worker-builds/TicketScenes', () => ({
  TicketScenes: ({ gameId, ticket }: { gameId: string; ticket: string }) => (
    <nav aria-label={`Scenes of ${gameId} ticket ${ticket}`} />
  ),
}));
vi.mock('../../features/commands-inbox/ReviewDeck', async (original) => {
  const { ReviewDeck } = await original<typeof import('../../features/commands-inbox/ReviewDeck')>();
  return {
    ReviewDeck: (props: React.ComponentProps<typeof ReviewDeck>) =>
      props.command.pick === 'one' ? (
        <ReviewDeck {...props} />
      ) : (
        <>
          <div>{props.voice}</div>
          {props.command.ticket && <TicketScenes gameId={props.gameId} ticket={props.command.ticket} />}
          <button onClick={() => props.onAnswered?.('Picked Knight, Theme')} type="button">
            Choose
          </button>
        </>
      ),
  };
});

afterEach(() => {
  cleanup();
  resetReviewDrafts();
  apiMock.mockReset().mockResolvedValue({ drafts: [], messages: [], workerUnavailable: false });
  state.commands = [command];
  state.isFetching = false;
  voice.mounts = 0;
  voice.unmounts = 0;
  voice.targets = [];
  voice.availability = 'available';
});

export function screenRoute() {
  return (
    <MemoryRouter initialEntries={['/blobs/review/1']}>
      <Routes>
        <Route path="/:slug/review/:number" element={<ShortReviewScreen />} />
        <Route path="/:slug/review" element={<h1>Review list</h1>} />
      </Routes>
    </MemoryRouter>
  );
}

export function renderScreen() {
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return render(screenRoute(), { wrapper });
}
