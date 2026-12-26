import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ComponentProps, ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest';

import { FrameCover, UnreachableLine } from './FrameCover';

const servers = vi.hoisted(() => {
  vi.resetModules();
  vi.stubEnv('VITE_ASSET_ORIGIN', 'https://assets.example.test');
  vi.stubEnv('VITE_GAMES_ORIGIN', 'https://games.example.test:10000');
  vi.stubEnv('VITE_GAMES_CDN_ORIGIN', 'https://cdn.example.test');
  return ['https://games.example.test:10000/healthz', 'https://assets.example.test/healthz'];
});
const getGame = vi.hoisted(() => vi.fn());
vi.mock('../editor/api', () => ({ getGame }));
const fetcher = vi.fn();

beforeEach(() => {
  getGame.mockReset().mockResolvedValue({ coverUrl: 'https://pictures.example.test/cover.png' });
  fetcher.mockReset().mockResolvedValue({ type: 'opaque', ok: false, status: 0 });
  vi.stubGlobal('fetch', fetcher);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const down = (host: string) => (url: URL) =>
  url.href.includes(host) ? Promise.reject(new TypeError('Load failed')) : Promise.resolve({ type: 'opaque' });
const picture = (container: HTMLElement) => container.querySelector('img')?.getAttribute('src') ?? null;

function queries() {
  const client = new QueryClient();
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
}

function cover(props: Partial<ComponentProps<typeof FrameCover>> = {}) {
  const element = (next: Partial<ComponentProps<typeof FrameCover>>) => (
    <FrameCover gameId="g1" state="connecting" {...props} {...next} />
  );
  const view = render(element({}), { wrapper: queries() });
  return { ...view, change: (next: Partial<ComponentProps<typeof FrameCover>>) => view.rerender(element(next)) };
}

it('covers the frame with the game’s picture, and says nothing, until the game answers', async () => {
  const { container, change } = cover();
  await vi.waitFor(() => expect(picture(container)).toBe('https://pictures.example.test/cover.png'));
  await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
  expect(fetcher.mock.calls.map(([url]) => (url as URL).href)).toEqual(servers);
  for (const [, init] of fetcher.mock.calls) expect(init).toMatchObject({ mode: 'no-cors', credentials: 'omit' });
  expect(screen.queryByRole('status')).toBeNull();
  change({ state: 'ready' });
  expect(container).toBeEmptyDOMElement();
});

it.each(['games.example.test', 'assets.example.test'])(
  'says why, long before the frame gives up, when this device gets no answer from %s',
  async (host) => {
    fetcher.mockImplementation(down(host));
    const { change, container } = cover();
    expect(await screen.findByRole('status', {}, { timeout: 5_000 })).toHaveTextContent(
      'This only works on the private preview.',
    );
    change({ state: 'error' });
    expect(screen.getByRole('status')).toHaveTextContent('This only works on the private preview.');
    /* The check can be wrong, for example behind a content blocker. A game that runs is never covered. */
    change({ state: 'ready' });
    expect(container).toBeEmptyDOMElement();
  },
);

it('takes the reason back once the servers answer again', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  fetcher.mockImplementation(down('games.example.test'));
  cover();
  await vi.advanceTimersByTimeAsync(1_500);
  expect(screen.getByRole('status')).toHaveTextContent('This only works on the private preview.');
  /* It stays while the next checks fail too, and never blinks. */
  await vi.advanceTimersByTimeAsync(15_500);
  expect(screen.getByRole('status')).toHaveTextContent('This only works on the private preview.');
  fetcher.mockResolvedValue({ type: 'opaque' });
  await vi.advanceTimersByTimeAsync(17_000);
  expect(screen.queryByRole('status')).toBeNull();
  const asked = fetcher.mock.calls.length;
  await vi.advanceTimersByTimeAsync(60_000);
  expect(fetcher).toHaveBeenCalledTimes(asked);
});

it('says that the game did not load when its servers are there', async () => {
  cover({ state: 'error' });
  await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
  expect(screen.getByRole('status')).toHaveTextContent('The game did not load.');
});

it('does not blame the servers when the phone is offline', async () => {
  vi.stubGlobal('navigator', { ...navigator, onLine: false });
  cover({ state: 'error' });
  await vi.waitFor(() => expect(getGame).toHaveBeenCalled());
  expect(fetcher).not.toHaveBeenCalled();
  expect(screen.getByRole('status')).toHaveTextContent('The game did not load.');
});

it('shows the preview’s own picture with the reason the card already knows', () => {
  const { container } = cover({ words: 'Checking on iPhone', still: 'https://pictures.example.test/still.png' });
  expect(picture(container)).toBe('https://pictures.example.test/still.png');
  expect(screen.getByRole('status')).toHaveTextContent('Checking on iPhone');
  expect(getGame).not.toHaveBeenCalled();
  expect(fetcher).not.toHaveBeenCalled();
});

it('has a picture without the games’ server, which is where the cover comes from', async () => {
  const fromGames = 'https://games.example.test:10000/m/g1/build_1/grant/media/thumbnail.png';
  getGame.mockResolvedValue({ coverUrl: fromGames });
  const { container } = cover();
  const fromAssets = 'https://assets.example.test/api/v1/artifacts/media/d/g1/build_1/media/thumbnail.png';
  await vi.waitFor(() => expect(picture(container)).toBe(fromAssets));
  /* The card art of a build that this person may not open comes only from the first address. */
  fireEvent.error(container.querySelector('img')!);
  expect(picture(container)).toBe(fromGames);
});

it('leaves no broken picture behind the line', async () => {
  const { container } = cover({ state: 'error', still: 'https://pictures.example.test/gone.png' });
  fireEvent.error(container.querySelector('img')!);
  await vi.waitFor(() => expect(picture(container)).toBe('https://pictures.example.test/cover.png'));
  fireEvent.error(container.querySelector('img')!);
  expect(picture(container)).toBeNull();
  expect(screen.getByRole('status')).toHaveTextContent('The game did not load.');
});

it('gives a card that links to its game the same reason', async () => {
  fetcher.mockImplementation(down('games.example.test'));
  render(<UnreachableLine gameId="g1" />, { wrapper: queries() });
  expect(await screen.findByRole('status', {}, { timeout: 5_000 })).toHaveTextContent(
    'This only works on the private preview.',
  );
});

/* A published build plays from the games' CDN, whatever the preview's servers do (#3324). */
const token = `${'a'.repeat(20)}.${'b'.repeat(43)}`;
const list = `https://cdn.example.test/g/g1/build_1/files.json?t=${token}`;
type Cdn = 'has it' | 'does not have it' | 'never answers';

/** Both cards of one published build, with a games server that fails as `games` says. */
function published(games: 'answers' | 'refuses' | 'is silent', cdn: () => Cdn) {
  const hangs = (signal?: AbortSignal | null) =>
    new Promise<never>((_, reject) => signal?.addEventListener('abort', () => reject(signal.reason as Error)));
  fetcher.mockImplementation((url: string | URL, init?: RequestInit) => {
    if (String(url) === '/api/v1/games/g1/play-token') return Promise.resolve(Response.json({ token }));
    if (String(url) === list)
      return cdn() === 'never answers'
        ? hangs(init?.signal)
        : Promise.resolve(new Response('{"files":{}}', { status: cdn() === 'has it' ? 200 : 404 }));
    if (games === 'is silent' && String(url).includes('games.example.test')) return hangs(init?.signal);
    return games === 'refuses' ? down('games.example.test')(url as URL) : Promise.resolve({ type: 'opaque' });
  });
  return render(
    <>
      <UnreachableLine gameId="g1" build="build_1" />
      <FrameCover gameId="g1" state="connecting" build="build_1" />
    </>,
    { wrapper: queries() },
  ).container;
}
const asked = () => fetcher.mock.calls.filter(([url]) => String(url) === list).length;
const BOTH = 'This only works on the private preview.'.repeat(2);

/* AbortSignal.timeout runs on its own clock, which fake timers don't move. */
function fakeClock() {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
    const stop = new AbortController();
    setTimeout(() => stop.abort(new DOMException('timed out', 'TimeoutError')), ms);
    return stop.signal;
  });
}

