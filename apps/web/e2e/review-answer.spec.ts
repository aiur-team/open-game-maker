import { expect, test } from '@playwright/test';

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

/* #3892: what a creator meets while answering one review after the other. */
for (const size of [
  { width: 390, height: 844 },
  { width: 844, height: 390 },
])
  test(`answers reviews one after the other at ${size.width}x${size.height}`, async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize(size);
    const answered = new Set<string>();
    let failures = 1;
    await openShell(page, 'Goblin Cellar', {
      routes: async () => {
        await page.route('**/qa-media/door.svg', (route) =>
          route.fulfill({ body: picture, contentType: 'image/svg+xml' }),
        );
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
      },
    });
    await page.getByRole('button', { name: 'Menu', exact: true }).first().click();
    await page.getByRole('button', { name: /^Tasks, .* open$/ }).click();
    const tasks = page.getByRole('dialog', { name: 'Tasks' });
    await tasks.getByRole('button', { name: 'All games' }).click();

    await tasks.getByRole('button', { name: /^Which torch fits/ }).click();
    const review = page.getByRole('dialog', { name: 'Needs Review' });
    const chosen = review.getByRole('button', { name: 'View option A' });
    const [ink, fill] = await chosen.evaluate((button) => {
      const style = getComputedStyle(button);
      return [style.color, style.backgroundColor];
    });
    expect.soft(ink, 'the chosen letter stands out from its fill').not.toBe(fill);
    await review.getByRole('button', { name: /^Approve/ }).click();
    await expect.soft(review.getByText('That answer did not send. Try again.')).toBeInViewport({ ratio: 0.9 });
    await review.getByRole('button', { name: 'Close', exact: true }).click();

    await tasks.getByRole('button', { name: /^Is the red door/ }).click();
    const title = (await review.getByText('Ticket 41').last().boundingBox())!;
    const undo = (await review.getByRole('button', { name: 'Undo' }).boundingBox())!;
    expect
      .soft(undo.y >= title.y + title.height || undo.x >= title.x + title.width, 'the buttons leave the title free')
      .toBe(true);
    await review.getByRole('button', { name: 'Looks good' }).click();
    await expect.soft(review.getByText('Sending in 5 seconds')).toBeInViewport({ ratio: 0.9 });
    await expect(page.locator('.ticket-chat')).toBeVisible({ timeout: 15_000 });
    await page.getByRole('button', { name: 'Back', exact: true }).last().click();
    await expect(review.getByText('Is the torch light right?').first()).toBeVisible();
    await expect(review.getByText('2 left')).toBeVisible();
    await expect(review.getByText('Is the red door right?')).toHaveCount(0);
  });
