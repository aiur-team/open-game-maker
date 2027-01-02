import { focusManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import type { PropsWithChildren } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

import { wizardMemory, WizardMemoryContext } from '../../features/scope-chat/wizard-memory';
import { useNewGameLogo } from './new-game-logo';

function batch(id: string, status: 'ready' | 'pending' | 'failed' = 'ready') {
  return Response.json({
    id,
    status,
    options:
      status === 'ready' ? [{ index: 0, url: `/logos/${id}/0.png`, meta: { aiGenerated: true, source: 'test' } }] : [],
  });
}

function mount(
  serve: (path: string, body?: Record<string, unknown>) => Response | Promise<Response>,
  memory = wizardMemory('creator', false),
) {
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
    wrapper: ({ children }: PropsWithChildren) => (
      <QueryClientProvider client={client}>
        <WizardMemoryContext.Provider value={memory}>{children}</WizardMemoryContext.Provider>
      </QueryClientProvider>
    ),
  });
  return { ...hook, requests };
}

afterEach(() => {
  cleanup();
  focusManager.setFocused(undefined);
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 20)));

// Kevin, 2026-12-20: a chat. "the user could go back and tell it to make some changes ... iteration over that image":
// nothing is made until the creator sends a message, and each message edits the image on screen.
it('posts nothing on open, then each message edits the logo on screen, with an image only in its own message', async () => {
  let round = 0;
  const { result, requests } = mount(() => batch(`round-${round++}`));
  await settle();
  expect(requests).toHaveLength(0);
  expect(result.current.selected).toBeUndefined();

  const image = { mime: 'image/png', data: 'iVBORw0KGgo=' };
  await act(() => result.current.send(' Chunky storybook letters ', image));
  expect(result.current.turns[1]).toMatchObject({ text: 'Chunky storybook letters', image });
  await waitFor(() => expect(result.current.selected?.url).toBe('/logos/round-0/0.png'));
  await act(() => result.current.send('Use warm orange.'));
  await waitFor(() => expect(result.current.selected?.url).toBe('/logos/round-1/0.png'));
  expect(requests.map(({ body }) => body)).toEqual([
    {
      title: 'Lantern Bay',
      lookId: 'lantern',
      requestKey: expect.any(String),
      messages: ['Chunky storybook letters'],
      image,
    },
    {
      title: 'Lantern Bay',
      lookId: 'lantern',
      requestKey: expect.any(String),
      messages: ['Chunky storybook letters', 'Use warm orange.'],
      base: { requestId: 'round-0', index: 0 },
    },
  ]);

  // Tapping an older thumbnail shows it, and the next message edits that version; the newest image then shows.
  act(() => result.current.select('round-0', 0));
  expect(result.current.selected?.url).toBe('/logos/round-0/0.png');
  await act(() => result.current.send('Bigger letters.'));
  expect(requests[2]?.body).toMatchObject({ base: { requestId: 'round-0', index: 0 } });
  await waitFor(() => expect(result.current.selected?.url).toBe('/logos/round-2/0.png'));

  act(() => result.current.confirm('next'));
  expect(result.current.confirmed).toEqual({ title: 'Lantern Bay', selection: { requestId: 'round-2', index: 0 } });
  // Coming back from the Background tab, a further message still shows its new image.
  await act(() => result.current.send('Add a moon.'));
  await waitFor(() => expect(result.current.selected?.url).toBe('/logos/round-3/0.png'));
  expect(result.current.turns).toHaveLength(5);
  expect(requests).toHaveLength(4);
});

// The tab can reload with the wizard open (#3257). The service has the photo, and one could fill the tab's storage.
const photo = { mime: 'image/png', data: 'iVBORw0KGgo=' };

