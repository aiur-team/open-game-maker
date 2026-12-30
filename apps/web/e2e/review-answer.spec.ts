import { expect, test, type Page } from '@playwright/test';

import { json } from './support/build-chat-fixtures';
import { openShell } from './support/editor-shell';
import { linkedRoundTask, taskCommandId, taskItem } from './support/task-fixtures';

const gameId = 'g_8f1c2a4e-5b6d-4c7e-9f00-1a2b3c4d5e6f';
const picture =
  '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="#36c"/></svg>';
const rounds = [
  { id: 'r1', ticket: '41', question: 'Is the red door right?', postedAt: '2026-12-22T09:00:00.000Z' },
  { id: 'r2', ticket: '42', question: 'Is the torch light right?', postedAt: '2026-12-22T08:00:00.000Z' },
];

test.use({ serviceWorkers: 'block' });

/** Three open requests; the server refuses the first answer it gets. An answered request is no longer listed. */
async function installRequests(page: Page) {
  const answered = new Set<string>();
  let failures = 1;
  await page.route('**/qa-media/door.svg', (route) => route.fulfill({ body: picture, contentType: 'image/svg+xml' }));
  const game = {
    id: gameId,
    ownerId: 'u1',
    title: 'Goblin Cellar',
    repo: null,
    canEdit: true,
    createdAt: '2026-11-03',
  };
  await page.route(/\/api\/v1\/games(\?.*)?$/, (route) => json(route, { games: [game] }));
  await page.route(/\/api\/v1\/me\/commands(\?.*)?$/, (route) => json(route, { commands: [], sessions: [] }));
  await page.route(/\/api\/v1\/me\/tasks$/, (route) => {
    const { origin } = new URL(route.request().url());
    const media = { url: `${origin}/qa-media/door.svg`, kind: 'image' as const, width: 320, height: 180 };
    const tasks = [
      ...rounds.map((round, index) =>
        linkedRoundTask({ gameId, title: 'Goblin Cellar', round, origin, commandNumber: 201 + index }),
      ),
      taskItem({
        game_id: gameId,
        game_title: 'Goblin Cellar',
        job_id: null,
        ticket: '43',
        title: 'Torch style',
        command_id: taskCommandId(203),
        decision_id: taskCommandId(203),
        version: 1,
        question: 'Which torch fits the cellar?',
        phase: 'mock',
        blocking: false,
        options: [
          { id: 'iron', label: 'Iron', media },
          { id: 'brass', label: 'Brass', media },
        ],
        opened_at: '2026-12-22T07:00:00.000Z',
      }),
    ];
    return json(route, {
      tasks: tasks.filter(({ command }) => !answered.has(command.decision_id)),
      incomplete: false,
    });
  });
  await page.route(/\/games\/[^/]+\/review-rounds(\?.*)?$/, (route) =>
    json(route, {
      rounds: rounds.map((round) => ({
        ...round,
        round: 1,
        media: [{ kind: 'still', url: '/qa-media/door.svg' }],
      })),
    }),
  );
  await page.route(/\/games\/[^/]+\/previews$/, (route) => json(route, { previews: [] }));
  await page.route(/\/commands\/dec_[0-9a-f]+\/answer$/, (route) => {
    if (failures-- > 0) return json(route, { error: 'internal' }, 500);
    answered.add(/(dec_[0-9a-f]+)\/answer/.exec(route.request().url())![1]!);
    /* The app takes an answer only from the account it was sent as. */
    return route.fulfill({ headers: { 'x-ogm-user-id': 'u1' }, json: { status: 'answered', advanced: true } });
  });
}

/* #3892: what a creator meets while answering one review after the other. */
for (const size of [
  { width: 390, height: 844 },
  { width: 844, height: 390 },
])
  test(`answers reviews one after the other at ${size.width}x${size.height}`, async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize(size);
    await openShell(page, 'Goblin Cellar', {
      routes: () => installRequests(page),
    });
    /* The list follows the screen it opens from; the games page has every game's requests. */
    await page.goto('/all?test');
    /* A single game opens by itself. Sideways it fills the screen, as on its board; its X leads to the menu. */
    if (size.height < 600) await page.getByRole('button', { name: 'Close game' }).click();
    await page.getByRole('button', { name: 'Menu', exact: true }).first().click();
    await page.getByRole('button', { name: /^Requests, .* open$/ }).click();
    const tasks = page.getByRole('dialog', { name: 'Tasks' });
    const list = tasks.getByRole('button', { name: 'Requests 3' });
    await expect(list).toHaveAttribute('aria-pressed', 'true');
    const [ink, fill] = await list.evaluate((button) => {
      const style = getComputedStyle(button);
      return [style.color, style.backgroundColor];
    });
    expect.soft(ink, 'the chosen list stands out from its fill').not.toBe(fill);

    await tasks.getByRole('button', { name: /^Which torch fits/ }).click();
    const torch = tasks.getByRole('article', { name: 'Which torch fits the cellar?' });
    /* The steps stand beside each other, as one line of words. */
    await expect(torch.getByRole('list', { name: 'Phase' })).toHaveCSS('display', 'flex');
    await torch.getByRole('button', { name: 'A, thumbs up' }).click();
    const send = torch.getByRole('button', { name: 'Send review' });
    await send.click();
    await expect.soft(torch.getByText('That answer did not send. Try again.')).toBeInViewport({ ratio: 0.9 });
    /* The choice is kept, so trying again is one tap. */
    await expect(torch.getByRole('button', { name: 'A, thumbs up' })).toHaveAttribute('aria-pressed', 'true');
    await send.click();
    await expect(torch).toHaveCount(0);

    await tasks.getByRole('button', { name: /^Is the red door/ }).click();
    const door = tasks.getByRole('article', { name: 'Is the red door right?' });
    await door.getByRole('button', { name: 'A, thumbs up' }).click();
    await door.getByRole('button', { name: 'Send review' }).click();
    await expect(door).toHaveCount(0);
    /* Answered requests stay away; the one that still waits is up for the next tap. */
    await expect(tasks.getByRole('button', { name: /^Is the red door|^Which torch fits/ })).toHaveCount(0);
    await tasks.getByRole('button', { name: /^Is the torch light/ }).click();
    await expect(tasks.getByRole('article', { name: 'Is the torch light right?' })).toBeInViewport();
  });
