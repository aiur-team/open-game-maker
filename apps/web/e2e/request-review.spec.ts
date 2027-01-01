import { expect, test } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';

// #5172: a saved answer read in the shape of Aiur's Request. The answer is invented. CI builds without the switch, so
// this runs where it is set.
test.use({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', reducedMotion: 'reduce' });

const names = ['Small', 'Big', 'Green', 'Blue', 'Red', 'Tree', 'Sand', 'Moon', 'Star', 'Mud', 'Leaf', 'Snow'];
const card = (index: number) => ({ option_id: `o${index}`, label: `${names[index]} frog` });
const answer = {
  id: 'r_1',
  game_id: 'g_1',
  job_id: null,
  ticket: '1',
  title: 'Frog',
  command_id: 'c_1',
  decision_id: 'd_1',
  question: 'Which frog should jump?',
  option_id: 'o1',
  likes: [0, 1, 2].map((index) => ({ ...card(index), note: `Liked because ${index}` })),
  dislikes: [3, 4, 5, 6, 7, 8, 9, 10, 11].map((index) => ({ ...card(index), reason: `Not this because ${index}` })),
  notes: 'Keep the pond',
  at: '2026-12-30T10:00:00.000Z',
};

test('with Aiur’s Request a saved answer shows each of 12 options with its note, and only reads', async ({
  page,
  isMobile,
}, info) => {
  // eslint-disable-next-line no-restricted-properties
  test.skip(process.env.VITE_AIUR_REQUESTS !== '1', 'requires a build with the Request switch on');
  test.skip(!isMobile, 'reads the phone screen');
  const answers: Record<string, unknown> = {
    '/jobs': { jobs: [] },
    '/games': { games: [{ id: 'g_1', title: 'Pond', ownerId: 'u1' }] },
    '/me/commands': { commands: [], sessions: [] },
    '/me/core-commands': { commands: [], targets: [] },
    '/games/g_1/workers': { workers: [{ ticket: '1', title: 'Jump task', state: 'in-progress', percent: 50 }] },
    '/games/g_1/commands': { commands: [] },
    '/games/g_1/reviews': { reviews: [answer] },
    '/games/g_1/tickets/completed': { tickets: [] },
    '/games/g_1/tickets/1/conversation': { messages: [] },
    '/games/g_1/tickets/1/detail': { title: 'Jump task', status: 'working', media: [], timeline: [] },
    '/games/g_1/tickets/1/workflow': { workflow: null },
    '/games/g_1/tickets/1/timeline': { timeline: [] },
    '/games/g_1/tickets/1/stills': { stills: [], pending: 0 },
  };
  const sent: string[] = [];
  await page.route('**/api/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname.replace('/api/v1', '');
    if (route.request().method() !== 'GET') sent.push(path);
    if (path.endsWith('/review-rounds')) return route.fulfill({ json: { rounds: [] } });
    return route.fulfill({ json: answers[path] ?? {} });
  });
  await installAuthRoutes(page, { signedIn: true });
  const check = async () => {
    await page.getByText('Jump task', { exact: true }).first().click();
    const row = page.getByRole('dialog').first().locator('.conversation-inline-reviews');
    await row.getByRole('button', { name: answer.question }).click();
    // A letter names the option of each note, and the words about the whole set come last.
    const notes = [...answer.likes.map(({ note }) => note), ...answer.dislikes.map(({ reason }) => reason)];
    await expect(row.locator('.rv-said')).toHaveText([
      ...notes.map((note, index) => `${'ABCDEFGHIJKL'[index]}${note}`),
      answer.notes,
    ]);
    for (const { label } of [...answer.likes, ...answer.dislikes]) await expect(row).toContainText(label);
    expect(await row.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  };
  await page.goto('/all/activity?game=g_1');
  await check();
  await page.screenshot({ path: info.outputPath('saved-answer.png') });
  // Opened again it is the same answer.
  await page.goto('/all/activity?game=g_1');
  await check();
  expect(sent.filter((path) => /command|review|answer/.test(path))).toEqual([]);
});
