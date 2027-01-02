import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { notifyState } from '../../lib/notify/slice';
import { GameDetail } from './GameDetail';
import type { GameSummary } from './types';

vi.mock('./RequestButton', () => ({ RequestButton: () => null }));
vi.mock('../../features/game-menu/family/GameTools', () => ({ CogTools: () => null }));
const close = vi.fn();

afterEach(() => {
  cleanup();
  close.mockClear();
  vi.unstubAllGlobals();
  localStorage.clear();
});

const old = { requestId: 'old', index: 0 };
const made = { requestId: 'new', index: 0 };
const game: GameSummary = {
  canManageAccess: true,
  id: 'g',
  title: 'Goblin Feast',
  ownerId: 'o',
  repo: null,
  createdAt: '',
};
const renamed: GameSummary = {
  ...game,
  renamedLogo: {
    ...old,
    background: 'plate',
    url: '/old.png',
    title: 'Goblin Cellar',
    look: { lookId: 'kaykit', vibe: 'Spooky' },
  },
};

function open(shown: GameSummary, answer: () => Response | Promise<Response> = () => Response.json({})) {
  const sent: { method: string; path: string; body?: Record<string, unknown> }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string, init?: RequestInit) => {
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
      if (body) sent.push({ method: init!.method!, path, body });
      if (!path.endsWith('/new-game/logos')) return answer();
      const option = { index: 0, url: '/new.png', meta: { aiGenerated: true, source: 'test' } };
      return Response.json({ id: 'new', status: 'ready', options: [option] });
    }),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const page = (value: GameSummary) => (
    <QueryClientProvider client={client}>
      <GameDetail game={value} canManage initialCogOpen onClose={close} />
    </QueryClientProvider>
  );
  const { rerender } = render(page(shown));
  const media = within(document.querySelector<HTMLElement>('.games-spotlight-media')!);
  return { sent, media, show: (value: GameSummary) => rerender(page(value)) };
}
const name = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Name' });

it('saves the name alone when the maker leaves the field, and never an empty one', async () => {
  const { sent, media } = open(game);
  fireEvent.change(name(), { target: { value: '  ' } });
  fireEvent.blur(name());
  expect(name()).toHaveValue('Goblin Feast');
  fireEvent.change(name(), { target: { value: 'Goblin Party ' } });
  fireEvent.blur(name());
  await waitFor(() =>
    expect(sent).toEqual([{ method: 'PATCH', path: '/api/v1/games/g', body: { title: 'Goblin Party' } }]),
  );
  // A logo that has the name, or that the service did not make, gets no offer.
  expect(media.queryByRole('button')).toBeNull();
});

it('makes one logo with the new name from the old one, and each choice is the logo of the game', async () => {
  const { sent, media, show } = open(renamed);
  const choose = (label: string) => fireEvent.click(media.getByRole('button', { name: label }));
  choose('New logo');
  expect(await media.findByRole('button', { name: 'Old logo' })).toHaveAttribute('aria-pressed', 'true');
  expect(sent).toEqual([
    {
      method: 'POST',
      path: '/api/v1/new-game/logos',
      body: expect.objectContaining({ title: 'Goblin Feast', lookId: 'kaykit', vibe: 'Spooky', base: old }),
    },
  ]);

  choose('New logo');
  await waitFor(() =>
    expect(sent.at(-1)).toMatchObject({ method: 'PATCH', body: { logo: { ...made, background: 'plate' } } }),
  );
  // The game has the new logo now; these settings still offer the way back.
  show({ ...renamed, renamedLogo: undefined });
  await waitFor(() => expect(media.getByRole('button', { name: 'New logo' })).toHaveAttribute('aria-pressed', 'true'));
  choose('Old logo');
  await waitFor(() =>
    expect(sent.at(-1)).toMatchObject({ method: 'PATCH', body: { logo: { ...old, background: 'plate' } } }),
  );
});

