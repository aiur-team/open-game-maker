import { EDITOR_FIXTURES } from './parity-app-editor.js';
import { EVERYDAY_FIXTURES } from './parity-app-everyday.js';
import { GAME_PAGE_FIXTURES } from './parity-app-game-pages.js';
import { LOGO_FIXTURES, type AppFixture } from './parity-app-logo.js';
import { NEW_GAME_FIXTURES } from './parity-app-new-game.js';
import { ADMIN_FIXTURES } from './parity-app-admin.js';
import { CHAT_FIXTURES } from './parity-app-chat.js';
import { FORK_FIXTURES } from './parity-app-forks.js';
import { SAVES_FIXTURES } from './parity-app-saves.js';
import { ASSET_FIXTURES } from './parity-app-assets.js';
import { ARENA_FIXTURES } from './parity-app-editor-arena.js';
import { EDITOR_REVIEW_FIXTURES } from './parity-app-editor-review.js';
import { OTHER_FIXTURES } from './parity-app-editor-other.js';
import { LIST_FIXTURES } from './parity-app-editor-lists.js';
import { VALUE_FIXTURES } from './parity-app-editor-values.js';
import { WORD_FIXTURES } from './parity-app-editor-words.js';
import { LOOK_FIXTURES } from './parity-app-editor-look.js';
import { PLACE_FIXTURES } from './parity-app-editor-place.js';
import { SCENE_FIXTURES } from './parity-app-editor-scenes.js';
import { LIBRARY_FIXTURES } from './parity-app-library.js';
import { PLAY_FIXTURES } from './parity-app-play.js';
import { SETTINGS_FIXTURES } from './parity-app-settings.js';
import { TICKET_FIXTURES } from './parity-app-ticket.js';
import { WORK_FIXTURES } from './parity-app-work.js';

type Browser = Awaited<ReturnType<typeof import('@ogm/gm-verify').launchWebkit>>;
type Page = Awaited<ReturnType<Browser['newPage']>>;

const FIXTURES: Record<string, AppFixture> = {
  ...LOGO_FIXTURES,
  ...EVERYDAY_FIXTURES,
  ...GAME_PAGE_FIXTURES,
  ...EDITOR_FIXTURES,
  ...NEW_GAME_FIXTURES,
  ...WORK_FIXTURES,
  ...ADMIN_FIXTURES,
  ...SETTINGS_FIXTURES,
  ...CHAT_FIXTURES,
  ...SAVES_FIXTURES,
  ...FORK_FIXTURES,
  ...LIBRARY_FIXTURES,
  ...ASSET_FIXTURES,
  ...ARENA_FIXTURES,
  ...EDITOR_REVIEW_FIXTURES,
  ...OTHER_FIXTURES,
  ...LIST_FIXTURES,
  ...VALUE_FIXTURES,
  ...WORD_FIXTURES,
  ...LOOK_FIXTURES,
  ...PLACE_FIXTURES,
  ...SCENE_FIXTURES,
  ...TICKET_FIXTURES,
  ...PLAY_FIXTURES,
};
const fixtureOf = (name: string) => (Object.hasOwn(FIXTURES, name) ? FIXTURES[name] : undefined);