it.each([
  ['refuses', 'does not have it'],
  ['is silent', 'does not have it'],
  ['is silent', 'never answers'],
] as const)(
  'says within 10 seconds why a published build can’t load when the games’ server %s and the CDN %s',
  async (games, cdn) => {
    fakeClock();
    const container = published(games, () => cdn);
    await vi.advanceTimersByTimeAsync(9_500);
    expect(container.textContent).toBe(BOTH);
  },
);

it('says nothing about a published build that the games’ CDN has, however late the servers fail', async () => {
  fakeClock();
  const container = published('is silent', () => 'has it');
  await vi.advanceTimersByTimeAsync(20_000);
  expect(asked()).toBeGreaterThan(0);
  expect(container.textContent).toBe('');
});

it('takes the line back once the games’ CDN has the build again', async () => {
  fakeClock();
  let cdn: Cdn = 'does not have it';
  const container = published('refuses', () => cdn);
  await vi.advanceTimersByTimeAsync(9_500);
  expect(container.textContent).toBe(BOTH);
  cdn = 'has it';
  await vi.advanceTimersByTimeAsync(20_000);
  expect(container.textContent).toBe('');
});

it('does not ask the games’ CDN while the servers answer', async () => {
  fakeClock();
  const container = published('answers', () => 'has it');
  await vi.advanceTimersByTimeAsync(10_000);
  expect(asked()).toBe(0);
  expect(container.textContent).toBe('');
});

/* Chrome's local-network probe (#3901) waits for the same silent server. */
it('says it within 10 seconds in a browser that may ask for the local network, too', async () => {
  fakeClock();
  Object.defineProperty(Request.prototype, 'targetAddressSpace', { configurable: true, value: 'public' });
  onTestFinished(() => void Reflect.deleteProperty(Request.prototype, 'targetAddressSpace'));
  vi.stubGlobal('navigator', { onLine: true, permissions: { query: async () => ({ state: 'prompt' }) } });
  const container = published('is silent', () => 'does not have it');
  await vi.advanceTimersByTimeAsync(9_900);
  expect(container.textContent).toBe(BOTH);
});
