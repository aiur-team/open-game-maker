import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { GameMenuProvider } from '../../app/GameMenu';
import { GamesScreen } from './GamesScreen';
import { clearGamesDenial } from './gamesCache';
import { stopTrailers } from './trailerVideo';
import type { GameSummary } from './types';

vi.mock('../../lib/api/capability', () => ({
  useCreatorCapability: () => true,
  useCapability: () => ({ data: { capability: 'creator' }, isPending: false }),
}));

vi.mock('../../lib/api/session', () => ({
  useSession: () => ({ data: { user: { id: 'u_1' }, session: { id: 'session-1' } } }),
}));

vi.mock('../admin/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../admin/api')>();
  return {
    ...actual,
    useAdminMe: () => ({
      attested: true,
      isError: false,
      isFetching: false,
      error: null,
      refetch: vi.fn(),
      data: { user: { id: 'u_1' }, capability: 'creator', platformRole: 'none' },
    }),
  };
});

vi.mock('../../lib/sound', () => ({
  set: vi.fn(),
  holdAppMusic: () => () => {},
  getVolume: () => 1,
  status: () => 'on',
  onChange: () => () => {},
}));

const sampleGames: GameSummary[] = [
  {
    id: 'g_blobs',
    canEdit: true,
    title: 'Blobs',
    tagline: 'Bouncy physics puzzle',
    ownerId: 'u_1',
    repo: null,
    coverUrl: '/never-answers-cover.png',
    logoUrl: '/never-answers-logo.png',
    trailerUrl: '/never-answers-trailer.mp4',
    publishedReleaseId: 'r_1',
    choices: { genre: ['puzzle'] },
    createdAt: '2026-10-20T00:00:00Z',
    updatedAt: '2026-10-30T00:00:00Z',
  },
  {
    id: 'g_second',
    canEdit: true,
    title: 'River Run',
    tagline: 'Downstream sprint',
    ownerId: 'u_1',
    repo: null,
    coverUrl: '/never-answers-cover-2.png',
    publishedReleaseId: 'r_2',
    choices: { genre: ['racing'] },
    createdAt: '2026-10-19T00:00:00Z',
    updatedAt: '2026-10-29T00:00:00Z',
  },
];

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

function createMediaController(initial: { landscape?: boolean; reducedMotion?: boolean } = {}) {
  let landscape = Boolean(initial.landscape);
  let reducedMotion = Boolean(initial.reducedMotion);
  const listeners = new Map<string, Set<() => void>>();
  const matchMedia = vi.fn((query: string) => ({
    media: query,
    get matches() {
      if (query === '(orientation: landscape)') return landscape;
      if (query === '(prefers-reduced-motion: reduce)') return reducedMotion;
      return false;
    },
    addEventListener: (_type: string, cb: () => void) => {
      const set = listeners.get(query) ?? new Set();
      set.add(cb);
      listeners.set(query, set);
    },
    removeEventListener: (_type: string, cb: () => void) => {
      listeners.get(query)?.delete(cb);
    },
  }));
  vi.stubGlobal('matchMedia', matchMedia);
  return {
    setLandscape(next: boolean) {
      landscape = next;
      act(() => {
        for (const cb of listeners.get('(orientation: landscape)') ?? []) cb();
        window.dispatchEvent(new Event('orientationchange'));
      });
    },
    setReducedMotion(next: boolean) {
      reducedMotion = next;
    },
  };
}

function createFrameQueue() {
  let nextId = 1;
  const frames = new Map<number, FrameRequestCallback>();
  vi.stubGlobal(
    'requestAnimationFrame',
    vi.fn((cb: FrameRequestCallback) => {
      const id = nextId++;
      frames.set(id, cb);
      return id;
    }),
  );
  vi.stubGlobal(
    'cancelAnimationFrame',
    vi.fn((id: number) => {
      frames.delete(id);
    }),
  );
  return {
    flush() {
      act(() => {
        const queued = [...frames.entries()];
        frames.clear();
        for (const [, cb] of queued) cb(16);
      });
    },
  };
}

function renderScreen(entry = '/all') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[entry]}>
        <GameMenuProvider>
          <GamesScreen />
        </GameMenuProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  clearGamesDenial('u_1', 'creator');
  clearGamesDenial('u_1', 'player');
  localStorage.clear();
  vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockReturnValue(false);
  vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(0);
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockReturnValue(new Promise<void>(() => {}));
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/v1/games')) return json({ games: sampleGames });
      if (url.includes('/api/v1/jobs')) return json({ jobs: [] });
      if (url.endsWith('/commands')) return json({ commands: [] });
      if (url.includes('/branches')) return json({ branches: [] });
      return json({ error: 'unexpected' }, 500);
    }),
  );
});

