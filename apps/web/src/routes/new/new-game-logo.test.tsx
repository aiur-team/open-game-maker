import { focusManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import type { PropsWithChildren } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

import { useNewGameLogo } from './new-game-logo';

function batch(id: string, status: 'ready' | 'pending' | 'failed' = 'ready') {
  return Response.json({
    id,
    status,
    options:
      status === 'ready'
        ? [0, 1].map((index) => ({
            index,
            url: `/logos/${id}/${index}.png`,
            meta: { aiGenerated: true, source: 'test' },
          }))
        : [],
  });
}

function mount(serve: (path: string, body?: Record<string, unknown>) => Response | Promise<Response>) {
  const requests: { path: string; body?: Record<string, unknown> }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
      requests.push({ path: input, body });
      return serve(input, body);
    }),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const hook = renderHook(({ enabled, title, lookId }) => useNewGameLogo(enabled, title, { lookId }), {
    initialProps: { enabled: true, title: 'Lantern Bay', lookId: 'lantern' },
    wrapper: ({ children }: PropsWithChildren) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  });
  return { ...hook, requests };
}

afterEach(() => {
  cleanup();
  focusManager.setFocused(undefined);
  vi.unstubAllGlobals();
});

it('carries descriptions and catalogue font feedback into refinements while preserving the thread and pick through Talk', async () => {
  let round = 0;
  const { result, requests, rerender } = mount(() => batch(`round-${round++}`));
  await waitFor(() => expect(result.current.selected?.url).toBe('/logos/round-0/0.png'));

  const fonts = {
    like: { id: 'fantasy/storybook', label: 'Storybook' },
    dislike: { id: 'literal/narrow', label: 'Narrow' },
  };
  act(() => result.current.setFonts(fonts));
  await act(() => result.current.send(' Chunky storybook letters '));
  expect(result.current.turns[1]).toMatchObject({ text: 'Chunky storybook letters', fonts });
  await waitFor(() => expect(result.current.selected?.url).toBe('/logos/round-1/0.png'));

  await act(() => result.current.send('Use warm orange.'));
  await waitFor(() => expect(result.current.selected?.url).toBe('/logos/round-2/0.png'));
  expect(requests.map(({ body }) => body)).toEqual([
    { title: 'Lantern Bay', lookId: 'lantern', requestKey: expect.any(String) },
    {
      title: 'Lantern Bay',
      lookId: 'lantern',
      requestKey: expect.any(String),
      messages: ['Chunky storybook letters'],
      fonts: { like: 'fantasy/storybook', dislike: 'literal/narrow' },
    },
    {
      title: 'Lantern Bay',
      lookId: 'lantern',
      requestKey: expect.any(String),
      messages: ['Chunky storybook letters', 'Use warm orange.'],
      fonts: { like: 'fantasy/storybook', dislike: 'literal/narrow' },
    },
  ]);

  act(() => result.current.select('round-2', 1));
  act(() => result.current.confirm('next'));
  rerender({ enabled: false, title: 'Lantern Bay', lookId: 'lantern' });
  expect(result.current.confirmed).toEqual({ title: 'Lantern Bay', selection: { requestId: 'round-2', index: 1 } });
  rerender({ enabled: true, title: 'Lantern Bay', lookId: 'lantern' });
  expect(result.current.selected?.url).toBe('/logos/round-2/1.png');
  expect(result.current.turns).toHaveLength(3);
  expect(requests).toHaveLength(3);

  act(() => result.current.confirm('skip'));
  expect(result.current.confirmed?.selection).toEqual({ requestId: 'round-2', index: 0 });
});

it('clears a prior confirmation and its chat after the title or look changes', async () => {
  const { result, requests, rerender } = mount((_path, body) => batch(String(body?.lookId)));
  await waitFor(() => expect(result.current.selected?.requestId).toBe('lantern'));
  await act(() => result.current.send('Use warm orange.'));
  await waitFor(() => expect(result.current.turns[1]?.status).toBe('ready'));
  act(() => result.current.confirm('next'));
  expect(result.current.confirmed?.selection).toEqual({ requestId: 'lantern', index: 0 });

  rerender({ enabled: false, title: 'Lantern Bay', lookId: 'forest' });
  expect(result.current.confirmed).toBeUndefined();
  expect(result.current.selected).toBeUndefined();

  rerender({ enabled: true, title: 'Moonlit Bay', lookId: 'forest' });
  await waitFor(() => expect(result.current.selected?.requestId).toBe('forest'));
  expect(result.current.turns).toHaveLength(1);
  expect(requests.at(-1)?.body).toEqual({ title: 'Moonlit Bay', lookId: 'forest', requestKey: expect.any(String) });
});

