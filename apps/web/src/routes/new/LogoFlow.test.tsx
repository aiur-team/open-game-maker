import { focusManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import type { PropsWithChildren } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';
import type { AgreedScope, ScopeChoices } from '@ogm/contracts';

import type { AdmissionResult } from '../../features/scope-chat/admit';
import { NewGameScreen } from './NewGameScreen';
import { useNewGameLogo } from './new-game-logo';

const scope: AgreedScope = {
  session_id: 'draft-1',
  revision: 1,
  title: 'Builder suggested title',
  summary: 'Explore a small island.',
  scope: { included: ['island'], excluded: [] },
  tickets: [{ key: 'explore', title: 'Explore', skills: [], dependsOn: [], acceptanceCriteria: ['Play the island.'] }],
  complexity: 1,
  open_questions: [],
  ideas: [],
};
let titleAgreedInTalk: string | undefined;

vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: null }) }));
vi.mock('../../features/scope-chat', () => ({
  ScopeChat: ({
    choices,
    onFinish,
  }: {
    choices: ScopeChoices;
    onFinish(input: {
      sessionId: string;
      scope: AgreedScope;
      attempt: number;
      start: 'now';
      retainDraft(): void;
    }): Promise<AdmissionResult>;
  }) => (
    <>
      <output aria-label="Scope choices">{JSON.stringify(choices)}</output>
      <button
        onClick={() =>
          void onFinish({
            sessionId: 'draft-1',
            scope: { ...scope, title: titleAgreedInTalk ?? choices.title ?? scope.title },
            attempt: 1,
            start: 'now',
            retainDraft() {},
          })
        }
      >
        Finish
      </button>
    </>
  ),
}));

afterEach(() => {
  cleanup();
  titleAgreedInTalk = undefined;
  focusManager.setFocused(undefined);
  vi.unstubAllGlobals();
});

const button = (name: string) => screen.getByRole('button', { name });

function batch(id: string, status: 'pending' | 'ready', generated: boolean) {
  return {
    id,
    status,
    options: Array.from({ length: 4 }, (_, option) => ({
      index: option + (generated ? 4 : 0),
      url: `/logos/${id}/${generated ? 'generated' : 'wordmark'}-${option}.svg`,
      meta: { aiGenerated: generated, source: generated ? 'test-broker' : 'test-wordmark' },
    })),
  };
}

function visitLogo(
  getLogo: (path: string, request?: Record<string, unknown>) => Response | Promise<Response>,
  entry = '/new?step=logo',
) {
  const requests: { path: string; body?: Record<string, unknown> }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input);
      const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : undefined;
      requests.push({ path, body });
      if (path.startsWith('/api/v1/new-game/logos')) return getLogo(path, body);
      if (path.endsWith('/style-families')) return Response.json([]);
      if (path.endsWith('/audio-styles')) return Response.json({ families: [] });
      if (path.endsWith('/games')) return Response.json({ id: 'game-1' }, { status: 201 });
      if (path.endsWith('/jobs')) return Response.json({ jobId: 'job-1' }, { status: 202 });
      return new Response(null, { status: 204 });
    }),
  );
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route path="/new" element={<NewGameScreen />} />
          <Route path="/games" element={<h1>Games</h1>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return requests;
}

it('passes the regenerated logo pick and edited title through Talk to game creation', async () => {
  const requests = visitLogo(
    (_path, request) => Response.json(batch(request?.refresh ? 'edited' : 'initial', 'ready', true)),
    '/new?step=sound',
  );
  fireEvent.click(button('Skip'));
  expect(screen.getByRole('img', { name: 'Step 10 of 11' })).toBeVisible();
  expect(await screen.findByRole('button', { name: 'Logo option 1' })).toHaveAttribute('aria-pressed', 'true');
  expect(button('Logo option 1')).toHaveAccessibleDescription('AI-generated');
  fireEvent.change(screen.getByRole('textbox', { name: 'Game title' }), { target: { value: ' Lantern Hollow ' } });
  expect(button('Next')).toBeDisabled();
  fireEvent.submit(screen.getByRole('textbox', { name: 'Game title' }).closest('form')!);
  fireEvent.click(await screen.findByRole('button', { name: 'Logo option 3' }));
  expect(screen.getByRole('img', { name: 'Lantern Hollow logo' })).toHaveAttribute(
    'src',
    '/logos/edited/generated-2.svg',
  );
  fireEvent.click(button('Next'));
  expect(screen.getByLabelText('Scope choices')).toHaveTextContent('"title":"Lantern Hollow"');
  fireEvent.click(button('Back'));
  expect(button('Logo option 3')).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(button('Next'));
  fireEvent.click(button('Finish'));
  await screen.findByRole('heading', { name: 'Games' });
  expect(requests).toContainEqual({ path: '/api/v1/new-game/logos', body: { title: 'Lantern Hollow', refresh: true } });
  expect(requests.find(({ path }) => path === '/api/v1/games')?.body).toMatchObject({
    title: 'Lantern Hollow',
    logo: { requestId: 'edited', index: 6 },
  });
  expect(requests.find(({ path }) => path === '/api/v1/jobs')?.body).toMatchObject({
    plan: { title: 'Lantern Hollow' },
  });
});

