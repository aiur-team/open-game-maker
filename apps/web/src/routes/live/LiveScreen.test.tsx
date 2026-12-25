import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';

import type { MountGameFrameOptions } from '../../features/editor/frame';
import { bugContext, setBugContext } from '../../features/bug-report';
import { useConversation } from '../../features/build-chat/conversation';
import { LiveScreen } from './LiveScreen';

const mounts: MountGameFrameOptions[] = [];
const sessionState = vi.hoisted(() => ({ userId: 'owner', sessionId: 's1', pending: false }));
vi.mock('../../lib/api/session', () => ({
  useSession: () => ({
    data: { user: { id: sessionState.userId }, session: { id: sessionState.sessionId } },
    isPending: sessionState.pending,
  }),
}));
vi.mock('../../features/build-chat/JobConversationModal', () => ({
  JobConversationModal: () => (useConversation((state) => state.jobId) ? <p>Conversation open</p> : null),
}));
const frame = {
  pause: vi.fn(),
  resume: vi.fn(),
  menuResume: vi.fn(),
  dispose: vi.fn(),
  setSettings: vi.fn(),
  state: vi.fn(() => ({ bridgeState: 'ready', dropped: 0 })),
  captureStill: vi.fn<() => Promise<{ image: string } | undefined>>().mockResolvedValue(undefined),
  onEvent: vi.fn(() => () => undefined),
  onSaveLoadError: vi.fn(() => () => undefined),
};
vi.mock('../../features/editor/frame', () => ({
  mountGameFrame: (options: MountGameFrameOptions) => {
    mounts.push(options);
    return frame;
  },
}));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(document, 'visibilityState');
  localStorage.removeItem('ogm.reports.queue');
  sessionStorage.clear();
  mounts.length = 0;
  vi.clearAllMocks();
  useConversation.getState().close();
  sessionState.userId = 'owner';
  sessionState.sessionId = 's1';
  sessionState.pending = false;
});

it('offers sign-in when live access needs fresh proof', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(Response.json({ error: 'fresh_sign_in_required' }, { status: 401 })),
  );
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/live/demo/12']}>
        <Routes>
          <Route path="/live/:slug/:ticket" element={<LiveScreen />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  expect(await screen.findByRole('link', { name: 'Sign in again' })).toBeVisible();
});
it.each([
  ['resolve', true],
  ['access', true],
] as const)(
  'shows the right message for a %s failure (coming soon: %s)',
  async (stage, comingSoon) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const resolving = String(input).includes('/live-resolve/');
        if (resolving && stage === 'access') {
          return new Response(JSON.stringify({ game: { id: 'g1' } }), {
            headers: { 'content-type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({ error: comingSoon ? 'coming_soon' : 'server_error' }), {
          status: comingSoon ? 403 : 500,
          headers: { 'content-type': 'application/json' },
        });
      }),
    );
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={['/live/demo/12']}>
          <Routes>
            <Route path="/live/:slug/:ticket" element={<LiveScreen />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(await screen.findByRole('status')).toHaveTextContent(comingSoon ? 'Coming soon' : 'The game did not load.');
    expect(mounts).toHaveLength(0);
    cleanup();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ error: 'server_error' }, { status: 500 })),
    );
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={['/live/demo/12']}>
          <Routes>
            <Route path="/live/:slug/:ticket" element={<LiveScreen />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(await screen.findByRole('status')).toHaveTextContent('The game did not load.');
  },
  15000,
);