it('uses an independent baseline request key in each wizard', async () => {
  const first = mount(() => batch('first'));
  await waitFor(() => expect(first.result.current.selected?.requestId).toBe('first'));
  const second = mount(() => batch('second'));
  await waitFor(() => expect(second.result.current.selected?.requestId).toBe('second'));

  expect(first.requests[0]?.body?.requestKey).toEqual(expect.any(String));
  expect(second.requests[0]?.body?.requestKey).toEqual(expect.any(String));
  expect(first.requests[0]?.body?.requestKey).not.toEqual(second.requests[0]?.body?.requestKey);
});

it('keeps Skip non-blocking and carries the pending generation once its receipt arrives', async () => {
  let acknowledge!: (response: Response) => void;
  const response = new Promise<Response>((resolve) => {
    acknowledge = resolve;
  });
  const { result, requests, rerender } = mount(() => response);
  act(() => result.current.confirm('skip'));
  rerender({ enabled: false, title: 'Lantern Bay', lookId: 'lantern' });
  expect(result.current.confirmed?.selection).toEqual({ requestKey: requests[0]?.body?.requestKey });
  expect(result.current.selected).toBeUndefined();

  await act(async () => acknowledge(batch('pending', 'pending')));
  await waitFor(() => expect(result.current.confirmed?.selection).toEqual({ requestId: 'pending' }));
});

it('confirms the visible logo on Next and keeps a pending refinement on Skip', async () => {
  const { result } = mount((path, body) =>
    body?.messages || path.endsWith('/pending') ? batch('pending', 'pending') : batch('baseline'),
  );
  await waitFor(() => expect(result.current.selected?.requestId).toBe('baseline'));
  act(() => result.current.confirm('next'));
  expect(result.current.confirmed?.selection).toEqual({ requestId: 'baseline', index: 0 });
  await act(() => result.current.send('Use brighter colors.'));
  await waitFor(() => expect(result.current.turns[1]?.batch?.status).toBe('pending'));

  expect(result.current.selected?.url).toBe('/logos/baseline/0.png');
  act(() => result.current.confirm('next'));
  expect(result.current.confirmed?.selection).toEqual({ requestId: 'baseline', index: 0 });

  act(() => result.current.select('baseline', 1));
  act(() => result.current.confirm('next'));
  expect(result.current.confirmed?.selection).toEqual({ requestId: 'baseline', index: 1 });

  act(() => result.current.confirm('skip'));
  expect(result.current.confirmed?.selection).toEqual({ requestId: 'pending', fallbackRequestId: 'baseline' });
  await expect(result.current.finishSelection('Lantern Bay')).resolves.toEqual({
    requestId: 'pending',
    fallbackRequestId: 'baseline',
  });
});

it('uses the same message and request key if Finish needs a still-unacknowledged chat request', async () => {
  let handleChat = 0;
  const waiting = new Promise<Response>(() => {});
  const { result, requests } = mount((_path, body) => {
    if (!body?.messages) return batch('default');
    return ++handleChat === 1 ? waiting : batch('directed', 'pending');
  });
  await waitFor(() => expect(result.current.selected?.requestId).toBe('default'));
  await act(() => result.current.send('Use brighter colors.'));
  await waitFor(() => expect(handleChat).toBe(1));
  act(() => result.current.confirm('skip'));
  await expect(result.current.finishSelection('Lantern Bay')).resolves.toEqual({
    requestId: 'directed',
    fallbackRequestId: 'default',
  });
  expect(requests[2]?.body).toEqual(requests[1]?.body);
});

it('keeps an unacknowledged baseline when the skipped refinement fails before Finish', async () => {
  const waiting = new Promise<Response>(() => {});
  let completeRefinement!: (response: Response) => void;
  const refinement = new Promise<Response>((resolve) => {
    completeRefinement = resolve;
  });
  const { result, requests } = mount((path, body) => {
    if (path.endsWith('/refinement')) return refinement;
    return body?.messages ? batch('refinement', 'pending') : waiting;
  });
  await act(() => result.current.send('Use brighter colors.'));
  await waitFor(() => expect(result.current.turns[1]?.status).toBe('pending'));
  const fallbackRequestId = requests.find(({ body }) => body && !body.messages)?.body?.requestKey;
  expect(fallbackRequestId).toEqual(expect.any(String));
  act(() => result.current.confirm('skip'));

  await act(async () => completeRefinement(batch('refinement', 'failed')));
  await waitFor(() => expect(result.current.turns[1]?.status).toBe('failed'));
  await expect(result.current.finishSelection('Lantern Bay')).resolves.toEqual({
    requestId: 'refinement',
    fallbackRequestId,
  });
});

it('keeps each earlier request as a fallback when Skip leaves multiple batches pending', async () => {
  const waiting = new Promise<Response>(() => {});
  const { result, requests } = mount((_path, body) => {
    if (!body?.messages) return waiting;
    return batch((body.messages as string[]).length === 1 ? 'earlier' : 'latest', 'pending');
  });
  await act(() => result.current.send('Use brighter colors.'));
  await waitFor(() => expect(result.current.turns[1]?.batch?.id).toBe('earlier'));
  await act(() => result.current.send('Add a gold outline.'));
  await waitFor(() => expect(result.current.turns[2]?.batch?.id).toBe('latest'));
  const baselineKey = requests.find(({ body }) => body && !body.messages)?.body?.requestKey;
  expect(baselineKey).toEqual(expect.any(String));

  act(() => result.current.confirm('skip'));
  const selection = { requestId: 'latest', fallbackRequestIds: [baselineKey, 'earlier'] };
  expect(result.current.confirmed?.selection).toEqual(selection);
  await expect(result.current.finishSelection('Lantern Bay')).resolves.toEqual(selection);
});

