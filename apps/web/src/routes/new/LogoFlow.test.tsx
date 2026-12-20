import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { AiurComposer } from '@aiur/conversation';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';
import type { AgreedScope, ScopeChoices } from '@ogm/contracts';

import type { AdmissionResult } from '../../features/scope-chat/admit';
import { NewGameScreen } from './NewGameScreen';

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
  vi.unstubAllGlobals();
});

const button = (name: string) => screen.getByRole('button', { name });

function batch(id: string, status: 'pending' | 'ready') {
  return {
    id,
    status,
    options:
      status === 'ready'
        ? [0, 1].map((index) => ({
            index,
            url: `/logos/${id}/${index}.png`,
            meta: { aiGenerated: true, source: 'test-broker' },
          }))
        : [],
  };
}

const catalogueFonts = [
  { id: 'fonts:lilita', family: 'Lilita One' },
  { id: 'fonts:cinzel', family: 'Cinzel Decorative' },
].map(({ id, family }) => ({
  id,
  title: family,
  font: { family, weight: 400 },
  pack: { id: 'fonts', title: 'Fonts' },
  license: 'OFL',
  rights: { uses: ['in-game'] },
  previews: { source: '/api/catalog/asset-media/fonts/source' },
}));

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
      if (path.startsWith('/api/catalog/assets?kind=font'))
        return Response.json({ assets: catalogueFonts, nextCursor: null });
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

async function describeLogo(text: string) {
  const composer = document.querySelector<AiurComposer>('aiur-composer')!;
  await waitFor(() => expect(composer.onSend).toBeTypeOf('function'));
  await act(async () => {
    composer.value = text;
    expect(await composer.send()).toBe(true);
  });
}

