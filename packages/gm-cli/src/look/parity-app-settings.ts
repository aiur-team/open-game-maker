import type { AppFixture } from './parity-app-logo.js';

type Page = Parameters<AppFixture['arrive']>[0];
const showing = (text: string) => async (page: Page) => {
  await page.getByText(text, { exact: true }).first().waitFor({ timeout: 10_000 });
  await page.mouse.move(0, 0);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
};

/* The people, agents, services and numbers of the boards in prototypes/ui/settings-tabs and settings-agents-people. */
const JOINED = '2026-11-20T12:00:00.000Z';
const user = (name: string | null, role: string, email: string, newGames: number | null = null) => ({
  email,
  role,
  name,
  addedBy: 'u1',
  addedAt: name ? JOINED : '2025-12-29T12:00:00.000Z',
  lastSignInAt: name ? '2026-11-30T12:00:00.000Z' : null,
  weeklyBudget: newGames === null ? undefined : { newGames },
});
const users = [
  user('Kit', 'admin', 'kit@example.com'),
  user('Ari', 'maker', 'ari@example.com', 2),
  user('Kim', 'player', 'kim@example.com'),
  user(null, 'maker', 'new.player@example.com'),
];
const agent = (agentId: string, kind: 'key' | 'sign-in', clientName: string, lastSeenAt: string) => ({
  agentId,
  kind,
  clientName,
  machineName: 'studio-laptop',
  createdAt: JOINED,
  lastSeenAt,
  expiresAt: '2099-01-01T00:00:00.000Z',
});
const routing = (codex: string) =>
  Object.fromEntries(
    ['sonnet:low', 'sonnet:medium', 'opus:high', 'opus:high', 'opus:max'].map((claude, index) => [
      String(index + 1),
      [`claude:${claude}`, codex],
    ]),
  );
const rules = (priority: string[]) => ({
  account_selection: 'priority',
  priority,
  routing: routing('codex:sol:medium'),
});

