import { openTaskMessages } from '../qa-review-checks.js';
import { EDITOR_FIXTURES } from './parity-app-editor.js';
import { EVERYDAY_FIXTURES } from './parity-app-everyday.js';
import { LOGO_FIXTURES, type AppFixture } from './parity-app-logo.js';
import { NEW_GAME_FIXTURES } from './parity-app-new-game.js';
import { ADMIN_FIXTURES } from './parity-app-admin.js';
import { COSTS_FIXTURES } from './parity-app-costs.js';
import { ASSET_FIXTURES } from './parity-app-assets.js';
import { ARENA_FIXTURES } from './parity-app-editor-arena.js';
import { LIBRARY_FIXTURES } from './parity-app-library.js';
import { WORK_FIXTURES } from './parity-app-work.js';

type Browser = Awaited<ReturnType<typeof import('@ogm/gm-verify').launchWebkit>>;
type Page = Awaited<ReturnType<Browser['newPage']>>;

const FIXTURES: Record<string, AppFixture> = {
  ...LOGO_FIXTURES,
  ...EVERYDAY_FIXTURES,
  ...EDITOR_FIXTURES,
  ...NEW_GAME_FIXTURES,
  ...WORK_FIXTURES,
  ...ADMIN_FIXTURES,
  ...COSTS_FIXTURES,
  ...LIBRARY_FIXTURES,
  ...ASSET_FIXTURES,
  ...ARENA_FIXTURES,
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
  if (fixture === 'ticket-chat') return { ...BASE_MOCKS, ...TICKET_CHAT_MOCKS };
  throw new Error(`unknown app capture fixture: ${fixture}`);
}

/** The ticket chat board (TicketChat.dc.html): a running build's Messages tab, opened from Activity. */
const game = 'g_parity';
const at = '2026-12-01T11:00:00.000Z';
const stage = (id: string, lane: string, kind: string, status: string, needs: string[] = []) => ({
  id,
  lane,
  kind,
  status,
  needs,
  round: status === 'pending' ? null : 1,
});
const messages = [
  { actor: 'agent', text: 'Round 2 is up.' },
  { actor: 'creator', text: 'Make the bend wider near the camp' },
  { actor: 'agent', text: 'I’ll widen the bend and adjust the trees.' },
];

const TICKET_CHAT_MOCKS: Record<string, unknown> = {
  '/api/v1/games': { games: [{ id: game, ownerId: 'u1', title: 'Forest', repo: null, createdAt: at }] },
  [`/api/v1/games/${game}/workers`]: {
    workers: [{ ticket: '12', title: 'Forest road', percent: 55, etaSeconds: null }],
  },
  [`/api/v1/games/${game}/build-order`]: { features: [] },
  [`/api/v1/games/${game}/tickets/completed`]: { tickets: [] },
  [`/api/v1/games/${game}/tickets/12/detail`]: {
    ticket: '12',
    title: 'Forest road',
    status: 'working',
    phase: 'work',
    running: true,
    activity: null,
    summary: null,
    issueUrl: null,
    pr: null,
    mediaPending: 0,
    media: [],
    timeline: [],
  },
  [`/api/v1/games/${game}/tickets/12/conversation`]: {
    workerState: 'running',
    workerUnavailable: false,
    messages: messages.map((message, index) => ({ id: `${index}`, ...message })),
  },
  [`/api/v1/games/${game}/tickets/12/workflow`]: {
    workflow: {
      title: 'Forest road',
      interpretation: null,
      request: 'Make the road bend wider near the camp',
      stages: [
        stage('mock', 'request', 'work', 'completed'),
        stage('implementation', 'request', 'work', 'running', ['mock']),
        stage('implementation_review', 'request', 'gate', 'pending', ['implementation']),
      ],
    },
  },
  [`/api/v1/games/${game}/tickets/12/model`]: { value: null, default: null, options: [], editable: false },
  [`/api/v1/games/${game}/tickets/12/stills`]: { stills: [] },
  'POST /api/v1/short-links': { path: '/s/parity' },
  [`/api/v1/games/${game}/tickets/12/timeline`]: { timeline: [] },
  [`/api/v1/games/${game}/tickets/12/commands`]: { commands: [] },
  [`/api/v1/games/${game}/tickets/12/previews`]: { previews: [] },
  [`/api/v1/games/${game}/tickets/12/review-rounds`]: { rounds: [] },
  '/api/v1/jobs': { jobs: [] },
  [`/api/v1/games/${game}/commands`]: { commands: [] },
  [`/api/v1/games/${game}/previews`]: { previews: [] },
  [`/api/v1/games/${game}/review-rounds`]: { rounds: [] },
  [`/api/v1/games/${game}/reviews`]: { reviews: [] },
  [`/api/v1/games/${game}/branches`]: { branches: [] },
  [`/api/v1/games/${game}/editor/scenes`]: { scenes: [] },
  '/api/v1/energy': { level: 'limited', preference: 'balanced', windows: [], services: [] },
  // A probe only: the capture never starts a call, so the socket URL is never opened.
  'POST /api/v1/voice/token': { token: 't', url: 'wss://voice.invalid', expires_at: '2099-01-01T00:00:00.000Z' },
};

/** Menu, Activity, the running task, its Details, then its messages: the path a creator takes. */
export async function openTicketChat(page: Page): Promise<void> {
  const timeout = { timeout: 30_000 };
  await page.locator('button[aria-label="Menu"]').click(timeout);
  await page.getByRole('button', { name: 'Activity', exact: true }).click(timeout);
  const row = page.getByRole('region', { name: 'Activity' }).getByRole('button', { name: /^Forest road/u });
  await row.click(timeout);
  await row.locator('..').getByRole('button', { name: 'Details', exact: true }).click(timeout);
  await openTaskMessages(page.getByRole('dialog', { name: 'Forest road' }), timeout.timeout);
  await page.getByText(messages[2]!.text).waitFor(timeout);
  // The board has no pointer resting on the tab that was pressed.
  await page.mouse.move(0, 0);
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

/** A new tab whose session storage is filled before the app starts. */
export async function openTab(context: { newPage(): Promise<Page> }, fixture: string): Promise<Page> {
  const page = await context.newPage();
  await page.addInitScript(
    (entries) => {
      if (window === window.top) for (const [key, value] of entries) sessionStorage.setItem(key, value);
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
  if (fixture === 'ticket-chat') await openTicketChat(page);
  await fixtureOf(fixture)?.arrive(page);
}
