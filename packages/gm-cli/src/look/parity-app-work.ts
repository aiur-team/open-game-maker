import type { AppFixture } from './parity-app-logo.js';
import { planFixtures } from './parity-app-plan.js';

type Page = Parameters<AppFixture['arrive']>[0];
const timeout = { timeout: 10_000 };
const art = (hash: string) => `/_blob/${hash}`;
const maker = { ownerId: 'u1', canPlay: true, canEdit: true, canManageAccess: true, canManageRelease: true };

async function rest(page: Page) {
  await page.mouse.move(0, 0);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
}
const showing = (text: string) => async (page: Page) => {
  await page.getByText(text).first().waitFor(timeout);
  await rest(page);
};

const game = (id: string, title: string, cover: string, more: object = {}) => ({
  ...maker,
  id,
  slug: id,
  title,
  coverUrl: art(cover),
  repo: null,
  createdAt: '2026-11-20T12:00:00.000Z',
  visibility: 'listed',
  releaseState: 'released',
  ...more,
});

/** Everything a game's own screens ask for, with nothing in it unless given. */
const about = (it: { id: string }, more: Record<string, unknown> = {}) => {
  const at = `/api/v1/games/${it.id}`;
  const own = Object.fromEntries(Object.entries(more).map(([path, value]) => [`${at}${path}`, value]));
  return {
    '/api/v1/games': { games: [it] },
    '/api/v1/jobs': { jobs: [] },
    [at]: it,
    [`${at}/branches`]: { branches: [] },
    [`${at}/builds`]: { builds: [] },
    [`${at}/releases`]: { releases: [] },
    [`${at}/previews`]: { previews: [] },
    [`${at}/commands`]: { commands: [] },
    [`${at}/reviews`]: { reviews: [] },
    [`${at}/review-rounds`]: { rounds: [] },
    [`${at}/access`]: { users: [] },
    [`${at}/external-source`]: { source: null },
    [`${at}/editor/scenes`]: { scenes: [] },
    [`${at}/review-drafts`]: { drafts: [] },
    [`/api/v1/games/resolve/${it.id}`]: { game: it },
    [`${at}/workers`]: { workers: [] },
    [`${at}/tickets/completed`]: { tickets: [] },
    [`${at}/build-order`]: { features: [] },
    ...own,
  };
};

/** Versions.dc.html: a preview, Main, the live 3.0.0 opened, three older releases and the forest branch. */
const release = (version: string, day: string, seq: number, items: string[]) => ({
  id: `r${seq}`,
  version,
  seq,
  buildId: `b${seq}`,
  gameId: 'versions',
  snapshotId: `s${seq}`,
  gitTag: `v${version}`,
  kind: 'publish',
  publishedBy: 'u1',
  publishedAt: `2026-${day}T12:00:00Z`,
  changelog: { summary: items[0], items: items.map((text) => ({ kind: 'add', text })) },
});
const versions = about(game('versions', 'Dusk Helm', '726322b49cbb6779addc964e3cf5fdd9'), {
  '/previews': {
    previews: [{ ticket: '12', buildId: 'preview-1', createdAt: '2026-12-17T12:00:00Z', title: 'Boss arena' }],
  },
  '/releases': {
    releases: [
      release('2.0.0', '11-30', 1, ['First forest']),
      release('2.2.0', '12-08', 2, ['Added forest levels', 'Improved torch lighting']),
      release('2.2.1', '12-11', 3, ['Fixed the forest gate']),
      release('3.0.0', '12-14', 4, ['Added the boss arena']),
    ],
  },
  '/branches': {
    branches: [
      { id: 'main', name: 'main', status: 'active', version: '3.0.0', latestBuildId: 'b4' },
      { id: 'forest', name: 'forest', status: 'active', version: '3.0.1', latestBuildId: 'b5' },
    ],
  },
  '/branches/main/design': { rev: 1, buildId: 'b4', doc: { schemaVersion: 1, globals: {}, entities: {} } },
  '/published': { buildId: 'b4', releaseId: 'r4', version: '3.0.0' },
  '/builds': { builds: [{ id: 'b4', branchId: 'main', status: 'tested', artifact: 'present' }] },
});