it('keeps its messages and pick through a refresh, without storing the photo', async () => {
  const serve = (_path: string, body?: Record<string, unknown>) =>
    batch(`round-${body ? (body.messages as string[]).length : 1}`);
  const { result, requests, unmount } = mount(serve);
  await act(() => result.current.send('Like this.', photo));
  await act(() => result.current.send('Bigger letters.'));
  await waitFor(() => expect(result.current.selected?.url).toBe('/logos/round-2/0.png'));
  act(() => result.current.select('round-1', 0));
  expect(JSON.stringify(Object.values(sessionStorage))).not.toContain(photo.data);
  unmount();

  const refreshed = mount(serve, wizardMemory('creator', true));
  await waitFor(() => expect(refreshed.result.current.selected?.url).toBe('/logos/round-1/0.png'));
  expect(refreshed.result.current.turns.map(({ text }) => text)).toEqual([undefined, 'Like this.', 'Bigger letters.']);
  // With the same keys the service gives back the images it already made. The photo's message is only looked up.
  const [liked, bigger] = requests.map(({ body }) => String(body?.requestKey));
  expect(refreshed.requests).toEqual([
    { path: expect.stringContaining(`/new-game/logos/${liked}`), body: undefined },
    { path: expect.anything(), body: expect.objectContaining({ requestKey: bigger }) },
  ]);
});

// A phone can drop the tab while the photo uploads. Sent again without it, the message would make some other logo.
it('asks for the photo again when a refresh came before the service had it', async () => {
  const { result, unmount } = mount(() => new Promise<Response>(() => undefined));
  await act(() => result.current.send('Like this.', photo));
  unmount();

  const missing = () => Response.json({ error: 'logo_request_not_found' }, { status: 404 });
  const refreshed = mount((_path, body) => (body ? batch('words') : missing()), wizardMemory('creator', true));
  await waitFor(() =>
    expect(refreshed.result.current.turns.at(-1)).toMatchObject({
      text: 'Like this.',
      status: 'failed',
      reason: 'photo_lost',
    }),
  );
  expect(refreshed.requests.map(({ body }) => body)).toEqual([undefined]);

  // Finish still needs a logo. Made under the photo message's key, it would later show as the answer to the photo.
  act(() => refreshed.result.current.confirm('skip'));
  await expect(refreshed.result.current.finishSelection('Lantern Bay')).resolves.toEqual({ requestId: 'words' });
  const lost = refreshed.requests[0]!.path.split('/').at(-1);
  const made = refreshed.requests.flatMap(({ body }) => body ?? []);
  expect(made).toEqual([
    expect.objectContaining({ messages: ['Like this.'], requestKey: expect.not.stringMatching(lost!) }),
  ]);
});

it('clears a prior confirmation and its chat after the title or look changes', async () => {
  const { result, requests, rerender } = mount((_path, body) => batch(String(body?.lookId)));
  await act(() => result.current.send('Use warm orange.'));
  await waitFor(() => expect(result.current.turns[1]?.status).toBe('ready'));
  act(() => result.current.confirm('next'));
  expect(result.current.confirmed?.selection).toEqual({ requestId: 'lantern', index: 0 });

  rerender({ enabled: false, title: 'Lantern Bay', lookId: 'forest' });
  expect(result.current.confirmed).toBeUndefined();
  expect(result.current.selected).toBeUndefined();
  rerender({ enabled: true, title: 'Moonlit Bay', lookId: 'forest' });
  await settle();
  expect(result.current.turns.filter(({ id }) => id !== 0)).toHaveLength(0);
  expect(requests).toHaveLength(1);
});

it('uses an independent default request key in each wizard when Finish makes the skipped logo', async () => {
  const keys: unknown[] = [];
  for (const id of ['first', 'second']) {
    const wizard = mount(() => batch(id));
    act(() => wizard.result.current.confirm('skip'));
    await expect(wizard.result.current.finishSelection('Lantern Bay')).resolves.toEqual({ requestId: id });
    expect(wizard.requests).toEqual([
      { path: expect.any(String), body: { title: 'Lantern Bay', lookId: 'lantern', requestKey: expect.any(String) } },
    ]);
    keys.push(wizard.requests[0]?.body?.requestKey);
  }
  expect(keys[0]).not.toEqual(keys[1]);
});

