import type { AppFixture } from './parity-app-logo.js';

type Page = Parameters<AppFixture['arrive']>[0];
const timeout = { timeout: 10_000 };
const NOW = Date.parse('2026-12-01T12:00:00Z');
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();
const by = 'you';
const STOPPED = { at: '2026-12-01T14:32:00Z', by };

/** The sample figures of AdminCosts.dc.html. */
const provider = (
  id: string,
  spentUsd: number,
  forecastUsd: number,
  limitUsd: number | null,
  reset: string,
  basis: 'fixed' | 'reported' | 'estimated',
  readMinutes: number,
) => ({
  id,
  spentUsd: spentUsd as number | null,
  forecastUsd: forecastUsd as number | null,
  limitUsd,
  resetsAt: `${reset}T00:00:00Z`,
  basis,
  readAt: basis === 'fixed' ? null : ago(readMinutes),
  failedAt: null as string | null,
  billUrl: `https://example.com/${id}/billing`,
  autoStop: id === 'elevenlabs',
  stopped: null as typeof STOPPED | null,
  history: [
    ...(limitUsd ? [{ kind: 'limit', at: '2026-12-02T09:00:00Z', by, fromUsd: limitUsd * 0.75, toUsd: limitUsd }] : []),
    { kind: 'resumed', at: '2026-11-14T09:00:00Z', by },
    { kind: 'stopped', at: '2026-11-13T09:00:00Z', by: 'limit' },
  ],
});
type Provider = ReturnType<typeof provider>;
const month = '2027-01-01';
const providers = () => [
  provider('agents', 400, 400, null, '2026-12-28', 'fixed', 0),
  provider('openrouter', 31.8, 47, 60, month, 'reported', 22),
  provider('elevenlabs', 18.4, 27, 40, month, 'estimated', 5),
  provider('netlify', 14.2, 23, 25, '2027-01-03', 'reported', 40),
  provider('railway', 11.9, 17, 30, month, 'reported', 31),
  provider('images', 7.1, 11, 25, month, 'estimated', 5),
  provider('cloudflare', 6.35, 9, 20, month, 'reported', 18),
  provider('actions', 3.6, 5, 15, month, 'reported', 52),
];
function costs(changes: Record<string, Partial<Provider>> = {}, stopped: typeof STOPPED | null = null) {
  /* A stopped API spends no more, so its forecast is what it has spent; a host's bill goes on. */
  const list = providers().map((sample) => {
    const one = { ...sample, ...changes[sample.id] };
    const paused = (stopped || one.stopped) && one.limitUsd && !['netlify', 'railway', 'cloudflare'].includes(one.id);
    return paused ? { ...one, forecastUsd: one.spentUsd } : one;
  });
  const sum = (key: 'spentUsd' | 'forecastUsd') => list.reduce((total, one) => total + (one[key] ?? 0), 0);
  const estimated = list.filter(({ basis }) => basis === 'estimated');
  return {
    total: {
      spentUsd: sum('spentUsd'),
      forecastUsd: sum('forecastUsd'),
      limitUsd: 700,
      resetsAt: `${month}T00:00:00Z`,
      autoStop: false,
      stopped,
      history: [],
      estimatedUsd: estimated.reduce((total, { spentUsd }) => total + (spentUsd ?? 0), 0),
    },
    providers: list,
  };
}
const overLimit = { spentUsd: 27.4, forecastUsd: 46 };

const admin = { userId: 'u1', email: 'kit@example.com', role: 'admin' };
const get = (view: ReturnType<typeof costs>) => ({
  '/api/v1/me': { user: { id: 'u1', email: admin.email }, platformRole: 'admin', capability: 'creator' },
  '/api/v1/me/review-games': { games: [] },
  '/api/v1/jobs': { jobs: [] },
  '/api/v1/admin/costs': view,
  '/api/v1/admin/assets': { originals: 'licence' },
  '/api/v1/admin/gameplay': { paidApisDuringGameplay: false },
  '/api/v1/admin/users': {
    users: [
      { ...admin, name: 'Kit', addedBy: 'u1', addedAt: '2026-11-20T12:00:00Z', lastSignInAt: '2026-12-01T09:00:00Z' },
    ],
  },
  '/api/v1/admin/settings': {
    resetZone: 'UTC',
    slots: { new_game: 2, edit: 2 },
    platformCapMicroUsd: 10_000_000,
    unitLabel: 'coins',
    microUsdPerUnit: 1_000_000,
  },
  '/api/v1/admin/budget': {
    dayMicroUsd: 0,
    platformCapMicroUsd: 10_000_000,
    resetsAt: '2026-12-02T00:00:00Z',
    unitLabel: 'coins',
    microUsdPerUnit: 1_000_000,
    slots: { new_game: 2, edit: 2 },
    inUse: { new_game: 0, edit: 0 },
    queued: [],
    accounts: [{ ...admin, dailyMicroUsd: 1_000_000, remainingMicroUsd: 1_000_000 }],
  },
});

/** Opens a provider's row (or presses a button) and waits for the dialog. */
const dialog = (press: (page: Page) => Promise<void>, title: string) => async (page: Page) => {
  await page.getByRole('heading', { name: 'Budgets' }).waitFor(timeout);
  await press(page);
  await page.getByRole('heading', { name: title }).waitFor(timeout);
  await page.mouse.move(0, 0);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
};
const row = (id: string) => (page: Page) => page.locator(`[data-provider=${id}] .costs-row`).click(timeout);

const view = (data: ReturnType<typeof costs>, arrive?: AppFixture['arrive']): AppFixture => ({
  head: 'h1',
  locale: 'en-GB',
  post: {},
  get: get(data),
  arrive:
    arrive ??
    (async (page) => {
      await page.getByText('Agent plans', { exact: true }).waitFor(timeout);
      await page.mouse.move(0, 0);
    }),
});

/** Admin > Resources in the nine views of AdminCosts.dc.html. */
export const COSTS_FIXTURES: Record<string, AppFixture> = {
  'admin-costs': view(costs()),
  'admin-costs-near': view(costs({ elevenlabs: { spentUsd: 34.6, forecastUsd: 51 } })),
  'admin-costs-over': view(costs({ netlify: overLimit })),
  'admin-costs-stop': view(
    costs({ netlify: overLimit }),
    dialog((page) => page.getByRole('button', { name: 'Stop deploys' }).click(timeout), 'Stop Netlify?'),
  ),
  'admin-costs-stopped': view(costs({}, STOPPED)),
  'admin-costs-readings': view(
    costs({
      railway: { spentUsd: null, forecastUsd: null, readAt: null, failedAt: ago(25) },
      cloudflare: { readAt: ago(2 * 24 * 60), failedAt: ago(18) },
    }),
  ),
  'admin-costs-provider': view(costs(), dialog(row('elevenlabs'), 'ElevenLabs voice')),
  'admin-costs-stop-all': view(
    costs(),
    dialog((page) => page.getByRole('button', { name: 'Stop all' }).click(timeout), 'Stop all paid services?'),
  ),
  'admin-costs-turn-on': view(
    costs({ netlify: { ...overLimit, stopped: STOPPED } }),
    dialog(row('netlify'), 'Turn Netlify back on'),
  ),
};