it('opens the authorized workspace generation at the linked scenario', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async (input: RequestInfo | URL) =>
        new Response(
          JSON.stringify(
            String(input).includes('/live-resolve/')
              ? { game: { id: 'g1', slug: 'demo' } }
              : {
                  gameId: 'g1',
                  accessId: 'pv-token',
                  version: 'generation',
                  design: { rev: 0, doc: { entities: [] } },
                },
          ),
          { headers: { 'content-type': 'application/json' } },
        ),
    ),
  );
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/live/demo/12?scenario=yard&generation=chosen']}>
        <Routes>
          <Route path="/live/:slug/:ticket" element={<LiveScreen />} />
          <Route path="/all" element={<p>Games library</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await waitFor(() => expect(mounts).toHaveLength(1));
  expect(vi.mocked(fetch).mock.calls.some(([input]) => String(input).includes('/live/12?generation=chosen'))).toBe(
    true,
  );
  expect(mounts[0]).toMatchObject({
    gameId: 'g1',
    buildId: 'generation',
    authenticatedAssets: true,
    live: true,
    liveTicket: '12',
    liveVersion: 'generation',
    params: { scenario: 'yard' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
  expect(frame.pause).toHaveBeenCalled();
  expect(screen.getByRole('dialog', { name: 'Paused' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Report a bug' }));
  expect(frame.captureStill).not.toHaveBeenCalled();
  fireEvent.change(screen.getByRole('textbox', { name: 'Describe the issue' }), { target: { value: 'Stuck' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  await screen.findByRole('button', { name: 'Close' });
  const reportCall = vi.mocked(fetch).mock.calls.find(([url]) => String(url).includes('/reports'));
  expect(JSON.parse(String(reportCall?.[1]?.body))).toMatchObject({
    gameId: 'g1',
    buildHash: 'live-12',
    liveTicket: '12',
    text: 'Stuck\n\ngame g1\nbuild live-12\nmode play\nbridge ready',
    skipRepair: true,
  });
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  fireEvent.click(screen.getByRole('button', { name: 'Resume' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Menu' })).toBeTruthy());
  expect(frame.menuResume).toHaveBeenCalledOnce();
  act(() => mounts[0]!.onPauseRequest?.());
  expect(frame.pause).toHaveBeenCalled();
  expect(screen.getByRole('dialog', { name: 'Paused' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Resume' }));
  await waitFor(() => expect(frame.resume).toHaveBeenCalled());
  expect(frame.menuResume).toHaveBeenCalledTimes(2);
  act(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  expect(screen.getByRole('dialog', { name: 'Paused' })).toBeTruthy();
  act(() => {
    Reflect.deleteProperty(document, 'visibilityState');
    document.dispatchEvent(new Event('visibilitychange'));
  });
  expect(screen.getByRole('dialog', { name: 'Paused' })).toBeTruthy();
  expect(sessionStorage.getItem('ogm.live.away.demo.12')).toBe('1');
  setBugContext({ gameId: 'g1' });
  cleanup();
  expect(bugContext().gameId).toBeUndefined();
  mounts.length = 0;
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/live/demo/12?scenario=yard']}>
        <Routes>
          <Route path="/live/:slug/:ticket" element={<LiveScreen />} />
          <Route path="/all" element={<p>Games library</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await waitFor(() => expect(mounts).toHaveLength(1));
  expect(mounts[0]!.resumeAfterStartup?.()).toBe(false);
  expect(screen.getByRole('dialog', { name: 'Paused' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Resume' }));
  expect(sessionStorage.getItem('ogm.live.away.demo.12')).toBeNull();
  expect(frame.menuResume).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
  fireEvent.click(screen.getByRole('button', { name: 'Leave game' }));
  expect(screen.getByText('Games library')).toBeTruthy();
}, 15_000);

it('waits for a fresh generation instead of mounting a cached one', async () => {
  let resolveAccess!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => {
    resolveAccess = resolve;
  });
  vi.stubGlobal(
    'fetch',
    vi.fn((input: RequestInfo | URL) =>
      String(input).includes('/live-resolve/')
        ? Promise.resolve(
            new Response(JSON.stringify({ game: { id: 'g1', slug: 'demo' } }), {
              headers: { 'content-type': 'application/json' },
            }),
          )
        : pending,
    ),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(['live-access', 'g1', '12', 'owner', 's1'], {
    gameId: 'g1',
    accessId: 'old',
    version: 'old',
    design: { rev: 0, doc: { entities: [] } },
  });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/live/demo/12?scenario=yard']}>
        <Routes>
          <Route path="/live/:slug/:ticket" element={<LiveScreen />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
  expect(mounts).toHaveLength(0);
  act(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
    Reflect.deleteProperty(document, 'visibilityState');
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await act(async () =>
    resolveAccess(
      new Response(
        JSON.stringify({ gameId: 'g1', accessId: 'new', version: 'new', design: { rev: 0, doc: { entities: [] } } }),
        { headers: { 'content-type': 'application/json' } },
      ),
    ),
  );
  await waitFor(() => expect(mounts[0]).toMatchObject({ buildId: 'new', liveVersion: 'new' }));
  expect(mounts[0]!.resumeAfterStartup?.()).toBe(false);
  expect(screen.getByRole('dialog', { name: 'Paused' })).toBeTruthy();
});

it.each(['keep waiting', 'cancel'])(
  'keeps repair admission tied to a text-only Live owner report when the owner chooses to %s',
  async (action) => {
    let deliverReport!: (response: Response) => void;
    const pending = new Promise<Response>((resolve) => {
      deliverReport = resolve;
    });
    const submitReport = vi
      .fn()
      .mockImplementationOnce(() => new Response('', { status: 503 }))
      .mockImplementationOnce(() => pending);
    const submitRepair = vi.fn(() => Response.json({ jobId: 'job1' }, { status: 201 }));
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url === '/api/v1/reports') return submitReport(init);
        if (url === '/api/v1/jobs') return submitRepair();
        if (url.includes('/live-resolve/')) return Response.json({ game: { id: 'g1', owner: true } });
        return Response.json({
          gameId: 'g1',
          accessId: 'pv-token',
          version: 'generation',
          design: { rev: 0, doc: { entities: [] } },
        });
      }),
    );
    frame.captureStill.mockResolvedValueOnce({ image: 'data:image/webp;base64,UklGRg==' });
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={['/live/demo/12']}>
          <Routes>
            <Route path="/live/:slug/:ticket" element={<LiveScreen />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(mounts).toHaveLength(1));
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    fireEvent.click(screen.getByRole('button', { name: 'Report a bug' }));
    await waitFor(() => expect(frame.captureStill.mock.calls).toEqual([[0], [5_000], [10_000], [15_000]]));
    fireEvent.click(await screen.findByRole('button', { name: 'Screenshot now', pressed: true }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Describe the issue' }), { target: { value: 'Stuck' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));

    const retry = await screen.findByRole('button', { name: 'Retry' });
    expect(submitRepair).not.toHaveBeenCalled();
    expect(localStorage.getItem('ogm.reports.queue')).toBeNull();
    fireEvent.click(retry);
    await waitFor(() => expect(submitReport).toHaveBeenCalledTimes(2));
    expect(submitRepair).not.toHaveBeenCalled();
    if (action === 'cancel') {
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(screen.getByRole('dialog', { name: 'Paused' })).toBeVisible();
    }
    await act(async () => deliverReport(Response.json({ reportId: 'r1' }, { status: 201 })));

    if (action === 'cancel') {
      expect(submitRepair).not.toHaveBeenCalled();
    } else {
      fireEvent.click(await screen.findByRole('button', { name: 'Keep talking to the agent' }));
      expect(submitRepair).toHaveBeenCalledOnce();
      expect(screen.getByText('Conversation open')).toBeTruthy();
    }
  },
  15000,
);

it('reloads live permissions after switching accounts', async () => {
  const request = vi.fn(async (input: RequestInfo | URL) =>
    Response.json(
      String(input).includes('/live-resolve/')
        ? { game: { id: 'g1', owner: sessionState.userId === 'owner' } }
        : { gameId: 'g1', accessId: 'pv-token', version: 'generation', design: { rev: 0, doc: { entities: [] } } },
    ),
  );
  vi.stubGlobal('fetch', request);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = () => (
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/live/demo/12']}>
        <Routes>
          <Route path="/live/:slug/:ticket" element={<LiveScreen />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
  const rendered = render(view());
  await waitFor(() => expect(mounts).toHaveLength(1));
  act(() => useConversation.getState().open('job1'));
  expect(screen.getByText('Conversation open')).toBeTruthy();
  sessionState.userId = 'reviewer';
  sessionState.sessionId = 's2';
  rendered.rerender(view());
  expect(screen.queryByText('Conversation open')).toBeNull();
  await waitFor(() =>
    expect(request.mock.calls.filter(([url]) => String(url).includes('/live-resolve/'))).toHaveLength(2),
  );
}, 15000);

it('keeps a running preview when a later lookup of its address fails', async () => {
  let resolveFails = false;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (!String(url).includes('/live-resolve/'))
        return Response.json({ gameId: 'g1', accessId: 'pv-token', version: 'v1', design: { rev: 0, doc: {} } });
      return resolveFails
        ? Response.json({ error: 'server_error' }, { status: 500 })
        : Response.json({ game: { id: 'g1', owner: false } });
    }),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/live/demo/12']}>
        <Routes>
          <Route path="/live/:slug/:ticket" element={<LiveScreen />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await waitFor(() => expect(mounts).toHaveLength(1));

  resolveFails = true;
  await act(() => client.refetchQueries({ queryKey: ['live-resolve'] }));
  await waitFor(() =>
    expect(client.getQueryCache().find({ queryKey: ['live-resolve'], exact: false })?.state.status).toBe('error'),
  );

  expect(screen.getByRole('button', { name: 'Menu' })).toBeVisible();
  expect(screen.queryByRole('link', { name: 'Your games' })).toBeNull();
  expect(frame.dispose).not.toHaveBeenCalled();
});
