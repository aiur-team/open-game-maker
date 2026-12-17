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

it('sends logo descriptions and catalogue font feedback in their own chat and saves the selected generated image', async () => {
  const requests = visitLogo(
    (_path, request) => Response.json(batch(request?.messages ? 'described' : 'initial', 'ready')),
    '/new?step=sound',
  );
  fireEvent.click(button('Skip'));
  expect(screen.getByRole('heading', { name: 'Logo' })).toBeVisible();
  const baseline = await screen.findByRole('group', { name: 'Generated logos' });
  expect(within(baseline).getByRole('button', { name: 'Logo option 1' })).toHaveAttribute('aria-pressed', 'true');

  const fontButton = button('Fonts from the catalogue');
  fontButton.focus();
  fireEvent.click(fontButton);
  const chooser = screen.getByRole('dialog', { name: 'Fonts from the catalogue' });
  await within(within(chooser).getByRole('combobox', { name: 'Like' })).findByRole('option', { name: 'Lilita One' });
  fireEvent.change(within(chooser).getByRole('combobox', { name: 'Like' }), { target: { value: 'fonts:lilita' } });
  expect(
    within(within(chooser).getByRole('combobox', { name: 'Dislike' })).getByRole('option', { name: 'Lilita One' }),
  ).toBeDisabled();
  fireEvent.change(within(chooser).getByRole('combobox', { name: 'Dislike' }), { target: { value: 'fonts:cinzel' } });
  fireEvent.click(within(chooser).getByRole('button', { name: 'Add to chat' }));
  expect(fontButton).toHaveFocus();

  await describeLogo('Chunky storybook letters, warm orange and gold');
  await waitFor(() => expect(screen.getAllByRole('group', { name: 'Generated logos' })).toHaveLength(2));
  const history = screen.getByRole('log', { name: 'Logo chat' });
  expect(within(history).getByText('Chunky storybook letters, warm orange and gold')).toBeVisible();
  expect(within(history).getByText('Lilita One')).toBeVisible();
  expect(within(history).getByText('Cinzel Decorative')).toBeVisible();
  const reply = within(history).getAllByRole('group', { name: 'Generated logos' })[1]!;
  const choice = within(reply).getByRole('button', { name: 'Logo option 2' });
  fireEvent.click(choice);
  expect(choice).toHaveAttribute('aria-pressed', 'true');
  expect(choice).not.toHaveAccessibleDescription();
  expect(screen.getByRole('img', { name: 'New game logo' })).toHaveAttribute('src', '/logos/described/1.png');
  fireEvent.click(button('Next'));
  expect(screen.queryByRole('log', { name: 'Logo chat' })).toBeNull();
  expect(screen.getByLabelText('Scope choices')).toHaveTextContent('"title":"New game"');
  fireEvent.click(button('Back'));
  expect(screen.getByRole('img', { name: 'New game logo' })).toHaveAttribute('src', '/logos/described/1.png');
  fireEvent.click(button('Next'));
  fireEvent.click(button('Finish'));
  expect(await screen.findByRole('heading', { name: 'Games' })).toBeVisible();
  expect(requests.find(({ body }) => body?.messages)?.body).toMatchObject({
    title: 'New game',
    messages: ['Chunky storybook letters, warm orange and gold'],
    fonts: { like: 'fonts:lilita', dislike: 'fonts:cinzel' },
  });
  expect(requests.find(({ path }) => path === '/api/v1/games')?.body).toMatchObject({
    title: 'New game',
    logo: { requestId: 'described', index: 1 },
  });
});

it('lets Skip continue immediately and keeps a pending logo request for the first generated option', async () => {
  const requests = visitLogo(() => Response.json(batch('pending-logo', 'pending')));
  await waitFor(() => expect(requests.some(({ path }) => path.endsWith('/logos/pending-logo'))).toBe(true));
  expect(screen.getByText('Generating logos…')).toBeVisible();
  expect(screen.getByText(/up to 20 minutes.*skip and continue/i)).toBeVisible();
  expect(screen.queryByRole('group', { name: 'Generated logos' })).toBeNull();
  fireEvent.click(button('Skip'));
  fireEvent.click(button('Finish'));
  expect(await screen.findByRole('heading', { name: 'Games' })).toBeVisible();
  expect(requests.find(({ path }) => path === '/api/v1/games')?.body?.logo).toEqual({ requestId: 'pending-logo' });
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

it('generates the agreed Talk title using the confirmed art direction', async () => {
  titleAgreedInTalk = 'Lantern Hollow';
  const requests = visitLogo((_path, body) =>
    Response.json(
      body?.title === 'Lantern Hollow'
        ? batch('retitled', 'pending')
        : batch(body?.messages ? 'described' : 'initial', 'ready'),
    ),
  );
  await screen.findByRole('group', { name: 'Generated logos' });
  await describeLogo('Use copper letters');
  await waitFor(() => expect(screen.getAllByRole('group', { name: 'Generated logos' })).toHaveLength(2));
  fireEvent.click(button('Next'));
  fireEvent.click(button('Finish'));
  expect(await screen.findByRole('heading', { name: 'Games' })).toBeVisible();
  expect(requests.find(({ body }) => body?.title === 'Lantern Hollow' && body?.messages)?.body?.messages).toEqual([
    'Use copper letters',
  ]);
  expect(requests.find(({ path }) => path === '/api/v1/games')?.body).toMatchObject({
    title: 'Lantern Hollow',
    logo: { requestId: 'retitled' },
  });
});

it('can send catalogue font feedback without a description', async () => {
  const requests = visitLogo((_path, body) => Response.json(batch(body?.fonts ? 'with-fonts' : 'initial', 'ready')));
  await screen.findByRole('group', { name: 'Generated logos' });
  fireEvent.click(button('Fonts from the catalogue'));
  const like = screen.getByRole('combobox', { name: 'Like' });
  await within(like).findByRole('option', { name: 'Lilita One' });
  fireEvent.change(like, { target: { value: 'fonts:lilita' } });
  fireEvent.click(button('Add to chat'));
  fireEvent.click(button('Send fonts'));
  await waitFor(() =>
    expect(requests.find(({ body }) => body?.fonts)?.body).toMatchObject({
      fonts: { like: 'fonts:lilita' },
    }),
  );
  expect(within(screen.getByRole('log', { name: 'Logo chat' })).getByText('Lilita One')).toBeVisible();
});