it('keeps Skip non-blocking and carries the pending generation once its receipt arrives', async () => {
  let acknowledge!: (response: Response) => void;
  const response = new Promise<Response>((resolve) => {
    acknowledge = resolve;
  });
  const { result, requests, rerender } = mount(() => response);
  await act(() => result.current.send('A lantern.'));
  await waitFor(() => expect(requests).toHaveLength(1));
  act(() => result.current.confirm('skip'));
  rerender({ enabled: false, title: 'Lantern Bay', lookId: 'lantern' });
  expect(result.current.confirmed?.selection).toEqual({ requestKey: requests[0]?.body?.requestKey });
  expect(result.current.selected).toBeUndefined();

  await act(async () => acknowledge(batch('pending', 'pending')));
  await waitFor(() => expect(result.current.confirmed?.selection).toEqual({ requestId: 'pending' }));
});

it('confirms the visible logo on Next and keeps a pending refinement on Skip', async () => {
  const { result } = mount((path, body) =>
    (body?.messages as string[] | undefined)?.length === 2 || path.endsWith('/pending')
      ? batch('pending', 'pending')
      : batch('baseline'),
  );
  await act(() => result.current.send('A lantern.'));
  await waitFor(() => expect(result.current.selected?.requestId).toBe('baseline'));
  act(() => result.current.confirm('next'));
  expect(result.current.confirmed?.selection).toEqual({ requestId: 'baseline', index: 0 });
  await act(() => result.current.send('Use brighter colors.'));
  await waitFor(() => expect(result.current.turns[2]?.batch?.status).toBe('pending'));

  expect(result.current.selected?.url).toBe('/logos/baseline/0.png');
  act(() => result.current.confirm('next'));
  expect(result.current.confirmed?.selection).toEqual({ requestId: 'baseline', index: 0 });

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
    if ((body?.messages as string[]).length === 1) return batch('default');
    return ++handleChat === 1 ? waiting : batch('directed', 'pending');
  });
  await act(() => result.current.send('A lantern.'));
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

it('keeps an unacknowledged earlier message when the skipped refinement fails before Finish', async () => {
  const waiting = new Promise<Response>(() => {});
  let completeRefinement!: (response: Response) => void;
  const refinement = new Promise<Response>((resolve) => {
    completeRefinement = resolve;
  });
  const { result, requests } = mount((path, body) => {
    if (path.endsWith('/refinement')) return refinement;
    return (body?.messages as string[]).length === 2 ? batch('refinement', 'pending') : waiting;
  });
  await act(() => result.current.send('A lantern.'));
  await act(() => result.current.send('Use brighter colors.'));
  await waitFor(() => expect(result.current.turns[2]?.status).toBe('pending'));
  const fallbackRequestId = requests[0]?.body?.requestKey;
  expect(fallbackRequestId).toEqual(expect.any(String));
  act(() => result.current.confirm('skip'));

  await act(async () => completeRefinement(batch('refinement', 'failed')));
  await waitFor(() => expect(result.current.turns[2]?.status).toBe('failed'));
  await expect(result.current.finishSelection('Lantern Bay')).resolves.toEqual({
    requestId: 'refinement',
    fallbackRequestId,
  });
});

it('keeps each earlier request as a fallback when Skip leaves multiple batches pending', async () => {
  const waiting = new Promise<Response>(() => {});
  const { result, requests } = mount((_path, body) => {
    const count = (body?.messages as string[]).length;
    return count === 1 ? waiting : batch(count === 2 ? 'earlier' : 'latest', 'pending');
  });
  await act(() => result.current.send('A lantern.'));
  await act(() => result.current.send('Use brighter colors.'));
  await waitFor(() => expect(result.current.turns[2]?.batch?.id).toBe('earlier'));
  await act(() => result.current.send('Add a gold outline.'));
  await waitFor(() => expect(result.current.turns[3]?.batch?.id).toBe('latest'));
  const firstKey = requests[0]?.body?.requestKey;

  act(() => result.current.confirm('skip'));
  const selection = { requestId: 'latest', fallbackRequestIds: [firstKey, 'earlier'] };
  expect(result.current.confirmed?.selection).toEqual(selection);
  await expect(result.current.finishSelection('Lantern Bay')).resolves.toEqual(selection);
});