/** Review.dc.html: the first of two questions, a picture for each answer, B picked. */
const question = (number: number, title: string, text: string, options: { id: string; label: string }[]) => ({
  job_id: 'j1',
  ticket: '969',
  title,
  command_id: `c${number}`,
  decision_id: `d${number}`,
  version: 1,
  question: text,
  pick: 'one',
  options: options.map((option) => ({
    ...option,
    media: { url: art('ea050f349c381e13fd18f91eef34fe1c'), width: 640, height: 420 },
  })),
  blocking: false,
  opened_at: '2026-12-01T10:00:00.000Z',
  review_number: number,
});
const review = about(game('review', 'Dusk Helm', '726322b49cbb6779addc964e3cf5fdd9'), {
  '/commands': {
    commands: [
      question(1, 'Dusk and torch', 'Warmer torch or cooler dusk?', [
        { id: 'warm', label: 'Warmer torch' },
        { id: 'cool', label: 'Cooler dusk' },
      ]),
      question(2, 'Forest road', 'Which bend?', [{ id: 'wide', label: 'Wide' }]),
    ],
  },
});

/** Activity.dc.html: one task waits for the creator, three are being worked on, three wait. */
const work = (ticket: string, title: string, state: string, percent?: number, last?: string) => ({
  ticket,
  title,
  state,
  percent,
  last,
});
const tasks = [
  work('969', 'Dusk and torch', 'human-review', 80, 'Warmer torch or cooler dusk?'),
  work('41', 'Forest road', 'in-progress', 55, 'Placing tree clusters'),
  work('1012', 'Warmer torches', 'in-progress', 30, 'Rendering two looks'),
  work('22', 'First half playable', 'in-progress', 40, 'Wiring the first quest'),
  work('44', 'Merchant stall', 'queued'),
  work('51', 'Cave entrance', 'queued'),
  work('52', 'Boss door', 'queued'),
];
const pictures: Record<string, string> = {
  '9': '61ce756c37a2d33cfa09b46f8efab54c',
  '41': '872297a93885b712cae462724579bd64',
  '51': 'e53607da92b7d30a4a5d9f5b91e12059',
  '969': '6542c56dab71e4c9e3fd37eae85f52d4',
  '1012': '846b7bcff6d10e45d6296458c240c867',
};
const activity = about(game('activity', 'Dusk Helm', '726322b49cbb6779addc964e3cf5fdd9'), {
  '/workers': { workers: tasks },
  '/tickets/completed': {
    tickets: [
      { ticket: '9', title: 'Roadside camp', outcome: 'Completed', closedAt: '2026-12-01T09:00:00Z' },
      { ticket: '8', title: 'Hero base bodies', outcome: 'Completed', closedAt: '2026-12-01T08:00:00Z' },
    ],
  },
  ...Object.fromEntries(
    [...tasks, { ticket: '8' }, { ticket: '9' }].map(({ ticket }) => [
      `/tickets/${ticket}/detail`,
      { media: pictures[ticket] ? [{ kind: 'image', blobId: `sha256:${pictures[ticket]}${pictures[ticket]}` }] : [] },
    ]),
  ),
  '/build-order': { features: ['plan'] },
  '/build-order/plan': {
    contract: 'aiur.build_order',
    contract_version: 1,
    build_order_id: 'plan',
    title: 'First half playable',
    generated_at: '2026-12-01T12:00:00Z',
    sources: { pack: { status: 'known' }, tracker: { status: 'known' }, progress: { status: 'known' } },
    progress: { status: 'known', total: 9, done: 2, open: 7, failed: 0, percent: 45, by_status: { running: 3 } },
    epics: [],
    features: [],
    lanes: [],
    edges: [],
    gates: [],
    waves: [],
    critical_path: { status: 'unknown' },
    tickets: [],
  },
});

