import { editor, placeBrute } from './parity-app-editor-arena.js';
import { BoardPicture, type AppFixture } from './parity-app-logo.js';

type Page = Parameters<AppFixture['arrive']>[0];
const timeout = { timeout: 10_000 };
const own = '/api/v1/games/cellar';
const TICKET = '12';
const TITLE = 'Wider bend near the camp';
const PICTURE = '/api/v1/stand-in/wider-bend.jpg';

/** The change EditorReviewLoop.dc.html draws, as the task the editor started. */
const job = {
  id: 'j_bend',
  gameId: 'cellar',
  branchId: 'main',
  creatorId: 'u1',
  kind: 'feature',
  complexity: 2,
  state: 'running',
  pausedReason: null,
  start: 'now',
  startAt: null,
  slot: 'edit',
  plan: {
    title: TITLE,
    summary: TITLE,
    scope: { included: ['path'], excluded: [] },
    tickets: [{ key: 'bend', skills: [], dependsOn: [], acceptanceCriteria: ['The bend is wider.'] }],
  },
  reservation: { sizeClass: 'small', confidence: 'low' },
  reservationUnits: 1,
  usageUnits: 0.4,
  aiurRepo: null,
  aiurIssueNumber: Number(TICKET),
  idempotencyKey: null,
  createdAt: '2026-12-01T11:50:00.000Z',
  updatedAt: '2026-12-01T11:58:00.000Z',
  terminalAt: null,
  stage: 'building',
  stageText: 'Building',
  progressPercent: 40,
};
const round = {
  id: 'bend',
  round: 2,
  ticket: TICKET,
  question: TITLE,
  postedAt: '2026-12-01T11:58:00.000Z',
  verdict: null,
  verdictAt: null,
  media: [{ kind: 'still', url: PICTURE }],
  playUrl: '/g/cellar?build=b_bend',
};

/** The editor as the board shows it, with the change at one of its steps. */
function step(rounds: object[], arrive: (page: Page) => Promise<void>): AppFixture {
  const fixture = editor(async (page) => {
    const width = page.viewportSize()!.width;
    const click = (name: string) => page.getByRole('button', { name, exact: true }).click(timeout);
    /* An open review stands where the thing goes, and hides the drawer of an upright phone. */
    if (rounds.length) await click('Collapse review');
    /* The board folds the navs of its two small sizes, and has a placed thing on its large one. */
    if (width === 1440) await placeBrute(page, 405, 485);
    else for (const name of ['Collapse the panel', 'Collapse the categories', 'Collapse the tools']) await click(name);
    if (rounds.length) await click('Open review');
    await arrive(page);
  });
  const task = `${own}/tickets/${TICKET}`;
  return {
    ...fixture,
    streams: { ...fixture.streams, [`/api/v1/jobs/${job.id}/chat`]: [] },
    get: {
      ...fixture.get,
      [PICTURE]: new BoardPicture('/docs/design/ux-canvas/project/assets/ev2/gc-desktop.jpg'),
      '/api/v1/jobs': { jobs: [job] },
      [`${own}/commands`]: { commands: [] },
      [`${own}/reviews`]: { reviews: [] },
      [`${own}/review-rounds`]: { rounds },
      [`${own}/previews`]: { previews: [] },
      [`${task}/review-rounds`]: { rounds: [] },
      [`${task}/timeline`]: { timeline: [] },
      [`${task}/workflow`]: {
        workflow: {
          title: TITLE,
          interpretation: null,
          etaSeconds: 120,
          stages: [{ id: 'build', lane: 'request', kind: 'work', status: 'running', needs: [], round: 1 }],
        },
      },
    },
  };
}
/** An approved change after its work ended: on its way to players, with them, or stopped. */
function release(change: object, words: string): AppFixture {
  const fixture = step([], async (page) => {
    await page.locator('.editor-change').getByText(words).first().waitFor(timeout);
  });
  const sent = { roundId: round.id, jobId: job.id, title: TITLE, ...change };
  return {
    ...fixture,
    get: { ...fixture.get, '/api/v1/jobs': { jobs: [] }, [`${own}/change-release`]: { change: sent } },
  };
}
const card = (page: Page) => page.locator('.editor-change .rv');
const press = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click(timeout);
async function preview(page: Page) {
  await card(page).getByText('Round 2').waitFor(timeout);
}
/** A verdict that only the opened picture has. */
const verdict = (name: string) => async (page: Page) => {
  await preview(page);
  await press(page, 'Open A: Option A');
  await press(page, name);
  await press(page, 'Close');
};

export const EDITOR_REVIEW_FIXTURES: Record<string, AppFixture> = {
  'editor-change-working': step([], async (page) => {
    await page.locator('.editor-change').getByText('About 2 min').waitFor(timeout);
  }),
  'editor-change-preview': step([round], preview),
  'editor-change-folded': step([round], async (page) => {
    await preview(page);
    await press(page, 'Collapse review');
    await page.getByRole('button', { name: 'Open review' }).waitFor(timeout);
  }),
  'editor-change-open': step([round], async (page) => {
    await preview(page);
    await press(page, 'Open A: Option A');
    await page.locator('.review-viewer-root .vw-m img').waitFor(timeout);
    /* It fades in. The editor behind it has animations that never end. */
    await page.locator('.review-viewer-root').evaluate(async (viewer) => {
      const fades = viewer.getAnimations({ subtree: true });
      await Promise.allSettled(
        fades.filter(({ effect }) => effect?.getComputedTiming().endTime !== Infinity).map(({ finished }) => finished),
      );
    });
  }),
  'editor-change-up': step([round], async (page) => {
    await preview(page);
    await press(page, 'A, thumbs up');
  }),
  'editor-change-changes': step([round], async (page) => {
    await verdict('Needs changes')(page);
    await card(page).getByRole('textbox', { name: 'Review note' }).fill('Wider still, and add torches');
  }),
  'editor-change-down': step([round], verdict('A, thumbs down')),
  'editor-change-going-live': release({ step: 'publishing' }, 'Uploading'),
  /* The check's clock stands still, and this is its time. */
  'editor-change-live': release({ step: 'live', version: '1.4', liveAt: '2026-12-01T12:00:00.000Z' }, 'just now'),
  'editor-change-not-live': release(
    { step: 'failed', failedStep: 'publishing', mayRetry: true, playersHave: '1.3' },
    'The upload to prod stopped',
  ),
};
