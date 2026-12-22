import { expect, test } from '@playwright/test';
import { installAuthRoutes } from './fixtures/auth-routes';
import { mockGamesRoutes } from './fixtures/games-routes';

test.use({ serviceWorkers: 'block' });

test('keeps both Activity board columns in view and pages through the other pair', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'this case sets its own viewport widths');
  await page.setViewportSize({ width: 320, height: 720 });
  await installAuthRoutes(page, { signedIn: true });
  await mockGamesRoutes(page);
  await page.route('**/api/v1/games', (route) =>
    route.fulfill({ json: { games: [{ id: 'dusk-helm', title: 'Dusk Helm', ownerId: 'u1' }] } }),
  );
  await page.route('**/api/v1/jobs?*', (route) => route.fulfill({ json: { jobs: [] } }));
  await page.route('**/api/v1/games/dusk-helm/workers?activity=1', (route) =>
    route.fulfill({
      json: {
        workers: [
          { ticket: '969', title: 'Dusk and torch', state: 'human-review', percent: 80 },
          { ticket: '41', title: 'Forest road', state: 'in-progress', percent: 55 },
          { ticket: '51', title: 'Cave entrance', state: 'todo' },
        ],
      },
    }),
  );
  await page.route('**/api/v1/games/dusk-helm/tickets/completed', (route) => route.fulfill({ json: { tickets: [] } }));
  await page.route('**/api/v1/games/dusk-helm/tickets/*/detail?activity=1', (route) =>
    route.fulfill({ json: { media: [] } }),
  );
  await page.route('**/api/v1/games/dusk-helm/review-rounds?*', (route) => route.fulfill({ json: { rounds: [] } }));
  // The last feed to land, held so that it cannot land halfway through a measurement (#3617).
  let releaseBuildOrder!: () => void;
  const buildOrderHeld = new Promise<void>((resolve) => (releaseBuildOrder = resolve));
  await page.route('**/api/v1/games/dusk-helm/build-order', async (route) => {
    await buildOrderHeld;
    await route.fulfill({ json: { features: [] } });
  });

  await page.goto('/all/activity?game=dusk-helm');
  await expect(page.getByRole('button', { name: /Forest road/ })).toBeVisible();
  await page.getByRole('button', { name: 'Board', exact: true }).click();
  const board = page.getByRole('region', { name: 'Activity board' });
  const columns = board.getByRole('region');
  await expect(columns).toHaveCount(2);

  async function expectPairInView(names: [string, string]) {
    const boxes = await Promise.all(
      names.map((name) => columns.and(page.getByLabel(name, { exact: true })).boundingBox()),
    );
    const [first, second] = boxes;
    expect(first).not.toBeNull();
    expect(second).not.toBeNull();
    expect(first!.y).toBe(second!.y);
    expect(first!.x + first!.width).toBeLessThan(second!.x);
    expect(second!.x + second!.width).toBeLessThanOrEqual(page.viewportSize()!.width);
    return first!.y;
  }

  // Tickets show before every feed has landed. They stay put when the last one does.
  const loading = page.getByText('Loading activity…');
  await expect(loading).toBeVisible();
  const topWhileLoading = await expectPairInView(['In progress', 'In review']);
  releaseBuildOrder();
  await expect(loading).toBeHidden();
  expect(await expectPairInView(['In progress', 'In review'])).toBe(topWhileLoading);
  const pager = board.getByRole('group', { name: 'Board columns' });
  await pager.getByRole('button', { name: 'Backlog and Todo' }).press('Enter');
  await expect(pager.getByRole('button', { name: 'Backlog and Todo' })).toHaveAttribute('aria-pressed', 'true');
  await expect(columns).toHaveCount(2);
  await expectPairInView(['Backlog', 'Todo']);
  await expect(board.getByRole('button', { name: /Cave entrance/ })).toBeVisible();

  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(pager).toBeHidden();
  await expect(columns).toHaveCount(5);
});

test('a game without a build order shows its waiting tasks, and none of them as working', async ({
  page,
}, testInfo) => {
  await installAuthRoutes(page, { signedIn: true });
  await mockGamesRoutes(page);
  const game = '**/api/v1/games/firefly-night';
  let workers = [
    { ticket: '14', title: 'Light the lanterns', state: 'queued' },
    { ticket: '12', title: 'Build the forest clearing', state: 'parked' },
  ];
  await page.route('**/api/v1/games', (route) =>
    route.fulfill({ json: { games: [{ id: 'firefly-night', title: 'Firefly Night', ownerId: 'u1' }] } }),
  );
  await page.route('**/api/v1/jobs?*', (route) => route.fulfill({ json: { jobs: [] } }));
  // While aiur is off (OGM_AIUR_ENABLED), a waiting task is `queued` and every build order is empty.
  await page.route(`${game}/workers?activity=1`, (route) => route.fulfill({ json: { workers, aiur: 'off' } }));
  await page.route(`${game}/build-order`, (route) => route.fulfill({ json: { features: [], source: 'off' } }));
  await page.route(`${game}/tickets/completed`, (route) => route.fulfill({ json: { tickets: [] } }));
  await page.route(`${game}/tickets/*/detail?activity=1`, (route) => route.fulfill({ json: { media: [] } }));
  await page.route(`${game}/review-rounds?*`, (route) => route.fulfill({ json: { rounds: [] } }));
  const open = (view: string) => page.goto(`/all/activity?game=firefly-night&view=${view}`);

  await open('build');
  const planned = page.getByRole('region', { name: 'Planned', exact: true }).getByRole('button');
  await expect(planned).toHaveText([/Build the forest clearing.*Parked/u, /Light the lanterns.*Queued/u]);
  await expect(page.getByText(/unavailable/u)).toHaveCount(0);

  await open('list');
  await expect(page.getByText('Queued', { exact: true })).toBeVisible();
  await expect(page.getByText('Working', { exact: true })).toHaveCount(0);

  await open('kanban');
  if (testInfo.project.name === 'phone') await page.getByRole('button', { name: 'Backlog and Todo' }).click();
  const todo = page.getByRole('region', { name: 'Todo', exact: true });
  await expect(todo.getByRole('button', { name: 'Light the lanterns, Queued' })).toBeVisible();

  await open('gantt');
  await expect(page.getByRole('button', { name: 'Light the lanterns, Queued' })).toBeVisible();

  workers = [];
  await open('build');
  await expect(page.getByText('Nothing scheduled.')).toBeVisible();
  await expect(page.getByText(/unavailable/u)).toHaveCount(0);
});