it('uses the title agreed in Talk and a matching default when the previous logo is for a different title', async () => {
  titleAgreedInTalk = 'Moonlit Bay';
  const requests = visitLogo(() => Response.json(batch('logos', 'ready', true)));
  fireEvent.click(await screen.findByRole('button', { name: 'Logo option 2' }));
  fireEvent.click(button('Next'));
  expect(screen.getByLabelText('Scope choices')).toHaveTextContent('"title":"New game"');
  fireEvent.click(button('Finish'));
  await screen.findByRole('heading', { name: 'Games' });
  expect(requests.find(({ path }) => path === '/api/v1/games')?.body).toEqual({
    title: 'Moonlit Bay',
    logo: {},
    repoVisibility: expect.any(String),
  });
  expect(requests.find(({ path }) => path === '/api/v1/jobs')?.body).toMatchObject({ plan: { title: 'Moonlit Bay' } });
});

it('pins the first visible option when skipping a pending request', async () => {
  const requests = visitLogo(() => Response.json(batch('logos', 'pending', false)));
  const third = await screen.findByRole('button', { name: 'Logo option 3' });
  expect(third).not.toHaveAccessibleDescription();
  fireEvent.click(third);
  fireEvent.click(button('Skip'));
  fireEvent.click(button('Back'));
  expect(button('Logo option 1')).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByRole('img', { name: 'New game logo' })).toHaveAttribute('src', '/logos/logos/wordmark-0.svg');
  fireEvent.click(button('Next'));
  fireEvent.click(button('Finish'));
  await screen.findByRole('heading', { name: 'Games' });
  expect(requests.find(({ path }) => path === '/api/v1/games')?.body?.logo).toEqual({ requestId: 'logos', index: 0 });
});

it('keeps a wordmark pick unchanged when the generated options finish in the background', async () => {
  let finishGeneration!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => {
    finishGeneration = resolve;
  });
  const requests = visitLogo((path) =>
    path === '/api/v1/new-game/logos' ? Response.json(batch('logos', 'pending', false)) : pending,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Logo option 2' }));
  await waitFor(() => expect(requests.some(({ path }) => path.endsWith('/logos/logos'))).toBe(true));
  await act(async () => finishGeneration(Response.json(batch('logos', 'ready', true))));
  expect(screen.getByRole('img', { name: 'New game logo' })).toHaveAttribute('src', '/logos/logos/wordmark-1.svg');
  fireEvent.click(button('Next'));
  fireEvent.click(button('Finish'));
  await screen.findByRole('heading', { name: 'Games' });
  expect(requests.find(({ path }) => path === '/api/v1/games')?.body?.logo).toEqual({ requestId: 'logos', index: 1 });
});

it('lets Skip move on before a logo request returns and asks game creation for its default', async () => {
  const requests = visitLogo(() => new Promise<Response>(() => {}));
  fireEvent.change(screen.getByRole('textbox', { name: 'Game title' }), { target: { value: '' } });
  expect(button('Next')).toBeDisabled();
  expect(button('New logo options')).toBeDisabled();
  fireEvent.click(button('Skip'));
  fireEvent.click(button('Finish'));
  await screen.findByRole('heading', { name: 'Games' });
  expect(requests.find(({ path }) => path === '/api/v1/games')?.body).toMatchObject({ title: 'New game', logo: {} });
});