it('generates from the description field, newest options first, and saves the pick', async () => {
  const requests = visitLogo(
    (_path, request) => Response.json(batch(request?.messages ? 'described' : 'initial', 'ready')),
    '/new?step=sound',
  );
  fireEvent.click(button('Skip'));
  expect(screen.getByRole('heading', { name: 'Logo' })).toBeVisible();
  const options = await screen.findByRole('group', { name: 'Generated logos' });
  expect(within(options).getByRole('button', { name: 'Logo option 1' })).toHaveAttribute('aria-pressed', 'true');
  // Kevin, 2026-12-20: "remove the concept of choosing a font for the title".
  expect(screen.queryByRole('group', { name: 'Fonts' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Fonts from the catalogue' })).toBeNull();

  await describeLogo('Chunky storybook letters, warm orange and gold');
  // Not a chat: the description is not echoed back as a message, and every option sits in one grid.
  await waitFor(() => expect(within(options).getAllByRole('button', { name: /^Logo option/ })).toHaveLength(4));
  expect(screen.queryByRole('log')).toBeNull();
  expect(screen.queryByText('Chunky storybook letters, warm orange and gold')).toBeNull();
  const newest = within(options).getByRole('button', { name: 'Logo option 2' });
  fireEvent.click(newest);
  expect(newest).toHaveAttribute('aria-pressed', 'true');
  expect(newest).not.toHaveAccessibleDescription();
  expect(screen.getByRole('img', { name: 'New game logo' })).toHaveAttribute('src', '/logos/described/1.png');
  fireEvent.click(button('Next'));
  expect(screen.queryByRole('group', { name: 'Generated logos' })).toBeNull();
  expect(screen.getByLabelText('Scope choices')).toHaveTextContent('"title":"New game"');
  fireEvent.click(button('Back'));
  expect(screen.getByRole('img', { name: 'New game logo' })).toHaveAttribute('src', '/logos/described/1.png');
  fireEvent.click(button('Next'));
  fireEvent.click(button('Finish'));
  expect(await screen.findByRole('heading', { name: 'Games' })).toBeVisible();
  expect(requests.find(({ body }) => body?.messages)?.body).toMatchObject({
    title: 'New game',
    messages: ['Chunky storybook letters, warm orange and gold'],
  });
  expect(requests.some(({ body }) => body && 'fonts' in body)).toBe(false);
  expect(requests.find(({ path }) => path === '/api/v1/games')?.body).toMatchObject({
    title: 'New game',
    logo: { requestId: 'described', index: 1 },
  });
});

it('lets Skip continue immediately and keeps a pending logo request for the first generated option', async () => {
  const requests = visitLogo(() => Response.json(batch('pending-logo', 'pending')));
  await waitFor(() => expect(requests.some(({ path }) => path.endsWith('/logos/pending-logo'))).toBe(true));
  // Kevin, 2026-12-20: "shouldn't take 20 minutes just show. loading animation in it": tiles hold the two options.
  expect(screen.getByRole('status')).toHaveTextContent('Generating logos…');
  expect(screen.queryByText(/minutes/i)).toBeNull();
  const options = screen.getByRole('group', { name: 'Generated logos' });
  expect(options.querySelectorAll('.ogm-logo-loading')).toHaveLength(2);
  expect(within(options).queryAllByRole('button')).toHaveLength(0);
  fireEvent.click(button('Skip'));
  fireEvent.click(button('Finish'));
  expect(await screen.findByRole('heading', { name: 'Games' })).toBeVisible();
  expect(requests.find(({ path }) => path === '/api/v1/games')?.body?.logo).toEqual({ requestId: 'pending-logo' });
});

it('shows each logo as soon as it is ready while the rest of its round renders', async () => {
  const first = batch('partial-logo', 'ready');
  visitLogo(() => Response.json({ ...first, status: 'pending', options: first.options.slice(0, 1) }));
  const options = await screen.findByRole('group', { name: 'Generated logos' });
  expect(await within(options).findByRole('button', { name: 'Logo option 1' })).toBeVisible();
  expect(within(options).getAllByRole('button')).toHaveLength(1);
  expect(options.querySelectorAll('.ogm-logo-loading')).toHaveLength(1);
  expect(screen.getByRole('status')).toHaveTextContent('Generating logos…');
});

it.each([
  ['not_configured', /logo generation is not set up on this server/i],
  ['service_unavailable', /logo service is unavailable/i],
  ['hourly_limit', /hourly logo limit/i],
  ['daily_limit', /daily logo limit/i],
  ['timed_out', /logo generation timed out/i],
  ['invalid_image', /logo image could not be used/i],
])('explains the %s failure and offers Retry and Skip', async (reason, message) => {
  visitLogo(() => Response.json({ id: 'failed-logo', status: 'failed', reason, options: [] }));
  expect(await screen.findByText(message)).toBeVisible();
  expect(button('Retry')).toBeEnabled();
  expect(button('Skip')).toBeEnabled();
});

it('explains when the account lacks permission to generate a logo', async () => {
  visitLogo(() => Response.json({ error: 'qa_read_only' }, { status: 403 }));
  expect(await screen.findByText(/your account cannot generate logos/i)).toBeVisible();
  expect(button('Skip')).toBeEnabled();
});

it('explains a broker refusal after the initial request was pending', async () => {
  visitLogo((path) =>
    path.endsWith('/logos')
      ? Response.json(batch('pending-logo', 'pending'))
      : Response.json({ id: 'pending-logo', status: 'failed', reason: 'daily_limit', options: [] }),
  );
  expect(await screen.findByText(/daily logo limit/i)).toBeVisible();
  expect(button('Retry')).toBeEnabled();
  expect(button('Skip')).toBeEnabled();
});

it.each([
  ['HTML', () => new Response('<html>proxy fallback</html>', { headers: { 'content-type': 'text/html' } })],
  ['empty', () => new Response(null, { status: 204 })],
  ['malformed JSON', () => new Response('{', { headers: { 'content-type': 'application/json' } })],
])('explains a successful %s response that is not a logo batch', async (_name, response) => {
  visitLogo(response);
  expect(await screen.findByText(/logo service returned an invalid response/i)).toBeVisible();
  expect(button('Retry')).toBeEnabled();
  expect(button('Skip')).toBeEnabled();
});

it('explains a malformed progress response after the logo was queued', async () => {
  visitLogo((path) => (path.endsWith('/logos') ? Response.json(batch('pending-logo', 'pending')) : Response.json({})));
  expect(await screen.findByText(/logo service returned an invalid response/i)).toBeVisible();
  expect(button('Retry')).toBeEnabled();
  expect(button('Skip')).toBeEnabled();
});

it('generates the agreed Talk title using the confirmed art direction and image', async () => {
  titleAgreedInTalk = 'Lantern Hollow';
  const requests = visitLogo((_path, body) =>
    Response.json(
      body?.title === 'Lantern Hollow'
        ? batch('retitled', 'pending')
        : batch(body?.messages ? 'described' : 'initial', 'ready'),
    ),
  );
  await screen.findByRole('group', { name: 'Generated logos' });
  const composer = document.querySelector<AiurComposer>('aiur-composer')!;
  await waitFor(() => expect(composer.onSend).toBeTypeOf('function'));
  const file = new File([new Uint8Array([137, 80, 78, 71])], 'sketch.png', { type: 'image/png' });
  await act(async () => {
    await composer.onSend!('Use copper letters', [{ name: file.name, file }]);
  });
  await waitFor(() =>
    expect(
      within(screen.getByRole('group', { name: 'Generated logos' })).getAllByRole('button', { name: /^Logo option/ }),
    ).toHaveLength(4),
  );
  fireEvent.click(button('Next'));
  fireEvent.click(button('Finish'));
  expect(await screen.findByRole('heading', { name: 'Games' })).toBeVisible();
  // The new title is drawn from the confirmed round, so its reference image goes with it.
  expect(requests.find(({ body }) => body?.title === 'Lantern Hollow' && body?.messages)?.body).toMatchObject({
    messages: ['Use copper letters'],
    image: { mime: 'image/png', data: 'iVBORw==' },
  });
  expect(requests.find(({ path }) => path === '/api/v1/games')?.body).toMatchObject({
    title: 'Lantern Hollow',
    logo: { requestId: 'retitled' },
  });
});

it('sends an attached image with the description for that round only', async () => {
  const requests = visitLogo((_path, body) => Response.json(batch(body?.image ? 'with-image' : 'initial', 'ready')));
  await screen.findByRole('group', { name: 'Generated logos' });
  const composer = document.querySelector<AiurComposer>('aiur-composer')!;
  await waitFor(() => expect(composer.onSend).toBeTypeOf('function'));
  const file = new File([new Uint8Array([137, 80, 78, 71])], 'sketch.png', { type: 'image/png' });
  await act(async () => {
    await composer.onSend!('Like this sketch', [{ name: file.name, file }]);
  });
  await waitFor(() =>
    expect(requests.find(({ body }) => body?.image)?.body).toMatchObject({
      messages: ['Like this sketch'],
      image: { mime: 'image/png', data: 'iVBORw==' },
    }),
  );
  const svg = new File(['<svg/>'], 'mark.svg', { type: 'image/svg+xml' });
  await act(async () => {
    await expect(composer.onSend!('', [{ name: svg.name, file: svg }])).rejects.toThrow(/PNG, JPEG, WebP or GIF/);
  });
  expect(requests.filter(({ body }) => body?.title)).toHaveLength(2);
  fireEvent.click(button('Generate'));
  await waitFor(() => expect(requests.filter(({ body }) => body?.title)).toHaveLength(3));
  expect(requests.filter(({ body }) => body?.title).at(-1)?.body).toMatchObject({ messages: ['Like this sketch'] });
  expect(requests.filter(({ body }) => body?.title).at(-1)?.body).not.toHaveProperty('image');
});

it('generates the typed description with Generate', async () => {
  const requests = visitLogo((_path, body) => Response.json(batch(body?.messages ? 'described' : 'initial', 'ready')));
  await screen.findByRole('group', { name: 'Generated logos' });
  const composer = document.querySelector<AiurComposer>('aiur-composer')!;
  await waitFor(() => expect(composer.onSend).toBeTypeOf('function'));
  composer.value = 'Copper letters';
  fireEvent.click(button('Generate'));
  await waitFor(() =>
    expect(requests.find(({ body }) => body?.messages)?.body).toMatchObject({ messages: ['Copper letters'] }),
  );
});

it('holds Generate while the logo service has not yet taken the last request, so taps cannot spend the hourly limit', async () => {
  let answer: (response: Response) => void = () => undefined;
  visitLogo(() => new Promise<Response>((resolve) => (answer = resolve)));
  await waitFor(() => expect(button('Generate')).toBeDisabled());
  act(() => answer(Response.json(batch('initial', 'pending'))));
  await waitFor(() => expect(button('Generate')).toBeEnabled());
});
