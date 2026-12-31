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
  WizardScopeSession: ({ children }: { children: import('react').ReactNode }) => children,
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
        ? [{ index: 0, url: `/logos/${id}/0.png`, meta: { aiGenerated: true, source: 'test-broker' } }]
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

const composers = () => [...document.querySelectorAll<AiurComposer>('aiur-composer')];
const logoRequests = (requests: { path: string; body?: Record<string, unknown> }[]) =>
  requests.filter(({ path, body }) => path === '/api/v1/new-game/logos' && body);

async function sendMessage(text: string, composer = composers()[0]!) {
  await waitFor(() => expect(composer.onSend).toBeTypeOf('function'));
  await act(async () => {
    composer.value = text;
    expect(await composer.send()).toBe(true);
  });
}

async function attach(text: string, file: File, composer = composers()[0]!) {
  await waitFor(() => expect(composer.onSend).toBeTypeOf('function'));
  await act(async () => {
    await composer.onSend!(text, [{ name: file.name, file }]);
  });
}

const sketch = () => new File([new Uint8Array([137, 80, 78, 71])], 'sketch.png', { type: 'image/png' });

// Kevin, 2026-12-20: a chat, then a Background tab. "the user could go back and tell it to make some changes".
it('makes and edits the logo by chat, then a background under it, and saves both as separate layers', async () => {
  const requests = visitLogo((_path, body) => {
    if (body?.kind === 'background') return Response.json(batch('bg-1', 'ready'));
    return Response.json(batch(`logo-${(body?.messages as string[]).length}`, 'ready'));
  }, '/new?step=fonts');
  fireEvent.click(button('Skip'));
  expect(screen.getByRole('heading', { name: 'Logo' })).toBeVisible();
  // Before the first message: an empty card with the game's title as text, and nothing made yet.
  expect(document.querySelector('[data-part="logo-preview"]')).toHaveTextContent('New game');
  expect(logoRequests(requests)).toHaveLength(0);
  // Kevin, 2026-12-20: "remove the concept of choosing a font for the title".
  expect(screen.queryByRole('button', { name: 'Fonts from the catalogue' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Generate' })).toBeNull();

  await sendMessage('Chunky storybook letters, warm orange and gold');
  const chat = screen.getByRole('log', { name: 'Logo chat' });
  expect(await within(chat).findByRole('button', { name: 'Logo 1' })).toHaveAttribute('aria-pressed', 'true');
  // The approved NgLogo board (2026-12-23) has the images alone above the message box, without message bubbles.
  expect(within(chat).queryByText('Chunky storybook letters, warm orange and gold')).toBeNull();
  expect(screen.getByRole('img', { name: 'New game logo' })).toHaveAttribute('src', '/logos/logo-1/0.png');
  await sendMessage('Rounder letters');
  expect(await within(chat).findByRole('button', { name: 'Logo 2' })).toHaveAttribute('aria-pressed', 'true');
  // Side by side: both in the board's one grid.
  expect(button('Logo 2').parentElement).toBe(button('Logo 1').parentElement);
  expect(screen.getByRole('img', { name: 'New game logo' })).toHaveAttribute('src', '/logos/logo-2/0.png');
  // The next message edits the logo on screen.
  expect(logoRequests(requests)[1]?.body).toMatchObject({
    messages: ['Chunky storybook letters, warm orange and gold', 'Rounder letters'],
    base: { requestId: 'logo-1', index: 0 },
  });
  // Tapping an older thumbnail shows that version.
  fireEvent.click(within(chat).getByRole('button', { name: 'Logo 1' }));
  expect(screen.getByRole('img', { name: 'New game logo' })).toHaveAttribute('src', '/logos/logo-1/0.png');

  // Next on Logo moves to the Background tab, where the current logo sits on top.
  fireEvent.click(button('Next'));
  expect(screen.getByRole('button', { name: 'Background' })).toHaveAttribute('aria-pressed', 'true');
  // The title follows the open tab.
  expect(screen.getByRole('heading', { name: 'Background' })).toBeVisible();
  expect(screen.getByRole('img', { name: 'New game logo' })).toHaveAttribute('src', '/logos/logo-1/0.png');
  await sendMessage('A harbour at dusk', composers()[1]);
  expect(await screen.findByRole('button', { name: 'Background 1' })).toBeVisible();
  // A background is opaque: its thumbnail has no checkerboard (logos keep theirs).
  expect(button('Background 1')).toHaveClass('ogm-logo-option-background');
  expect(screen.getAllByRole('button', { name: /^Logo \d$/, hidden: true })[0]).not.toHaveClass(
    'ogm-logo-option-background',
  );
  // Kevin, 12-01: "those gone too": no AI-generated badge or label on the images (preference ai-asset-markers).
  expect(screen.queryByLabelText('AI-generated')).toBeNull();
  expect(screen.getByRole('img', { name: 'New game background' })).toHaveAttribute('src', '/logos/bg-1/0.png');
  expect(logoRequests(requests).at(-1)?.body).toMatchObject({
    kind: 'background',
    messages: ['A harbour at dusk'],
    logo: { requestId: 'logo-1', index: 0 },
  });
  // Kevin, 2026-12-20: "a small translucent eye icon" shows or hides the logo; its words are for screen readers.
  fireEvent.click(button('Hide logo'));
  expect(screen.queryByRole('img', { name: 'New game logo' })).toBeNull();
  fireEvent.click(button('Show logo'));
  expect(screen.getByRole('img', { name: 'New game logo' })).toBeVisible();

  fireEvent.click(button('Next'));
  expect(screen.getByLabelText('Scope choices')).toHaveTextContent('"title":"New game"');
  fireEvent.click(button('Back'));
  expect(screen.getByRole('img', { name: 'New game logo' })).toHaveAttribute('src', '/logos/logo-1/0.png');
  fireEvent.click(button('Next'));
  fireEvent.click(button('Next'));
  fireEvent.click(button('Finish'));
  expect(await screen.findByRole('heading', { name: 'Games' })).toBeVisible();
  expect(requests.find(({ path }) => path === '/api/v1/games')?.body).toMatchObject({
    title: 'New game',
    logo: { requestId: 'logo-1', index: 0, background: 'bg-1' },
  });
});

it('confirms the logo on screen when the Background tab is opened from the tabs, not Next', async () => {
  const requests = visitLogo((_path, body) =>
    Response.json(batch(`logo-${(body?.messages as string[]).length}`, 'ready')),
  );
  await sendMessage('A lantern');
  expect(await screen.findByRole('button', { name: 'Logo 1' })).toBeVisible();
  await sendMessage('Rounder letters');
  expect(await screen.findByRole('button', { name: 'Logo 2' })).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(screen.getByRole('button', { name: 'Background' }));
  fireEvent.click(button('Skip'));
  fireEvent.click(button('Finish'));
  expect(await screen.findByRole('heading', { name: 'Games' })).toBeVisible();
  expect(requests.find(({ path }) => path === '/api/v1/games')?.body?.logo).toEqual({ requestId: 'logo-2', index: 0 });
  expect(logoRequests(requests)).toHaveLength(2);
});

it('keeps the confirmed logo when an older request finishes afterwards', async () => {
  let finish: () => void = () => undefined;
  const second = new Promise<void>((resolve) => (finish = resolve));
  const requests = visitLogo(async (path, body) => {
    if (path.endsWith('/logos/logo-2')) {
      await second;
      return Response.json(batch('logo-2', 'ready'));
    }
    const round = (body?.messages as string[]).length;
    return Response.json(batch(`logo-${round}`, round === 1 ? 'ready' : 'pending'));
  });
  await sendMessage('A lantern');
  expect(await screen.findByRole('button', { name: 'Logo 1' })).toBeVisible();
  await sendMessage('Rounder letters');
  await waitFor(() => expect(requests.some(({ path }) => path.endsWith('/logos/logo-2'))).toBe(true));
  fireEvent.click(button('Logo 1'));
  fireEvent.click(button('Next'));
  act(() => finish());
  expect(await screen.findByRole('button', { name: 'Logo 2', hidden: true })).toBeInTheDocument();
  expect(screen.getByRole('img', { name: 'New game logo' })).toHaveAttribute('src', '/logos/logo-1/0.png');
  fireEvent.click(button('Skip'));
  fireEvent.click(button('Finish'));
  expect(await screen.findByRole('heading', { name: 'Games' })).toBeVisible();
  expect(requests.find(({ path }) => path === '/api/v1/games')?.body?.logo).toEqual({ requestId: 'logo-1', index: 0 });
});

it('lets Skip continue immediately and keeps a pending logo request for Finish', async () => {
  const requests = visitLogo(() => Response.json(batch('pending-logo', 'pending')));
  await sendMessage('A lantern');
  await waitFor(() => expect(requests.some(({ path }) => path.endsWith('/logos/pending-logo'))).toBe(true));
  // Kevin, 2026-12-20: "shouldn't take 20 minutes just show. loading animation in it": the agent answers with a
  // working animation and the image area shows its own progress, with no wait time in words.
  expect(screen.getByRole('status', { name: 'Making the logo' })).toBeVisible();
  expect(document.querySelector('[data-part="logo-preview"]')).toHaveAttribute('aria-busy', 'true');
  expect(screen.queryByText(/minutes/i)).toBeNull();
  fireEvent.click(button('Skip'));
  fireEvent.click(button('Skip'));
  fireEvent.click(button('Finish'));
  expect(await screen.findByRole('heading', { name: 'Games' })).toBeVisible();
  expect(requests.find(({ path }) => path === '/api/v1/games')?.body?.logo).toEqual({ requestId: 'pending-logo' });
});

it('holds Send until the image service has taken the last message, so taps cannot spend the hourly limit', async () => {
  let answer: (response: Response) => void = () => undefined;
  const requests = visitLogo(() => new Promise<Response>((resolve) => (answer = resolve)));
  await sendMessage('A lantern');
  await waitFor(() => expect(logoRequests(requests)).toHaveLength(1));
  await act(async () => {
    composers()[0]!.value = 'Another lantern';
    expect(await composers()[0]!.send()).toBe(false);
  });
  expect(logoRequests(requests)).toHaveLength(1);
  act(() => answer(Response.json(batch('queued-logo', 'pending'))));
  await waitFor(() => expect(screen.getByRole('status', { name: 'Making the logo' })).toBeVisible());
  await sendMessage('Another lantern');
  await waitFor(() => expect(logoRequests(requests)).toHaveLength(2));
});

it('shows the logo as soon as it is ready, before its request reports done', async () => {
  const ready = batch('early-logo', 'ready');
  visitLogo((path) =>
    path.endsWith('/logos')
      ? Response.json(batch('early-logo', 'pending'))
      : Response.json({ ...ready, status: 'pending' }),
  );
  await sendMessage('A lantern');
  expect(await screen.findByRole('button', { name: 'Logo 1' })).toBeVisible();
  expect(screen.getByRole('img', { name: 'New game logo' })).toHaveAttribute('src', '/logos/early-logo/0.png');
  expect(screen.queryByRole('status', { name: 'Making the logo' })).toBeNull();
});

// Kevin, 2026-12-20: "A failure gives one plain line plus a retry, keeping the text and attachment."
it.each([
  ['not_configured', /logo images are not set up on this server/i],
  ['paused_by_admin', /paused by an admin/i],
  ['service_unavailable', /image service is unavailable/i],
  ['hourly_limit', /hourly image limit/i],
  ['daily_limit', /daily image limit/i],
  ['timed_out', /logo took too long/i],
  ['invalid_image', /logo came back unusable/i],
])('explains the %s failure in one line with Retry, keeping the message', async (reason, message) => {
  visitLogo(() => Response.json({ id: 'failed-logo', status: 'failed', reason, options: [] }));
  await attach('A lantern', sketch());
  expect(await screen.findByText(message)).toBeVisible();
  expect(screen.getByText('A lantern')).toBeVisible();
  expect(screen.getByRole('img', { name: 'Attached image' })).toBeVisible();
  expect(button('Retry')).toBeEnabled();
  expect(button('Skip')).toBeEnabled();
});

it('explains when the account lacks permission to make a logo', async () => {
  visitLogo(() => Response.json({ error: 'qa_read_only' }, { status: 403 }));
  await sendMessage('A lantern');
  expect(await screen.findByText(/your account cannot make images/i)).toBeVisible();
  expect(button('Skip')).toBeEnabled();
});

it('explains a broker refusal after the request was pending', async () => {
  visitLogo((path) =>
    path.endsWith('/logos')
      ? Response.json(batch('pending-logo', 'pending'))
      : Response.json({ id: 'pending-logo', status: 'failed', reason: 'daily_limit', options: [] }),
  );
  await sendMessage('A lantern');
  expect(await screen.findByText(/daily image limit/i)).toBeVisible();
  expect(button('Retry')).toBeEnabled();
});

it.each([
  ['HTML', () => new Response('<html>proxy fallback</html>', { headers: { 'content-type': 'text/html' } })],
  ['empty', () => new Response(null, { status: 204 })],
  ['malformed JSON', () => new Response('{', { headers: { 'content-type': 'application/json' } })],
])('explains a successful %s response that is not a logo batch', async (_name, response) => {
  visitLogo(response);
  await sendMessage('A lantern');
  expect(await screen.findByText(/image service sent an invalid reply/i)).toBeVisible();
  expect(button('Retry')).toBeEnabled();
});

it('explains a malformed progress response after the logo was queued', async () => {
  visitLogo((path) => (path.endsWith('/logos') ? Response.json(batch('pending-logo', 'pending')) : Response.json({})));
  await sendMessage('A lantern');
  expect(await screen.findByText(/image service sent an invalid reply/i)).toBeVisible();
  expect(button('Retry')).toBeEnabled();
});

it('makes the agreed Talk title from the confirmed logo conversation and its image', async () => {
  titleAgreedInTalk = 'Lantern Hollow';
  const requests = visitLogo((_path, body) =>
    Response.json(body?.title === 'Lantern Hollow' ? batch('retitled', 'pending') : batch('described', 'ready')),
  );
  await attach('Use copper letters', sketch());
  expect(await screen.findByRole('button', { name: 'Logo 1' })).toBeVisible();
  fireEvent.click(button('Next'));
  fireEvent.click(button('Skip'));
  fireEvent.click(button('Finish'));
  expect(await screen.findByRole('heading', { name: 'Games' })).toBeVisible();
  // The new title is drawn from the confirmed message, so its image goes with it.
  expect(requests.find(({ body }) => body?.title === 'Lantern Hollow' && body?.messages)?.body).toMatchObject({
    messages: ['Use copper letters'],
    image: { mime: 'image/png', data: 'iVBORw==' },
  });
  expect(requests.find(({ path }) => path === '/api/v1/games')?.body).toMatchObject({
    title: 'Lantern Hollow',
    logo: { requestId: 'retitled' },
  });
});

// Kevin, 2026-12-20: "An attached sketch/image is an idea to work from": it goes with its own message only.
it('sends an attached image with its own message only', async () => {
  const requests = visitLogo((_path, body) =>
    Response.json(batch(body?.image ? 'with-image' : 'without-image', 'ready')),
  );
  await attach('Like this sketch', sketch());
  await waitFor(() =>
    expect(logoRequests(requests)[0]?.body).toMatchObject({
      messages: ['Like this sketch'],
      image: { mime: 'image/png', data: 'iVBORw==' },
    }),
  );
  const svg = new File(['<svg/>'], 'mark.svg', { type: 'image/svg+xml' });
  await act(async () => {
    await expect(composers()[0]!.onSend!('', [{ name: svg.name, file: svg }])).rejects.toThrow(
      /PNG, JPEG, WebP or GIF/,
    );
  });
  expect(logoRequests(requests)).toHaveLength(1);
  await sendMessage('Copper letters');
  await waitFor(() => expect(logoRequests(requests)).toHaveLength(2));
  expect(logoRequests(requests)[1]?.body).toMatchObject({ messages: ['Like this sketch', 'Copper letters'] });
  expect(logoRequests(requests)[1]?.body).not.toHaveProperty('image');
});
