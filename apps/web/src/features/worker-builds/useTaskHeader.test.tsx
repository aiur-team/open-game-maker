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
  media: [] as object[],
}));
vi.mock('../../lib/api/session', () => ({
  useSession: () => ({ data: { user: { id: 'owner' }, session: { id: 's' } } }),
}));
vi.mock('../../routes/games/useGames', () => ({
  useGames: () => ({ data: state.games }),
}));
vi.mock('../game-menu/useTasks', () => ({
  useTasks: (owner?: string) => ({ tasks: owner ? state.tasks : [] }),
}));

const cover = { image: 'https://media.example.test/cover.png' };
beforeEach(() => {
  state.rounds = [];
  state.stills = [];
  state.media = [];
  state.games = [{ id: 'game', coverUrl: cover.image, logoInArt: true }];
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      Response.json(
        { rounds: state.rounds, stills: state.stills, media: state.media, pending: 0 },
        { headers: { 'x-ogm-user-id': 'owner' } },
      ),
    ),
  );
});
afterEach(() => vi.unstubAllGlobals());

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
);
const blob = (letter: string) => `sha256:${letter.repeat(64)}`;
const detail = (capturedAt?: string) => ({
  data: {
    media: capturedAt ? [{ id: 'm', kind: 'image', blobId: blob('a'), caption: null, capturedAt }] : [],
  } as unknown as TicketDetailView,
  failed: false,
});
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
    () =>
      useTaskPicture(task, 'owner', {
        read: useTaskRead(task, 'owner'),
        detail: detail(),
        rows: [],
        canRead: true,
        ...input,
      }),
    { wrapper },
  ).result;

/* Kevin 2026-12-22: "once an agent chat has established a preview screenshot, either defined in the ticket or by the
   agent, replace the game logo with the preview screenshot relevant to the work of the ticket". */
it('shows the game’s cover for a task without a picture of its own', async () => {
  const none = picture({});
  await waitFor(() => expect(none.current).toEqual(cover));
  const own = picture({ detail: detail('2026-12-20T10:00:00Z') });
  await waitFor(() => expect(own.current.image).toContain('a'.repeat(64)));
  expect(own.current.logo).toBeUndefined();
});

// A cover, or an older picture, that is swapped as soon as the next read answers reads as a flicker.
it.each([
  ['its details load', { detail: { failed: false }, rows: [row('agent', 'b', '2026-12-20T11:00:00Z')] }],
  ['it is unknown whether the viewer may see its reviews', { canRead: undefined }],
])('shows no picture while %s', async (_, input) => {
  state.rounds = [round('2026-12-20T12:00:00Z')];
  const waiting = picture(input);
  // The rounds and the stills answer, so that a picture which must not show yet had its chance.
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(waiting.current).toEqual({});
});

it('shows the game’s cover when the task’s details cannot be read', async () => {
  const failed = picture({ detail: { failed: true } });
  await waitFor(() => expect(failed.current).toEqual(cover));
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
  const later = picture({ detail: early, rows: [row('agent', 'b', '2026-12-20T11:00:00Z')] });
  await waitFor(() => expect(later.current.image).toContain('bbb'));
  const before = picture({ detail: early, rows: [row('agent', 'b', '2026-12-20T09:00:00Z')] });
  await waitFor(() => expect(before.current.image).toContain('aaa'));
  state.rounds = [round('2026-12-20T12:00:00Z')];
  const asked = picture({ detail: early });
  await waitFor(() => expect(asked.current.image).toBe('https://media.example.test/round.png'));
  // The ones under "Visual updates", which nobody posts in the chat.
  state.stills = [{ id: 'd', at: '2026-12-20T13:00:00Z', lane: 'Doors', blobId: blob('d') }];
  const saved = picture({ detail: early });
  await waitFor(() => expect(saved.current.image).toContain('ddd'));
});

it('never uses what the creator uploaded, or a review the viewer may not read', async () => {
  const uploaded = picture({ rows: [row('creator', 'c', '2026-12-20T11:00:00Z')] });
  await waitFor(() => expect(uploaded.current).toEqual(cover));
  state.rounds = [round('2026-12-20T12:00:00Z')];
  const refused = picture({ canRead: false });
  await waitFor(() => expect(refused.current).toEqual(cover));
});

// The orange number on the menu is about other places: this task's own requests are already on screen.
it('counts only the requests that wait outside the task', () => {
  const waiting = (game_id: string, ticket: string) => ({ identity: { source: 'game', game_id, ticket } });
  state.tasks = [waiting('game', '41'), waiting('game', '42'), waiting('other', '41')];
  const count = (target: typeof task | undefined, viewer: string) =>
    renderHook(() => useRequestsElsewhere(target, viewer), { wrapper }).result.current;
  expect(count(task, 'owner')).toBe(2);
  // A job still waiting for its task has no requests of its own.
  expect(count(undefined, 'owner')).toBe(3);
  expect(count(task, 'someone else')).toBe(0);
});

it('shows what the creator chose before anything newer, to those who may see the task’s reviews', async () => {
  state.media = [{ kind: 'image', blobId: blob('c'), capturedAt: '2026-12-20T09:00:00Z', from: 'chosen' }];
  const newer = detail('2026-12-20T10:00:00Z');
  const chosen = picture({ detail: newer });
  await waitFor(() => expect(chosen.current.image).toContain('c'.repeat(64)));
  /* Nothing newer shows first, only to be swapped. */
  const seen: unknown[] = [];
  const { unmount } = renderHook(
    () =>
      seen.push(
        useTaskPicture(task, 'owner', { read: useTaskRead(task, 'owner'), detail: newer, rows: [], canRead: true })
          .image,
      ),
    { wrapper },
  );
  await waitFor(() => expect(seen.at(-1)).toContain('c'.repeat(64)));
  expect(seen.filter((image) => image && !String(image).includes('c'.repeat(64)))).toEqual([]);
  unmount();
  const player = picture({ detail: newer, canRead: false });
  await waitFor(() => expect(player.current.image).toContain('a'.repeat(64)));
});

it('shows the picture of a question that waits, asked after the last choice', async () => {
  state.media = [{ kind: 'image', blobId: blob('c'), capturedAt: '2026-12-20T09:00:00Z', from: 'chosen' }];
  const ask = (opened_at: string, ticket = '41') => ({
    identity: { source: 'game', game_id: 'game', ticket, command_id: 'dec_1' },
    kind: 'command',
    command: {
      ...{
        game_id: 'game',
        ticket,
        decision_id: 'dec_1',
        command_id: 'dec_1',
        version: 1,
        question: 'Which?',
        opened_at,
      },
      options: [{ id: 'a', label: 'A', media: { url: 'https://media.example.test/asked.png', width: 8, height: 8 } }],
    },
  });
  state.tasks = [ask('2026-12-20T10:00:00Z', '40')];
  const other = picture({});
  await waitFor(() => expect(other.current.image).toContain('c'.repeat(64)));
  state.tasks = [ask('2026-12-20T10:00:00Z')];
  const asked = picture({});
  await waitFor(() => expect(asked.current.image).toContain('asked.png'));
});
