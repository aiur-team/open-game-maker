import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import type { PropsWithChildren } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

import { wizardMemory, WizardMemoryContext } from '../../features/scope-chat/wizard-memory';
import { notifyState } from '../../lib/notify/slice';
import { useNewGameImages } from './new-game-images';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

type Answer = (path: string, body?: Record<string, unknown>) => Response;
const batch = (id: string, status: 'ready' | 'pending' | 'failed' = 'ready', aiGenerated = true) => {
  const option = { index: 0, url: `/logos/${id}/0.png`, meta: { aiGenerated, source: 'test' } };
  return Response.json({ id, status, options: status === 'ready' ? [option] : [], reason: 'daily_limit' });
};
const refusal = (status: number) => new Response('{}', { status });

/** New Game with what this device kept; `answer` is the service for the logo with the new name. */
function open(answer: Answer, resume = false, aiGenerated = true) {
  const posts: Record<string, unknown>[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string, init?: RequestInit) => {
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
      if (body) posts.push(body);
      return body?.title === 'Lantern Bay' ? batch('old', 'ready', aiGenerated) : answer(path, body);
    }),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const memory = wizardMemory('creator', resume);
  const { result } = renderHook(() => useNewGameImages(true, 'Lantern Bay', { lookId: 'lantern' }), {
    wrapper: ({ children }: PropsWithChildren) => (
      <QueryClientProvider client={client}>
        <WizardMemoryContext.Provider value={memory}>{children}</WizardMemoryContext.Provider>
      </QueryClientProvider>
    ),
  });
  return {
    posts,
    result,
    offer: (title = 'Goblin Feast') => result.current.renamed(title),
    finish: (title = 'Goblin Feast') => result.current.finishSelection(title),
  };
}

async function withLogo(answer: Answer = () => batch('new'), aiGenerated = true) {
  const wizard = open(answer, false, aiGenerated);
  await act(() => wizard.result.current.send('Copper letters'));
  await waitFor(() => expect(wizard.result.current.selected?.requestId).toBe('old'));
  act(() => wizard.result.current.confirm('next'));
  return wizard;
}

const old = { requestId: 'old', index: 0 };
const made = { requestId: 'new', index: 0 };

it('changes the name on the old logo with one tap, and the game takes the one the maker picks', async () => {
  const { posts, offer, finish } = await withLogo();
  expect(offer()).toMatchObject({ working: false, made: undefined, taken: false });
  expect(posts).toHaveLength(1);

  act(() => offer()!.make());
  act(() => offer()!.make());
  expect(offer()).toMatchObject({ working: true, taken: false });
  await waitFor(() => expect(offer()?.made?.url).toBe('/logos/new/0.png'));
  expect(posts.slice(1)).toEqual([
    expect.objectContaining({ title: 'Goblin Feast', lookId: 'lantern', base: old, messages: [expect.any(String)] }),
  ]);

  // The old one stays until the maker takes the new one.
  await expect(finish()).resolves.toEqual(old);
  act(() => offer()!.take(true));
  await expect(finish()).resolves.toEqual(made);
  act(() => offer()!.take(false));
  await expect(finish()).resolves.toEqual(old);

  // Another rename is another name on the logo.
  act(() => offer()!.take(true));
  expect(offer('Goblin Party')).toMatchObject({ working: false, made: undefined, taken: false });
  await expect(finish('Goblin Party')).resolves.toEqual(old);
});

it('offers nothing while the name is the same, or for an uploaded logo', async () => {
  expect((await withLogo()).offer('Lantern Bay')).toBeUndefined();
  cleanup();
  expect((await withLogo(undefined, false)).offer()).toBeUndefined();
});

it('keeps the old logo when the new one fails, says why, and makes another on the next tap', async () => {
  const { posts, offer, finish } = await withLogo(() => batch('new', 'failed'));
  act(() => offer()!.make());
  await waitFor(() =>
    expect(notifyState().toasts.at(-1)?.text).toBe('The daily image limit has been reached. Try again later.'),
  );
  expect(offer()).toMatchObject({ working: false, made: undefined });
  await expect(finish()).resolves.toEqual(old);
  act(() => offer()!.make());
  await waitFor(() => expect(posts).toHaveLength(3));
  expect(posts[2]!.requestKey).not.toBe(posts[1]!.requestKey);
});

it('asks for the same image again after an answer got lost or a check was refused', async () => {
  const answers = [() => refusal(503), () => batch('new', 'pending'), () => refusal(404), () => batch('new')];
  const { posts, offer } = await withLogo(() => answers.shift()!());
  act(() => offer()!.make());
  await waitFor(() => expect(offer()?.working).toBe(false));
  act(() => offer()!.make());
  await waitFor(() => expect(answers).toHaveLength(1), { timeout: 4000 });
  await waitFor(() => expect(offer()?.working).toBe(false));
  act(() => offer()!.make());
  await waitFor(() => expect(offer()?.made?.url).toBe('/logos/new/0.png'));
  expect(posts).toHaveLength(3);
  expect(posts[2]!.requestKey).toBe(posts[1]!.requestKey);
});

it('keeps the taken logo through a refresh, even while the service does not answer', async () => {
  const before = await withLogo();
  act(() => before.offer()!.make());
  await waitFor(() => expect(before.offer()?.made?.url).toBeDefined());
  act(() => before.offer()!.take(true));
  cleanup();

  const after = open(() => refusal(503), true);
  await expect(after.finish()).resolves.toEqual(made);
  await waitFor(() => expect(after.offer()).toMatchObject({ made, taken: true, working: false }));
});
