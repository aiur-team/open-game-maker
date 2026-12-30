import type { AppFixture } from './parity-app-logo.js';
import { openTaskMessages } from '../qa-review-checks.js';

type Page = Parameters<AppFixture['arrive']>[0];
const timeout = { timeout: 30_000 };

/** The sample of `prototypes/ui/review-everywhere`: a boss with six clips to choose from, and what was said before. */
const GAME = 'goblin';
const TICKET = '12';
const TITLE = 'Big goblin boss';
const QUESTION = 'Which goblin boss should we build?';
const NOW = Date.parse('2026-12-01T12:00:00Z');
const ago = (hours: number) => new Date(NOW - hours * 3_600_000).toISOString();
const DAY = 24;

/* The prototype's pictures are plain grey here, as the bought art may not be public. */
const GREY = '/api/v1/stand-in/grey.png';
const greyPicture = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNoAAAAggCBd81ytgAAAABJRU5ErkJggg==',
  'base64',
);

const round = (id: string, number: number, question: string, hours: number, more: object = {}) => ({
  id,
  round: number,
  ticket: TICKET,
  question,
  postedAt: ago(hours + 0.5),
  verdictAt: ago(hours),
  verdict: 'approved',
  media: [{ kind: 'still', url: GREY }],
  ...more,
});
const rounds = [
  round('interact', 1, 'Which things should you interact with?', 9 * DAY, {
    decisionIds: ['interact'],
  }),
  round('sounds', 2, 'Do the block and hit sounds fit?', 8 * DAY, { media: [] }),
  round('openings', 5, 'Which forest opening fits?', 2 * DAY + 8, { verdict: 'kill' }),
  round('swamp', 6, 'Does the mountain match the one you liked?', 2 * DAY + 4, { verdict: 'needs_work' }),
  round('doors', 1, 'Do the doors sit right now?', 1),
  round('boss', 1, QUESTION, 10, { verdict: null, verdictAt: null, commandIds: ['boss'] }),
];
const interact = {
  id: 'interact',
  game_id: GAME,
  job_id: null,
  ticket: TICKET,
  title: TITLE,
  command_id: 'interact',
  decision_id: 'interact',
  question: 'Which things should you interact with?',
  option_id: 'crates',
  likes: [{ option_id: 'crates', label: 'Crates and barrels' }],
  dislikes: [],
  notes: null,
  at: ago(9 * DAY),
};
const boss = {
  job_id: null,
  ticket: TICKET,
  title: TITLE,
  command_id: 'boss',
  decision_id: 'boss',
  review_round_id: 'boss',
  version: 1,
  question: QUESTION,
  pick: 'one',
  options: ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => ({
    id,
    label: `Boss ${id.toUpperCase()}`,
    media: { url: `/api/v1/stand-in/boss-${id}.mp4`, poster: GREY, width: 600, height: 440, kind: 'video' },
  })),
  blocking: false,
  opened_at: ago(10),
  review_number: 1,
};
const said: ['agent' | 'creator', string, number][] = [
  ['agent', 'The crates are in. Treasure and the trader are out.', 9 * DAY - 1],
  ['agent', 'The mountain is rebuilt with a small carved opening, and the stairs sit inside the cave.', 2 * DAY + 7],
  ['agent', 'Pools now stay off the ridge, so the swamp gets every mountain rock the forest has.', 2 * DAY + 3],
  ['creator', 'doors are very often turned the wrong way, their sides should touch the walls', 4],
  ['agent', 'Doors now turn to fill their doorway, padlock on the side you see.', 2],
  ['creator', 'let’s make this much larger, and fatter goblin than the current bosses.', 0.9],
  ['agent', 'Six bosses are up, each in the boss hall.', 0.8],
];
/** Requests of other games: the count on the menu. */
const elsewhere = ['21', '22', '23', '24'].map((ticket) => ({
  identity: {
    source: 'game',
    daemon: 'blobs',
    repo: 'example/blobs',
    ticket,
    command_id: `dec_00000000000000${ticket}`,
    game_id: 'g_00000000-0000-4000-8000-000000000001',
  },
  command: {
    ...boss,
    options: boss.options.map(({ id, label }) => ({ id, label })),
    ticket,
    command_id: `dec_00000000000000${ticket}`,
    decision_id: `dec_00000000000000${ticket}`,
    review_round_id: undefined,
  },
  game_title: 'Blobs VS Blocks',
}));
const stage = (id: string, kind: string, status: string, needs: string[] = []) => ({
  id,
  lane: 'request',
  kind,
  status,
  needs,
  round: status === 'pending' ? null : 1,
});

const timeline = [
  ['18:20', 'Mock started'],
  ['18:48', 'Mock approved'],
  ['19:36', 'Prototype approved'],
  ['20:57', 'Build ready for review'],
].map(([at, label]) => ({ at: `2026-12-01T${at}:00.000Z`, kind: 'round_started', label, quote: null }));