it('makes another logo request when Finish retries a retitled batch that reported failure', async () => {
  let attempts = 0;
  const { result, requests } = mount((_path, body) => {
    if (body?.title !== 'New Title') return batch(body?.messages ? 'refinement' : 'baseline');
    return ++attempts === 1 ? batch('failed', 'failed') : batch('retried');
  });
  await waitFor(() => expect(result.current.selected?.requestId).toBe('baseline'));
  await act(() => result.current.send('Use brighter colors.'));
  await waitFor(() => expect(result.current.turns[1]?.status).toBe('ready'));
  act(() => result.current.confirm('next'));

  await expect(result.current.finishSelection('New Title')).resolves.toEqual({ requestId: 'failed' });
  await expect(result.current.finishSelection('New Title')).resolves.toEqual({ requestId: 'retried' });
  const retitled = requests.filter(({ body }) => body?.title === 'New Title').map(({ body }) => body);
  expect(retitled).toEqual([
    expect.objectContaining({ requestKey: expect.any(String), messages: ['Use brighter colors.'] }),
    expect.objectContaining({ requestKey: expect.any(String), messages: ['Use brighter colors.'] }),
  ]);
  expect(retitled[0]?.requestKey).not.toEqual(retitled[1]?.requestKey);
});

it('keeps the exact chat request key when Finish cannot reach the logo endpoint', async () => {
  const waiting = new Promise<Response>(() => {});
  let handleChat = 0;
  const { result, requests } = mount((_path, body) => {
    if (!body?.messages) return batch('default');
    if (++handleChat === 1) return waiting;
    throw new TypeError('Network unavailable');
  });
  await waitFor(() => expect(result.current.selected?.requestId).toBe('default'));
  await act(() => result.current.send('Use brighter colors.'));
  await waitFor(() => expect(handleChat).toBe(1));
  act(() => result.current.confirm('skip'));

  await expect(result.current.finishSelection('Lantern Bay')).resolves.toEqual({
    requestKey: requests[1]?.body?.requestKey,
    fallbackRequestId: 'default',
  });
  expect(requests[1]?.body?.requestKey).toEqual(expect.any(String));
  expect(requests[2]?.body).toEqual(requests[1]?.body);
});

it('makes a stalled refinement retryable while another turn is still pending', async () => {
  vi.useFakeTimers();
  try {
    const waiting = new Promise<Response>(() => {});
    const { result } = mount((path, body) => {
      if (path.endsWith('/baseline')) return batch('baseline', 'pending');
      return body?.messages ? waiting : batch('baseline', 'pending');
    });
    await act(() => vi.advanceTimersByTimeAsync(10));
    expect(result.current.turns[0]?.status).toBe('pending');
    await act(() => result.current.send('Use brighter colors.'));
    await act(() => vi.advanceTimersByTimeAsync(10_010));
    expect(result.current.turns[1]).toMatchObject({ status: 'failed', fetching: false });
    expect(result.current.turns[0]?.status).toBe('pending');
    act(() => result.current.retry(1));
    await act(() => vi.advanceTimersByTimeAsync(10));
    expect(result.current.turns[1]?.fetching).toBe(true);
  } finally {
    vi.useRealTimers();
  }
});

it('resumes a sent message after sign-in using the same request key and requeues a failed render on explicit retry', async () => {
  let signedIn = false;
  const { result, requests } = mount((_path, body) => {
    if (!body?.messages) return batch('baseline');
    if (!signedIn) return Response.json({ error: 'fresh_sign_in_required' }, { status: 401 });
    return body.refresh ? batch('retry') : batch('failed', 'failed');
  });
  await waitFor(() => expect(result.current.selected?.requestId).toBe('baseline'));
  await act(() => result.current.send('Make it bright.'));
  await waitFor(() => expect(result.current.turns[1]?.signInRequired).toBe(true));

  act(() => focusManager.setFocused(false));
  signedIn = true;
  act(() => focusManager.setFocused(true));
  await waitFor(() => expect(result.current.turns[1]?.batch?.status).toBe('failed'));
  expect(requests[1]?.body).toEqual(requests[2]?.body);

  act(() => result.current.retry(1));
  await waitFor(() => expect(result.current.selected?.requestId).toBe('retry'));
  expect(requests[3]?.body).toMatchObject({ messages: ['Make it bright.'], refresh: true });
  expect(requests[3]?.body?.requestKey).not.toEqual(requests[1]?.body?.requestKey);
  expect(result.current.turns).toHaveLength(2);
});