it('retries logo generation for the edited title when returning from sign-in', async () => {
  let signedIn = false;
  const requests = visitLogo(() =>
    signedIn
      ? Response.json(batch('renewed', 'ready', true))
      : Response.json({ error: 'fresh_sign_in_required' }, { status: 401 }),
  );

  const signInLink = () => screen.findByRole('link', { name: 'Sign in again in a new tab' });
  expect(await signInLink()).toHaveAttribute('href', '/signin?reauth=1');
  expect(button('Skip')).toBeEnabled();
  const title = screen.getByRole('textbox', { name: 'Game title' });
  fireEvent.change(title, { target: { value: 'Lantern Hollow' } });
  fireEvent.click(button('New logo options'));
  expect(await signInLink()).toHaveAttribute('target', '_blank');

  act(() => focusManager.setFocused(false));
  signedIn = true;
  act(() => focusManager.setFocused(true));

  expect(await screen.findByRole('button', { name: 'Logo option 1' })).toBeEnabled();
  expect(title).toHaveValue('Lantern Hollow');
  expect(requests.at(-1)?.body).toMatchObject({ title: 'Lantern Hollow', refresh: true });
});

it('resumes polling an existing batch when the creator renews their session', async () => {
  let signedIn = false;
  const requests = visitLogo((path) => {
    if (!path.endsWith('/logos/logos')) return Response.json(batch('logos', 'pending', false));
    return signedIn
      ? Response.json(batch('logos', 'ready', true))
      : Response.json({ error: 'fresh_sign_in_required' }, { status: 401 });
  });

  expect(await screen.findByRole('link', { name: 'Sign in again in a new tab' })).toBeVisible();
  expect(button('Skip')).toBeEnabled();
  act(() => focusManager.setFocused(false));
  signedIn = true;
  act(() => focusManager.setFocused(true));

  await waitFor(() => expect(button('Logo option 1')).toHaveAccessibleDescription('AI-generated'));
  expect(requests.filter(({ path }) => path === '/api/v1/new-game/logos')).toHaveLength(1);
});

it('requests options for the new suggestion after the creator changes the look', async () => {
  const fetch = vi.fn(async (_path: string, request?: RequestInit) => {
    const { title } = JSON.parse(String(request?.body));
    return Response.json(batch(title, 'ready', false));
  });
  vi.stubGlobal('fetch', fetch);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const { result, rerender } = renderHook(({ title, lookId }) => useNewGameLogo(true, title, { lookId }), {
    initialProps: { title: 'Lantern Bay', lookId: 'lantern' },
    wrapper: ({ children }: PropsWithChildren) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  });
  await waitFor(() => expect(result.current.options).toHaveLength(4));
  act(() => result.current.refresh());
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));

  rerender({ title: 'Lantern Bay', lookId: 'forest' });
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(3));
  expect(JSON.parse(String(fetch.mock.lastCall?.[1]?.body))).toEqual({ title: 'Lantern Bay', lookId: 'forest' });

  rerender({ title: 'Moonlit Bay', lookId: 'moonlight' });

  await waitFor(() => expect(result.current.options[0]?.url).toContain('Moonlit Bay'));
  expect(JSON.parse(String(fetch.mock.lastCall?.[1]?.body))).toEqual({ title: 'Moonlit Bay', lookId: 'moonlight' });
});

it('uses the new look’s default if the creator returns to Talk without confirming a new logo', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json(batch('lantern-logos', 'ready', true))),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const { result, rerender } = renderHook(({ enabled, lookId }) => useNewGameLogo(enabled, 'Lantern Bay', { lookId }), {
    initialProps: { enabled: true, lookId: 'lantern' },
    wrapper: ({ children }: PropsWithChildren) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  });
  await waitFor(() => expect(result.current.options).toHaveLength(4));
  act(() => result.current.confirm(5));
  expect(result.current.confirmed).toEqual({
    title: 'Lantern Bay',
    selection: { requestId: 'lantern-logos', index: 5 },
  });

  rerender({ enabled: false, lookId: 'forest' });

  expect(result.current.confirmed).toEqual({ title: 'Lantern Bay', selection: { lookId: 'forest' } });
});
