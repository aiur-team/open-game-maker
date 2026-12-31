import type { Frame, Page, Route } from '@playwright/test';

import { installAuthRoutes } from '../fixtures/auth-routes';
import { installGameApi } from './mock-game-api';

export type GameHook = { bridgeState: string; headRev: number; mode: string };
type FixtureHook = {
  applies: Array<{ doc: { globals?: Record<string, unknown> }; patches: unknown[]; rev: number }>;
  cameras: Array<{ mode: string; target?: string }>;
  mode?: string;
  selected: string[];
};
type FakeRoomHook = {
  emit(message: unknown): void;
  setState(state: object): void;
};

export async function openRoomPage(page: Page, canEdit: boolean): Promise<void> {
  await installAuthRoutes(page, { signedIn: true });
  await installGameApi(page);
  await page.route('**/api/v1/games/game', (route) =>
    route.request().method() === 'GET'
      ? json(route, { id: 'game', ownerId: 'owner', title: 'Goblin Cellar', canEdit })
      : route.fallback(),
  );
  await page.route('**/api/v1/games/game/branches/main', (route) =>
    json(route, { name: 'Main room', version: '0.0.4' }),
  );
}

export async function welcomeWhileHostEdits(page: Page): Promise<void> {
  await roomFake(page, 'emit', {
    t: 'welcome',
    you: { userId: 'watcher', playerIndex: 1, sessionId: 'watcher-session' },
    state: {
      protocol: 1,
      pin: { gameId: 'game', branchId: 'main', buildId: 'b_01BX5ZZKBKACTAV9WEVGEMMVRZ' },
      ownerId: 'owner',
      editorSessionId: 'owner-session',
      phase: 'editing',
      phaseAt: Date.now(),
      playRev: 5,
      lastRev: 5,
      maxPlayers: 4,
      members: {
        owner: {
          userId: 'owner',
          name: 'Kim',
          role: 'owner',
          playerIndex: 0,
          connected: true,
          sessions: ['owner-session'],
        },
        watcher: {
          userId: 'watcher',
          name: 'Sam',
          role: 'player',
          playerIndex: 1,
          connected: true,
          sessions: ['watcher-session'],
        },
      },
      presence: { selection: ['e-1'], privateMode: false },
    },
  });
}

export function gameState(page: Page): Promise<GameHook | undefined> {
  return page.evaluate(() => (window as Window & { __ogmHost?: { game?: GameHook } }).__ogmHost?.game);
}

export function hasFakeRoom(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    type TestWindow = Window & { __ogmHost?: { room?: { fake?: FakeRoomHook } } };
    return (window as TestWindow).__ogmHost?.room?.fake !== undefined;
  });
}

export function roomFake(page: Page, method: keyof FakeRoomHook, value: unknown): Promise<void> {
  return page.evaluate(
    ({ method, value }) => {
      type TestWindow = Window & { __ogmHost?: { room?: { fake?: FakeRoomHook } } };
      const fake = (window as TestWindow).__ogmHost?.room?.fake;
      if (fake === undefined) throw new Error('fake room session is not installed');
      (fake[method] as (input: unknown) => void)(value);
    },
    { method, value },
  );
}

export function gameFrame(page: Page): Frame {
  const frame = page.frames().find((candidate) => {
    if (candidate === page.mainFrame()) return false;
    return new URL(candidate.url()).pathname.startsWith('/frame-bootstrap/');
  });
  if (!frame) throw new Error('cross-origin game frame was not mounted');
  return frame;
}

export function fixtureState(frame: Frame): Promise<FixtureHook> {
  return frame.evaluate(() => (window as Window & { __fixture: FixtureHook }).__fixture);
}

async function json(route: Route, body: unknown): Promise<void> {
  await route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
}