it('makes a logo with the agreed title, not the old one, when the only message never reached the service', async () => {
  const { result, requests } = mount((path, body) => {
    if (body?.title === 'New Title') return batch('agreed');
    return new Response('{}', { status: path.endsWith('/logos') ? 503 : 404 });
  });
  await act(() => result.current.send('Copper letters'));
  await waitFor(() => expect(result.current.turns[1]?.status).toBe('failed'));
  act(() => result.current.confirm('skip'));
  await expect(result.current.finishSelection('New Title')).resolves.toEqual({ requestId: 'agreed' });
  expect(requests.filter(({ body }) => body?.title === 'Lantern Bay')).toHaveLength(1);
});

it('makes a logo with the agreed title when the maker has none, and another when that one failed', async () => {
  let attempts = 0;
  const { result, requests } = mount((_path, body) => {
    if (body?.title !== 'New Title') return batch('refinement', 'failed');
    return ++attempts === 1 ? batch('failed', 'failed') : batch('retried');
  });
  await act(() => result.current.send('Use brighter colors.'));
  await waitFor(() => expect(result.current.turns[1]?.status).toBe('failed'));
  act(() => result.current.confirm('skip'));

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
    if ((body?.messages as string[]).length === 1) return batch('default');
    if (++handleChat === 1) return waiting;
    throw new TypeError('Network unavailable');
  });
  await act(() => result.current.send('A lantern.'));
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
      if (path.endsWith('/first')) return batch('first', 'pending');
      return (body?.messages as string[]).length === 1 ? batch('first', 'pending') : waiting;
    });
    await act(() => result.current.send('A lantern.'));
    await act(() => vi.advanceTimersByTimeAsync(10));
    expect(result.current.turns[1]?.status).toBe('pending');
    await act(() => result.current.send('Use brighter colors.'));
    await act(() => vi.advanceTimersByTimeAsync(10_010));
    expect(result.current.turns[2]).toMatchObject({ status: 'failed', fetching: false });
    expect(result.current.turns[1]?.status).toBe('pending');
    act(() => result.current.retry(2));
    await act(() => vi.advanceTimersByTimeAsync(10));
    expect(result.current.turns[2]?.fetching).toBe(true);
  } finally {
    vi.useRealTimers();
  }
});

it('resumes a sent message after sign-in using the same request key and requeues a failed render on explicit retry', async () => {
  let signedIn = false;
  const { result, requests } = mount((_path, body) => {
    if ((body?.messages as string[]).length === 1) return batch('baseline');
    if (!signedIn) return Response.json({ error: 'fresh_sign_in_required' }, { status: 401 });
    return body?.refresh ? batch('retry') : batch('failed', 'failed');
  });
  await act(() => result.current.send('A lantern.'));
  await waitFor(() => expect(result.current.selected?.requestId).toBe('baseline'));
  await act(() => result.current.send('Make it bright.'));
  await waitFor(() => expect(result.current.turns[2]?.signInRequired).toBe(true));

  act(() => focusManager.setFocused(false));
  signedIn = true;
  act(() => focusManager.setFocused(true));
  await waitFor(() => expect(result.current.turns[2]?.batch?.status).toBe('failed'));
  expect(requests[1]?.body).toEqual(requests[2]?.body);

  act(() => result.current.retry(2));
  await waitFor(() => expect(result.current.selected?.requestId).toBe('retry'));
  expect(requests[3]?.body).toMatchObject({ messages: ['A lantern.', 'Make it bright.'], refresh: true });
  expect(requests[3]?.body?.requestKey).not.toEqual(requests[1]?.body?.requestKey);
  expect(result.current.turns).toHaveLength(3);
});