afterEach(() => {
  stopTrailers();
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('keeps the opened page visible through upright -> sideways -> upright with media that never answers', async () => {
  const media = createMediaController({ landscape: false });
  const raf = createFrameQueue();

  const { container } = renderScreen();
  const tile = await screen.findByRole('button', { name: /^Blobs/ });
  fireEvent.click(tile);
  expect(await screen.findByRole('button', { name: 'Play' })).toBeEnabled();

  // Upright: spotlight stays inline inside the grid cell.
  const grid = container.querySelector('.games-grid')!;
  expect(grid.querySelector('[data-game-id="g_blobs"] > .game-cell-spotlight')).not.toBeNull();

  // Rotate upright -> sideways: spotlight moves into the sibling stage outside the scrolling grid.
  media.setLandscape(true);
  const stage = container.querySelector('.games-spotlight-stage')!;
  const portaled = stage.querySelector<HTMLElement>('.game-cell-spotlight[data-spotlight-game-id="g_blobs"]');
  expect(portaled).not.toBeNull();
  expect(grid.contains(portaled)).toBe(false);
  expect(portaled!.querySelector('.game-cover-host')).not.toBeNull();
  expect(screen.getByRole('button', { name: 'Play' })).toBeEnabled();

  // One forced repaint ran and clears its transform on the next animation frame.
  const section = portaled!.querySelector<HTMLElement>('.games-spotlight')!;
  expect(section.style.transform).toBe('translateZ(0)');
  raf.flush();
  expect(section.style.transform).toBe('');

  // Rotate sideways -> upright: spotlight returns inline inside the grid cell and stays visible.
  media.setLandscape(false);
  const inline = grid.querySelector<HTMLElement>('[data-game-id="g_blobs"] > .game-cell-spotlight');
  expect(inline).not.toBeNull();
  expect(stage.querySelector('.game-cell-spotlight')).toBeNull();
  expect(inline!.querySelector('.game-cover-host')).not.toBeNull();
  expect(screen.getByRole('button', { name: 'Play' })).toBeEnabled();
  expect(inline!.querySelector<HTMLElement>('.games-spotlight')!.style.transform).toBe('translateZ(0)');
  raf.flush();
  expect(inline!.querySelector<HTMLElement>('.games-spotlight')!.style.transform).toBe('');
});

it('repaints the opened page and cancels frozen glides when returning from another app', async () => {
  createMediaController({ landscape: true });
  const raf = createFrameQueue();
  const originalAnimate = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'animate');
  const originalVisibility = Object.getOwnPropertyDescriptor(document, 'visibilityState');
  const cancel = vi.fn();
  Object.defineProperty(HTMLElement.prototype, 'animate', {
    configurable: true,
    writable: true,
    value: vi.fn(() => ({ finished: new Promise<void>(() => {}), cancel }) as unknown as Animation),
  });
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.classList.contains('game-cover-host')) {
      return this.closest('.game-cell-spotlight') ? new DOMRect(300, 72, 520, 300) : new DOMRect(14, 72, 260, 146);
    }
    if (this.dataset.gameId === 'g_blobs') return new DOMRect(14, 72, 260, 146);
    return new DOMRect(14, 230, 260, 146);
  });

  try {
    const { container } = renderScreen();
    const tile = await screen.findByRole('button', { name: /^Blobs/ });
    fireEvent.click(tile);
    await waitFor(() => expect(container.querySelector('.games-spotlight-stage .game-cell-spotlight')).not.toBeNull());
    const section = container.querySelector<HTMLElement>('.games-spotlight-stage .games-spotlight')!;

    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(cancel).toHaveBeenCalled();
    expect(section.style.transform).toBe('translateZ(0)');
    raf.flush();
    expect(section.style.transform).toBe('');

    act(() => {
      window.dispatchEvent(new Event('pageshow'));
    });
    expect(section.style.transform).toBe('translateZ(0)');
    raf.flush();
    expect(section.style.transform).toBe('');
  } finally {
    if (originalAnimate) Object.defineProperty(HTMLElement.prototype, 'animate', originalAnimate);
    else Reflect.deleteProperty(HTMLElement.prototype, 'animate');
    if (originalVisibility) Object.defineProperty(document, 'visibilityState', originalVisibility);
    else Reflect.deleteProperty(document, 'visibilityState');
  }
});

it('keeps the opened page visible in its end state when animations are frozen and media never answers', async () => {
  createMediaController({ landscape: true, reducedMotion: true });
  const { container } = renderScreen('/all?spotlight=g_blobs');

  expect(await screen.findByRole('button', { name: 'Play' })).toBeEnabled();
  const stage = container.querySelector('.games-spotlight-stage')!;
  const grid = container.querySelector('.games-grid')!;
  const panel = stage.querySelector('.game-cell-spotlight[data-spotlight-game-id="g_blobs"]');
  expect(panel).not.toBeNull();
  expect(grid.contains(panel)).toBe(false);
  expect(screen.getByRole('heading', { name: 'Blobs' })).toBeVisible();

  const gamesCss = readFileSync(resolve(process.cwd(), 'src/routes/games/games.css'), 'utf8');
  const boardCss = readFileSync(resolve(process.cwd(), 'src/routes/games/game-detail-board.css'), 'utf8');
  expect(gamesCss).not.toContain('@starting-style');
  expect(boardCss).toContain('.games-screen .games-spotlight-stage');
});