const game = {
  id: GAME,
  slug: GAME,
  ownerId: 'u1',
  title: 'Goblin Cellar',
  coverUrl: GREY,
  repo: null,
  createdAt: ago(20 * DAY),
  canPlay: true,
  canEdit: true,
};
const at = `/api/v1/games/${GAME}`;
const task = `${at}/tickets/${TICKET}`;
const get: Record<string, unknown> = {
  [GREY]: greyPicture,
  '/api/v1/games': { games: [game] },
  [`/api/v1/games/resolve/${GAME}`]: { game },
  [at]: game,
  '/api/v1/jobs': { jobs: [] },
  '/api/v1/me/tasks': { tasks: elsewhere, incomplete: false },
  [`${at}/workers`]: {
    workers: [
      {
        ticket: TICKET,
        title: TITLE,
        state: 'in-progress',
        percent: 80,
        last: 'Six models up',
        etaSeconds: null,
        elapsedSeconds: 9600,
      },
    ],
  },
  [`${at}/build-order`]: { features: [] },
  [`${at}/tickets/completed`]: { tickets: [] },
  [`${at}/commands`]: { commands: [boss] },
  [`${at}/reviews`]: { reviews: [interact] },
  [`${at}/review-rounds`]: { rounds },
  [`${at}/review-drafts`]: { drafts: [] },
  [`${at}/previews`]: { previews: [] },
  [`${at}/branches`]: { branches: [] },
  [`${at}/editor/scenes`]: { scenes: [] },
  [`${task}/detail`]: {
    ticket: TICKET,
    title: TITLE,
    status: 'waiting_on_creator',
    phase: 'work',
    running: false,
    activity: null,
    summary: 'Six models up',
    issueUrl: null,
    pr: null,
    mediaPending: 0,
    media: [],
    timeline,
  },
  [`${task}/conversation`]: {
    workerState: 'running',
    workerUnavailable: false,
    messages: said.map(([actor, text, hours], index) => ({ id: `${index}`, actor, text, at: ago(hours) })),
  },
  [`${task}/workflow`]: {
    workflow: {
      title: TITLE,
      interpretation: null,
      request: 'A much larger goblin boss',
      stages: [
        stage('mock', 'work', 'completed'),
        stage('prototype', 'work', 'completed', ['mock']),
        stage('implementation', 'work', 'completed', ['prototype']),
        stage('implementation_review', 'gate', 'waiting', ['implementation']),
        stage('verification', 'work', 'pending', ['implementation_review']),
        ...['boss_model', 'club_swing', 'arena_lights'].map((id) => ({ ...stage(id, 'work', 'completed'), lane: id })),
      ],
    },
  },
  [`${task}/model`]: { value: null, default: null, options: [], editable: false },
  [`${task}/stills`]: { stills: [] },
  [`${task}/timeline`]: { timeline },
  [`${task}/commands`]: { commands: [] },
  [`${task}/previews`]: { previews: [] },
  [`${task}/review-rounds`]: { rounds: [] },
};
const post = {
  '/api/v1/short-links': { path: '/s/parity' },
  // The other games' requests have no picture here, which the menu asks for.
  ...Object.fromEntries(
    elsewhere.map(({ identity: { game_id, command_id } }) => [
      `/api/v1/games/${game_id}/commands/${command_id}/missing-media`,
      {},
    ]),
  ),
  // A probe only: the capture never starts a call, so the socket URL is never opened.
  '/api/v1/voice/token': { token: 't', url: 'wss://voice.invalid', expires_at: '2099-01-01T00:00:00.000Z' },
};

async function rest(page: Page) {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  // The boards have no pointer resting on what was pressed.
  await page.mouse.move(0, 0);
}

/** Menu, Activity, the running task, its Details, then its messages: the path a creator takes. */
async function openTicketChat(page: Page): Promise<void> {
  if (page.viewportSize()!.height < 600)
    // On a sideways phone a small library opens its game by itself, over the menu.
    await page
      .getByRole('button', { name: 'Close game' })
      .click({ timeout: 5_000 })
      .catch(() => undefined);
  await page.locator('button[aria-label^="Menu"]').click(timeout);
  await page.getByRole('button', { name: 'Activity', exact: true }).click(timeout);
  const row = page
    .getByRole('region', { name: 'Activity' })
    .getByRole('button', { name: new RegExp(`^${TITLE}`, 'u') });
  await row.click(timeout);
  await row.locator('..').getByRole('button', { name: 'Details', exact: true }).click(timeout);
  const dialog = page.getByRole('dialog', { name: TITLE });
  await openTaskMessages(dialog, timeout.timeout);
  await dialog.locator('.fixbar.open').waitFor(timeout);
  await dialog.getByText(said.at(-1)![1]).waitFor(timeout);
  await dialog
    .getByText('Which things should you interact with?')
    .first()
    .waitFor({ state: 'attached', ...timeout });
  await rest(page);
}

const head = 'button[aria-label^="Menu"]';
export const TICKET_FIXTURES: Record<string, AppFixture> = {
  /** The page `chat`: the review open, no message bar under it. */
  'ticket-chat': { head, get, post, arrive: openTicketChat },
  /** The page `chosen`: A has its thumbs up. */
  'ticket-chosen': {
    head,
    get,
    post: { ...post, [`${at}/review-drafts/boss%3A1`]: {} },
    async arrive(page) {
      await openTicketChat(page);
      await page.locator('.fixbar').getByRole('button', { name: 'A, thumbs up' }).click(timeout);
      await rest(page);
    },
  },
  /** The page `collapsed`: the request folded above the message bar. */
  'ticket-collapsed': {
    head,
    get,
    post,
    async arrive(page) {
      await openTicketChat(page);
      await page.locator('.fixbar').getByRole('button', { name: 'Collapse review' }).click(timeout);
      await rest(page);
    },
  },
  /** The same request on its own page. */
  'review-card': {
    head: '.rv',
    get,
    post,
    async arrive(page) {
      await page.locator('.rv').getByText('Round 1').waitFor(timeout);
      await rest(page);
    },
  },
};
