import { expect, test } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';

// #3661: aiur is switched off on purpose. After "Make the plan" a new game has one parked task, and its Task tab and
// Build order are where the creator reads that plan, so neither may answer with an error there.
test.use({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', reducedMotion: 'reduce' });

const step = 'First playable: light five fireflies';
const scope = { included: ['One forest clearing', 'Five fireflies to light'], excluded: ['A second level'] };
const acceptance = ['All five fireflies light up', 'The game says when all are lit'];
const buildOrder = {
  contract: 'aiur.build_order',
  contract_version: 1,
  build_order_id: 'plan',
  title: 'Firefly Night',
  generated_at: '2026-12-21T22:00:00Z',
  sources: { pack: { status: 'known' }, tracker: { status: 'known' }, progress: { status: 'known' } },
  progress: { status: 'known', total: 1, done: 0, open: 1, failed: 0, percent: 0, by_status: { running: 0 } },
  epics: [],
  features: [],
  lanes: [],
  edges: [],
  gates: [],
  waves: [{ index: 1, tickets: ['62'] }],
  critical_path: { status: 'unknown' },
  tickets: [{ id: '62', number: 62, title: step, status: 'planned', wave: 1 }],
};
const answers: Record<string, unknown> = {
  '/jobs': {
    jobs: [
      {
        id: 'j_62',
        gameId: 'firefly',
        creatorId: 'u1',
        kind: 'feature',
        state: 'filed',
        aiurIssueNumber: 62,
        plan: { title: step, summary: '', scope, tickets: [] },
        updatedAt: '2026-12-21T21:16:00Z',
      },
    ],
  },
  '/games': {
    games: [
      { id: 'firefly', title: 'Firefly Night', ownerId: 'u1' },
      { id: 'blobs', title: 'Blobs', ownerId: 'u1' },
    ],
  },
  '/games/firefly/workers': { workers: [{ ticket: '62', title: step, state: 'parked', percent: null }] },
  '/games/firefly/tickets/62/conversation': { messages: [] },
  '/games/firefly/tickets/62/workflow': { workflow: null, source: 'off' },
  '/games/firefly/tickets/62/timeline': { timeline: [] },
  '/games/firefly/tickets/62/stills': { stills: [], pending: 0 },
  '/games/firefly/tickets/62/detail': {
    ticket: '62',
    title: step,
    status: 'parked',
    running: false,
    media: [],
    mediaPending: 0,
    timeline: [],
    plan: { ...scope, acceptance },
  },
  '/games/firefly/build-order': { features: [], plan: 'plan', source: 'off' },
  '/games/firefly/build-order/plan': buildOrder,
  '/games/blobs/workers': { workers: [] },
  '/games/blobs/build-order': { features: [], source: 'off' },
};

test('a new game’s parked task shows its plan, and Build order lists it', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'this case reads the phone screens');
  await page.route('**/api/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname.replace('/api/v1', '');
    if (/\/tickets\/completed$/.test(path)) return route.fulfill({ json: { tickets: [] } });
    if (path === '/jobs/j_62/chat') return route.fulfill({ status: 404, json: { error: 'not_found' } });
    if (/\/review-rounds$/.test(path)) return route.fulfill({ json: { rounds: [] } });
    return route.fulfill({ json: answers[path] ?? {} });
  });
  await installAuthRoutes(page, { signedIn: true });

  await page.goto('/all/activity');
  await page.getByText(step, { exact: true }).first().click();
  const dialog = page.getByRole('dialog').first();
  await expect(dialog.getByRole('heading', { name: step })).toBeInViewport();
  await dialog.getByRole('button', { name: 'Task', exact: true }).click();
  const details = dialog.locator('.task-details');
  // The approved window starts its first card 15px under its tabs (#2956 round 2).
  const tabs = (await dialog.getByRole('group', { name: 'Conversation' }).boundingBox())!;
  expect(Math.round((await details.boundingBox())!.y - (tabs.y + tabs.height))).toBe(15);
  await expect(details.getByText('Parked', { exact: true })).toBeInViewport();
  for (const [name, lines] of [
    ['Scope', scope.included],
    ['Not included', scope.excluded],
    ['Done when', acceptance],
  ] as const)
    await expect(details.getByRole('region', { name }).getByRole('listitem')).toHaveText([...lines]);
  await expect(details.getByRole('alert')).toHaveCount(0);
  await expect(details.getByRole('button', { name: /Retry/ })).toHaveCount(0);
  await expect(details.getByRole('region', { name: 'Task timeline' })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('task.png') });

  await dialog.getByRole('button', { name: 'Back', exact: true }).click();
  await page.getByLabel('Game', { exact: true }).selectOption({ label: 'Firefly Night' });
  await page.getByRole('button', { name: 'Build order', exact: true }).click();
  await expect(page.getByRole('button', { name: new RegExp(step) })).toContainText('Parked');
  await expect(page.getByText(/unavailable/)).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('build-order.png') });

  await page.getByLabel('Game', { exact: true }).selectOption({ label: 'Blobs' });
  await expect(page.getByText('No build order yet')).toBeVisible();
  await expect(page.getByText(/unavailable/)).toHaveCount(0);
});