/** The board's bars are percentages of the limit: what is spent, and what it comes to. */
const cost = (spentUsd: number, limitUsd: number | null, forecast: number, resetsAt = '2027-01-01T12:00:00Z') => ({
  spentUsd,
  forecastUsd: limitUsd === null ? spentUsd : (limitUsd * forecast) / 100,
  limitUsd,
  resetsAt,
  autoStop: false,
  stopped: null,
  history: [],
});
const provider = (id: string, ...of: Parameters<typeof cost>) => ({
  ...cost(...of),
  id,
  basis: of[1] === null ? 'fixed' : 'reported',
  readAt: '2026-12-01T11:00:00Z',
  failedAt: null,
  billUrl: null,
});
const costs = {
  total: { ...cost(509.55, 700, 81), forecastUsd: 568, estimatedUsd: 41.7 },
  providers: [
    provider('agents', 400, null, 0),
    provider('openrouter', 31.8, 60, 78),
    provider('elevenlabs', 34.6, 40, 100),
    provider('netlify', 14.2, 25, 92, '2027-01-02T12:00:00Z'),
    provider('railway', 11.9, 30, 57),
    provider('images', 7.1, 25, 44),
    provider('cloudflare', 6.35, 20, 45),
    provider('actions', 3.6, 15, 33),
  ],
};
/** Somebody who used this much on so many games and tasks. */
const player = (id: string, name: string, percent: number, games: number, tasks: number) => ({
  id,
  name,
  mineralsPercent: percent,
  gasPercent: percent,
  games: Array.from({ length: games }, (_, game) => ({
    id: `${id}-${game}`,
    title: 'Moon Harbor',
    imageUrl: null,
    mineralsPercent: 0,
    gasPercent: 0,
    active: [],
    previous: Array.from({ length: game ? 1 : tasks - games + 1 }, (_, task) => ({
      id: `${id}-${game}-${task}`,
      title: 'Boat',
      detail: 'Codex agent',
      imageUrl: null,
      mineralsPercent: 0,
      gasPercent: 0,
      stopped: false,
      at: JOINED,
    })),
  })),
});
const settings = {
  resetZone: 'America/New_York',
  unitLabel: 'coins',
  microUsdPerUnit: 100_000,
  platformCapMicroUsd: 40_000_000,
  slots: { new_game: 2, edit: 4 },
  hardCapMultiplier: 2,
};
const energy = {
  level: 'healthy',
  preference: 'balanced',
  windows: [],
  services: [],
  sources: [],
};
const admin = {
  '/auth/get-session': {
    user: { id: 'u1', name: 'Kit', email: 'kit@example.com' },
    session: { id: 's1', userId: 'u1', expiresAt: '2099-01-01T00:00:00.000Z' },
  },
  '/auth/passkey/list-user-passkeys': [{ id: 'p1', userId: 'u1', name: 'This phone' }],
  '/api/v1/me': {
    user: { id: 'u1', email: 'kit@example.com' },
    platformRole: 'admin',
    capability: 'creator',
    name: 'Kit',
  },
  '/api/v1/me/review-games': { games: [{ id: 'g1', title: 'Moon Harbor', ownerId: 'u1', slug: null }] },
  '/api/v1/jobs': { jobs: [] },
  '/api/v1/me/devices': { devices: [] },
  '/api/v1/github/connection': { connected: true, login: 'kit-makes' },
  /* The Menu button asks the game for its work. */
  '/api/v1/games/g1/review-rounds': { rounds: [] },
  '/api/v1/games/g1/previews': { previews: [] },
  '/api/v1/games/g1/tickets/completed': { tickets: [] },
  '/api/v1/games/g1/workers': {
    workers: ['1', '2', '3'].map((ticket) => ({ ticket, title: 'Boat', state: 'in-progress', running: true })),
  },
  '/api/v1/me/agents': {
    agents: [
      agent('a1', 'key', 'My agent', '2026-12-01T10:00:00Z'),
      agent('a2', 'sign-in', 'Claude Code', '2026-11-30T12:00:00Z'),
    ],
  },
  '/api/v1/energy/agent-rules': rules(['claude', 'codex']),
  '/api/v1/energy/admin': {
    ...energy,
    limits: { day: 40_000_000, week: null, month: null },
    usage: { day: 0, week: 0, month: 0, voice: null, images: null },
    resources: [],
  },
  '/api/v1/energy/resources/admin': {
    players: [player('u1', 'Kit', 58, 4, 15), player('u2', 'Ari', 42, 2, 6)],
    assets: [],
  },
  '/api/v1/admin/gameplay': { paidApisDuringGameplay: false },
  '/api/v1/admin/costs': costs,
  '/api/v1/admin/settings': settings,
  '/api/v1/admin/users': { users },
  '/api/v1/admin/mail': { mail: [] },
  '/api/v1/admin/budget': {
    dayMicroUsd: 0,
    platformCapMicroUsd: settings.platformCapMicroUsd,
    resetsAt: '2026-12-02T00:00:00Z',
    unitLabel: 'coins',
    microUsdPerUnit: settings.microUsdPerUnit,
    slots: settings.slots,
    inUse: { new_game: 0, edit: 0 },
    queued: [],
    accounts: [
      {
        userId: 'u2',
        email: 'ari@example.com',
        role: 'maker',
        dailyMicroUsd: 10_000_000,
        remainingMicroUsd: 3_500_000,
      },
    ],
  },
};

const tab = (arrival: string, more: Record<string, unknown> = {}): AppFixture => ({
  head: 'h1',
  post: {},
  get: { ...admin, ...more },
  locale: 'en-GB', // The boards write "1 Jan".
  arrive: showing(arrival),
});

/** The tabs of Settings as an admin sees them. */
export const SETTINGS_FIXTURES: Record<string, AppFixture> = {
  'settings-account': tab('This phone'),
  'settings-agents': tab('Order'),
  // The board names one model for each size, which the app does while one agent is on.
  'settings-agents-claude': tab('Order', { '/api/v1/energy/agent-rules': rules(['claude']) }),
  'settings-budget': tab('Limits'),
  'settings-people': tab('Invite someone'),
  'settings-person': {
    ...tab('Invite someone'),
    async arrive(page) {
      await page.getByRole('button', { name: /^A?Ari/ }).click({ timeout: 10_000 });
      await showing('New games a week')(page);
    },
  },
};