it('waits for the game before it offers a third logo, so that one starts from the logo just taken', async () => {
  let answer = () => Promise.resolve(Response.json({}));
  const { sent, media, show } = open(renamed, () => answer());
  fireEvent.click(media.getByRole('button', { name: 'New logo' }));
  await media.findByRole('button', { name: 'Old logo' });
  fireEvent.click(media.getByRole('button', { name: 'New logo' }));
  await waitFor(() => expect(sent).toHaveLength(2));
  show({ ...renamed, renamedLogo: undefined });
  answer = () => new Promise(() => {});
  fireEvent.change(name(), { target: { value: 'Goblin Party' } });
  fireEvent.submit(name().form!);
  await waitFor(() => expect(sent).toHaveLength(3));
  expect(media.queryByRole('button', { name: 'New logo' })).toBeNull();
});

it('keeps the old logo when the choice could not be saved', async () => {
  const { media } = open(renamed, () => new Response('{}', { status: 503 }));
  fireEvent.click(media.getByRole('button', { name: 'New logo' }));
  await media.findByRole('button', { name: 'Old logo' });
  fireEvent.click(media.getByRole('button', { name: 'New logo' }));
  await waitFor(() => expect(notifyState().toasts.at(-1)?.text).toBe('Could not change the logo. Try again.'));
  expect(media.getByRole('button', { name: 'Old logo' })).toHaveAttribute('aria-pressed', 'true');
});

it('asks for the name just typed, and for the same image again after the page was closed', async () => {
  const { sent, media } = open(renamed);
  fireEvent.change(name(), { target: { value: 'Goblin Party' } });
  fireEvent.click(media.getByRole('button', { name: 'New logo' }));
  await waitFor(() => expect(sent).toHaveLength(2));
  expect(sent.map(({ body }) => body!.title)).toEqual(['Goblin Party', 'Goblin Party']);
  cleanup();

  const later = open({ ...renamed, title: 'Goblin Party' });
  expect(await later.media.findByRole('button', { name: 'Old logo' })).toHaveAttribute('aria-pressed', 'true');
  const asked = sent.find(({ method }) => method === 'POST')!;
  expect(later.sent).toEqual([asked]);
});

it('saves every name in turn, and never one the maker did not type', async () => {
  const answers: ((value: Response) => void)[] = [];
  const { sent, show } = open(game, () => new Promise<Response>((resolve) => answers.push(resolve)));
  const type = (value: string) => {
    fireEvent.change(name(), { target: { value } });
    fireEvent.submit(name().form!);
  };
  type('Goblin Prty');
  type('Goblin Party');
  await waitFor(() => expect(sent).toHaveLength(1));
  answers[0]!(Response.json({}));
  await waitFor(() => expect(sent.map(({ body }) => body!.title)).toEqual(['Goblin Prty', 'Goblin Party']));
  answers[1]!(Response.json({}));
  // Renamed in another tab: leaving the field here does not take that back.
  show({ ...game, title: 'Goblin Ball' });
  await waitFor(() => expect(name()).toHaveValue('Goblin Ball'));
  fireEvent.blur(name());
  expect(sent).toHaveLength(2);
});

it('takes back the typing on Escape, then closes only the settings', () => {
  open(game);
  fireEvent.change(name(), { target: { value: 'Oops' } });
  fireEvent.keyDown(name(), { key: 'Escape' });
  expect(name()).toHaveValue('Goblin Feast');
  fireEvent.keyDown(name(), { key: 'Escape' });
  expect(screen.queryByRole('textbox', { name: 'Name' })).toBeNull();
  expect(close).not.toHaveBeenCalled();
});

it('shows only the title to whoever lacks the rights of the owner', () => {
  open({ ...renamed, canManageAccess: false, canManageRelease: true });
  expect(screen.getByRole('heading', { name: 'Goblin Feast' })).toBeVisible();
  expect(screen.queryByRole('textbox', { name: 'Name' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'New logo' })).toBeNull();
});