/** GET responses (or `POST <path>`) every closed app fixture serves: a signed-in creator with nothing in flight. */
const BASE_MOCKS: Record<string, unknown> = {
  '/auth/get-session': {
    user: { id: 'u1', name: 'Kim', email: 'kim@example.com' },
    session: { id: 's1', userId: 'u1', expiresAt: '2099-01-01T00:00:00.000Z' },
  },
  '/auth/providers': { providers: ['magic-link', 'passkey'] },
  '/api/v1/me': { user: { id: 'u1' }, platformRole: 'none', capability: 'creator' },
  '/api/v1/github/connection': { connected: true, login: 'kim' },
  '/api/catalog/style-families': [],
  '/api/catalog/audio-styles': { families: [] },
  '/api/v1/games': { games: [] },
  '/api/v1/forkable-games': { games: [] },
  '/api/v1/me/commands': { commands: [], question_sessions: [] },
  '/api/v1/me/core-commands': { commands: [], targets: [] },
  '/api/v1/me/tasks': { tasks: [], incomplete: false },
  // An ordinary maker: the Executor's chat bar is for the instance owner only.
  '/api/v1/me/executor/thread': { source: 'off' },
  '/api/v1/me/executor/thread/messages': { messages: [], queued: [], next_after: 0 },
  '/api/v1/notifications': [],
  // No new game goes on from another device (#5135).
  '/api/v1/new-game/unfinished': { unfinished: null },
  'POST /api/v1/new-game/unfinished': {},
  // Two new games left this week, so New Game opens without its last-one pop-up (#4034).
  '/api/v1/energy': {
    level: 'healthy',
    preference: 'balanced',
    windows: [],
    services: [],
    sources: [],
    weeklyJobs: { newGames: { limit: 2, remaining: 2 }, resetsAt: '2026-12-07T08:00:00.000Z' },
  },
  '/api/v1/budget/status': {
    units: 1.2,
    label: 'coins',
    remainingPercent: 40,
    unitLabel: 'coins',
    resetsAt: '2026-12-03T09:00:00.000Z',
    freeSlots: { new_game: 1, edit: 1 },
    queued: [],
  },
};

export function appMocks(fixture: string): Record<string, unknown> {
  if (fixture === 'new-game') return BASE_MOCKS;
  const own = fixtureOf(fixture);
  if (own) {
    const posts = Object.entries(own.post).map(([path, mock]) => [`POST ${path}`, mock]);
    return { ...BASE_MOCKS, ...own.get, ...Object.fromEntries(posts) };
  }
  throw new Error(`unknown app capture fixture: ${fixture}`);
}

/** A POST mock may answer from the request's JSON body. */
export function mockJson(mock: unknown, request: { postDataJSON(): unknown }): unknown {
  return typeof mock === 'function' ? (mock as (body: unknown) => unknown)(request.postDataJSON()) : mock;
}

/** The element that shows the fixture's route has rendered. */
export function fixtureHead(fixture: string): string {
  return fixtureOf(fixture)?.head ?? (fixture === 'new-game' ? '.new-game-head' : 'button[aria-label="Menu"]');
}

/** What the game's frame shows; a screen without a game asks for none. */
export const fixtureFrame = (fixture: string): string | undefined => fixtureOf(fixture)?.frame;

export const fixtureLocale = (fixture: string): string => fixtureOf(fixture)?.locale ?? 'en-US';

/** A new tab whose storage is filled before the app starts (New Game keeps its choices in local storage, #3256). */
export async function openTab(context: { newPage(): Promise<Page> }, fixture: string): Promise<Page> {
  const page = await context.newPage();
  await page.addInitScript(
    (entries) => {
      if (window === window.top)
        for (const [key, value] of entries) {
          sessionStorage.setItem(key, value);
          localStorage.setItem(key, value);
        }
    },
    Object.entries(fixtureOf(fixture)?.session ?? {}),
  );
  return page;
}

/** A chat's event stream: every message once, then nothing new for a reader that comes back. */
export function fixtureStream(fixture: string, url: URL): string | undefined {
  const messages = fixtureOf(fixture)?.streams?.[url.pathname];
  if (!messages) return undefined;
  const since = Number(url.searchParams.get('since') ?? 0);
  const rows = messages.map((message, index) => `id: ${index + 1}\ndata: ${JSON.stringify(message)}\n\n`);
  return `retry: 60000\n\n${rows.slice(since).join('')}`;
}

/** The steps from the loaded route to the board's state. */
export async function arriveAt(fixture: string, page: Page): Promise<void> {
  await fixtureOf(fixture)?.arrive(page);
}
