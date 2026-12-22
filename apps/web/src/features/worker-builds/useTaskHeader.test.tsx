import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { StreamedChatMessage } from '../build-chat/stream';
import type { TicketDetailView } from './TicketDetail';
import { useGamePicture, useRequestsElsewhere, useTaskPicture } from './useTaskHeader';
import { useTaskRead } from './useTaskReads';

const state = vi.hoisted(() => ({
  rounds: [] as object[],
  stills: [] as object[],
  tasks: [] as object[],
  games: [] as object[],
}));
vi.mock('../../lib/api/session', () => ({
  useSession: () => ({ data: { user: { id: 'owner' }, session: { id: 's' } } }),
}));
vi.mock('../../routes/games/useGames', () => ({
  useGames: () => ({ data: state.games }),
}));
vi.mock('../game-menu/useTasks', () => ({ useTasks: () => ({ tasks: state.tasks }) }));

const cover = { image: 'https://media.example.test/cover.png' };
beforeEach(() => {
  state.rounds = [];
  state.stills = [];
  state.games = [{ id: 'game', coverUrl: cover.image, logoInArt: true }];
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ rounds: state.rounds, stills: state.stills, pending: 0 })),
  );
});
afterEach(() => vi.unstubAllGlobals());

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
);
const blob = (letter: string) => `sha256:${letter.repeat(64)}`;
const detail = (capturedAt: string) =>
  ({
    media: [{ id: 'm', kind: 'image', blobId: blob('a'), caption: null, capturedAt }],
  }) as unknown as TicketDetailView;
const row = (actor: string, letter: string, at: string) =>
  ({ id: letter, actor, kind: 'image', media: { id: blob(letter) }, at }) as unknown as StreamedChatMessage;
const round = (at: string) => ({
  id: 'r1',
  ticket: '41',
  round: 1,
  postedAt: at,
  question: null,
  decisionIds: [],
  media: [{ kind: 'still', url: 'https://media.example.test/round.png' }],
});
const task = { gameId: 'game', ticket: '41', title: 'Fix door angles' };
const picture = (input: Partial<Parameters<typeof useTaskPicture>[2]>) =>
  renderHook(
    () => useTaskPicture(task, 'owner', { read: useTaskRead(task, 'owner'), rows: [], canRead: true, ...input }),
    { wrapper },
  ).result;

/* Kevin 2026-12-22: "once an agent chat has established a preview screenshot, either defined in the ticket or by the
   agent, replace the game logo with the preview screenshot relevant to the work of the ticket". */
it('shows the game’s cover until the task has a picture of its own', () => {
  expect(picture({}).current).toEqual(cover);
  const own = picture({ detail: detail('2026-12-20T10:00:00Z') }).current;
  expect(own.image).toContain('a'.repeat(64));
  expect(own.logo).toBeUndefined();
});

// Kevin 2026-12-22: "defaults to game logo+thum". A cover painted with the game's name needs no second one.
it('adds the game’s logo where its cover has none', () => {
  const read = () => renderHook(() => useGamePicture('game'), { wrapper }).result.current;
  const logo = 'https://media.example.test/logo.png';
  state.games = [{ id: 'game', coverUrl: cover.image, logoUrl: logo, logoInArt: true }];
  expect(read()).toEqual(cover);
  state.games = [{ id: 'game', coverUrl: cover.image, logoUrl: logo }];
  expect(read()).toEqual({ ...cover, logo });
  state.games = [{ id: 'game', coverUrl: null, logoUrl: logo }];
  expect(read()).toEqual({ logo });
});

it('takes the newest picture, wherever the agent posted it', async () => {
  const early = detail('2026-12-20T10:00:00Z');
  expect(picture({ detail: early, rows: [row('agent', 'b', '2026-12-20T11:00:00Z')] }).current.image).toContain('bbb');
  expect(picture({ detail: early, rows: [row('agent', 'b', '2026-12-20T09:00:00Z')] }).current.image).toContain('aaa');
  state.rounds = [round('2026-12-20T12:00:00Z')];
  const asked = picture({ detail: early });
  await waitFor(() => expect(asked.current.image).toBe('https://media.example.test/round.png'));
  // The ones under "Visual updates", which nobody posts in the chat.
  state.stills = [{ id: 'd', at: '2026-12-20T13:00:00Z', lane: 'Doors', blobId: blob('d') }];
  const saved = picture({ detail: early });
  await waitFor(() => expect(saved.current.image).toContain('ddd'));
});

it('never uses what the creator uploaded, or a review the viewer may not read', async () => {
  expect(picture({ rows: [row('creator', 'c', '2026-12-20T11:00:00Z')] }).current).toEqual(cover);
  state.rounds = [round('2026-12-20T12:00:00Z')];
  const refused = picture({ canRead: false });
  await waitFor(() => expect(fetch).toHaveBeenCalled());
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(refused.current).toEqual(cover);
});

// The orange number on the menu is about other places: this task's own requests are already on screen.
it('counts only the requests that wait outside the task', () => {
  const waiting = (game_id: string, ticket: string) => ({ identity: { source: 'game', game_id, ticket } });
  state.tasks = [waiting('game', '41'), waiting('game', '42'), waiting('other', '41')];
  expect(renderHook(() => useRequestsElsewhere(task, 'owner'), { wrapper }).result.current).toBe(2);
});