/** ReportReviewList.dc.html and ReportReviewCard.dc.html: a report with pictures and one with words alone. */
const project = '/docs/design/ux-canvas/project';
const shot = (hash: string, label: string) => ({ url: art(hash), width: 800, height: 1000, label });
const report = (number: number, text: string, more: object, options: object[]) => ({
  job_id: null,
  ticket: null,
  title: 'Bug report',
  command_id: `c${number}`,
  decision_id: `d${number}`,
  version: 1,
  question: 'Fix this?',
  pick: 'one',
  options,
  blocking: false,
  opened_at: '2026-12-14T12:00:00.000Z',
  review_number: number,
  report: {
    reporter: { role: 'player' },
    created_at: '2026-12-14T12:00:00.000Z',
    text,
    build_label: 'Latest build',
    device: 'iPhone, Safari',
    diagnostics: [{ key: 'Scene', value: 'Camp' }],
    ...more,
  },
});
const reports = about(
  game('reports', 'Goblin Cellar', '726322b49cbb6779addc964e3cf5fdd9', {
    logoUrl: `${project}/previews/goblin-cellar-logo.webp`,
    logoInArt: false,
  }),
  {
    '/commands': {
      commands: [
        report(
          1,
          'The goblin walked through the wall by the camp.',
          {
            screenshots: [
              shot('1882ee46e47826af3aed428b649f0218', 'now'),
              shot('9045721ea0dd1c0daa2517b7b7116312', '−5 s'),
              shot('1244ab12e719803e5b5ed962fa4c71ef', '−10 s'),
              shot('6f8b527155af5e953c3cc907e42728d7', '−15 s'),
            ],
          },
          [{ id: 'approve', label: 'Fix', media: { url: `${project}/prod/ProdPlayGc.jpg`, width: 390, height: 844 } }],
        ),
        report(2, 'The door is stuck.', {}, []),
      ],
    },
  },
);

const signedOut = {
  '/auth/get-session': null,
  '/auth/passkey/generate-authenticate-options': { challenge: 'AAECAwQFBgcICQoLDA0ODw', rpId: '127.0.0.1' },
};

/** The title, an invite, and what happens to a game: its versions, its questions and the work on it. */
export const WORK_FIXTURES: Record<string, AppFixture> = {
  ...planFixtures(activity),
  versions: {
    head: 'button[aria-label="Dusk Helm settings"]',
    post: {},
    get: versions,
    async arrive(page) {
      await page.getByRole('button', { name: 'Dusk Helm settings' }).click(timeout);
      await page
        .locator('.mf-tool')
        .getByRole('button', { name: /^Versions/u })
        .click(timeout);
      const live = page.locator('.mf-versions-list .mf-version', { hasText: 'v3.0.0' });
      await live.locator('button').first().click(timeout);
      await page.getByText('Added the boss arena').waitFor(timeout);
      // On a low screen the click scrolls the window; the boards show its top.
      await page.locator('.mf-versions-window').evaluate((panel) => {
        for (const box of [panel, ...panel.querySelectorAll('*')]) box.scrollTop = 0;
      });
      await rest(page);
    },
  },
  'versions-page': { head: 'h1', post: {}, get: versions, arrive: showing('New version from here') },
  title: {
    head: '.title-logo',
    post: {},
    get: signedOut,
    frame: '<!doctype html><title>The town</title>',
    async arrive(page) {
      await page.getByRole('button', { name: 'Play' }).waitFor(timeout);
      await rest(page);
    },
  },
  join: {
    head: '.ji-card',
    post: {},
    get: signedOut,
    async arrive(page) {
      await page.getByLabel('Email').fill('friend@example.com');
      await rest(page);
    },
  },
  'report-list': { head: 'h1', post: {}, get: reports, arrive: showing('The door is stuck.') },
  'report-card': {
    head: '.report-review-logo',
    post: {},
    get: reports,
    arrive: showing('The goblin walked through the wall by the camp.'),
  },
  review: {
    head: 'h1',
    post: { '/api/v1/games/review/review-drafts/c1%3A1': {} },
    get: review,
    async arrive(page) {
      await page.getByRole('button', { name: 'B, thumbs up' }).click(timeout);
      await rest(page);
    },
  },
  activity: {
    head: 'h1',
    post: {},
    get: activity,
    async arrive(page) {
      await page.getByText('Loading activity…').waitFor({ state: 'hidden', ...timeout });
      await page.getByText('First half playable').nth(1).waitFor(timeout);
      await page.waitForLoadState('networkidle', timeout);
      await rest(page);
    },
  },
};
