type Browser = Awaited<ReturnType<typeof import('@ogm/gm-verify').launchWebkit>>;
type Page = Awaited<ReturnType<Browser['newPage']>>;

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

export const TICKET_CHAT_MOCKS: Record<string, unknown> = {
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

/** Menu, Activity, the running ticket, its Details, then Conversation: the path a creator takes. */
export async function openTicketChat(page: Page): Promise<void> {
  const timeout = { timeout: 30_000 };
  await page.locator('button[aria-label="Menu"]').click(timeout);
  await page.getByRole('button', { name: 'Activity', exact: true }).click(timeout);
  const row = page.getByRole('region', { name: 'Activity' }).getByRole('button', { name: /^Forest road/u });
  await row.click(timeout);
  await row.locator('..').getByRole('button', { name: 'Details', exact: true }).click(timeout);
  await page.getByRole('dialog', { name: 'Forest road' }).getByRole('button', { name: 'Conversation' }).click(timeout);
  await page.getByText(messages[2]!.text).waitFor(timeout);
}
