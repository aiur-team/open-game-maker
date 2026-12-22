import { expect, test, type Page, type TestInfo } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { agentDefaults, agentPriority, balances, BOARD_NOW, games, models, players } from './fixtures/resources-board';
import { artifactShot } from './support/artifact-shot';
import { boardAsset, openShell } from './support/editor-shell';

// Resources (#2158), fed the samples of its boards in docs/design/ux-canvas/project/: SettingsModels2158Resources,
// Resources and SettingsModels2158Admin. The stills go through `gm design compare`, so both sizes are plain windows as
// the boards are: Chromium spaces text differently on an emulated phone.
test.use({ deviceScaleFactor: 1, isMobile: false, timezoneId: 'America/Los_Angeles', serviceWorkers: 'block' });

/** Answers the page's own reads and notes every path asked for, so a test can say what was never fetched. */
async function serve(page: Page, energy: object, platformRole: 'admin' | 'none' = 'none') {
  const asked: string[] = [];
  const answers: Record<string, unknown> = {
    '/me': { user: { id: 'u1', email: 'kim@example.com' }, platformRole, capability: 'creator' },
    '/energy': energy,
    '/energy/resources': games,
    '/energy/resources/admin': players,
    '/energy/agent-defaults': agentDefaults,
    '/energy/agent-priority': agentPriority,
  };
  await page.clock.setFixedTime(new Date(BOARD_NOW));
  await page.route(/\/api\/v1\/(?:me|energy.*)$/u, (route) => {
    const path = new URL(route.request().url()).pathname.replace('/api/v1', '');
    asked.push(path);
    return path in answers ? route.fulfill({ json: answers[path] }) : route.fulfill({ status: 404, json: {} });
  });
  await page.route('**/_blob/*', (route) =>
    route.fulfill({ body: boardAsset(`..${new URL(route.request().url()).pathname}`) }),
  );
  return asked;
}

/** The boards' own frames: 390x844, or 1440x900 on a desktop. */
async function frame(page: Page, info: TestInfo) {
  await page.setViewportSize(
    info.project.name === 'phone' ? { width: 390, height: 844 } : { width: 1440, height: 900 },
  );
  return async (name: string) => {
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    await artifactShot(page, { path: info.outputPath(`${name}.png`) });
  };
}

test('Settings gives a maker what is left by model and by game, in percentages only', async ({ page }, info) => {
  await installAuthRoutes(page, { signedIn: true });
  const asked = await serve(page, models);
  const shot = await frame(page, info);
  await page.goto('/settings/energy');

  // The tightest model sets the Minerals figure: a build stops there, whatever the other has left.
  await expect(page.getByRole('region', { name: 'Minerals', exact: true })).toContainText('50% left');
  await expect(page.getByRole('region', { name: 'Gas' })).toContainText(/40% left.*Resets .*12:00 AM PST · Monthly/u);
  const byModel = page.getByRole('region', { name: 'Minerals by model' });
  await expect(byModel.getByRole('group', { name: 'Claude' })).toContainText(/74%.*Resets .*9:00 AM PST.*Weekly/u);
  await expect(byModel.getByRole('group', { name: 'Codex' })).toContainText(
    /50%.*Reset time unknown.*Reading 10 min old/u,
  );
  await expect(page.getByRole('button', { name: /Goblin Cellar/ })).toBeVisible();
  await shot('settings');
  await byModel.screenshot({ path: info.outputPath('settings-models.png') });

  expect(await page.locator('body').innerText()).not.toContain('$');
  expect(asked.filter((path) => /admin|priority/u.test(path))).toEqual([]);
});

test("one game's Resources lists what its own work used", async ({ page }, info) => {
  const shot = await frame(page, info);
  await openShell(page, 'Goblin Cellar', { routes: async (shell) => void (await serve(shell, balances)) });
  await page
    .locator('.ev')
    .getByRole('link', { name: /^Minerals/u })
    .click();

  await expect(page.locator('.rs-screen .top')).toContainText('Goblin Cellar');
  await expect(page.locator('.rs-tot')).toContainText(/This game, this period.*17\.7%.*22%/u);
  await expect(page.getByRole('region', { name: 'Working now' })).toContainText(/Torch light flicker.*3\.1%/u);
  await expect(page.getByText('Blobs VS Blocks')).toHaveCount(0);
  await shot('game');
  await page.getByRole('button', { name: /^Previous work/u }).click();
  await expect(page.getByText('Victory screen')).toBeVisible();
});

test('Admin > Resources lists the order work picks its model in, with what each login has left', async ({
  page,
}, info) => {
  await installAuthRoutes(page, { signedIn: true });
  await serve(page, models, 'admin');
  const shot = await frame(page, info);
  await page.goto('/admin/resources');

  const order = page.getByRole('region', { name: 'Priority order' });
  const rows = order.getByRole('group');
  await expect(rows).toHaveCount(4);
  const wanted: [string, RegExp][] = [
    ['claude@second', /1.*Second.*\$200 \/ mo.*90%/u],
    ['codex@gamebuilder', /2.*Gamebuilder.*\$200 \/ mo.*50%/u],
    ['claude@default', /3.*Default.*\$200 \/ mo.*74%/u],
    ['openrouter:anthropic/claude-sonnet-5', /4.*OpenRouter.*sonnet-5.*Pay per use.*\?/u],
  ];
  for (const [index, [route, text]] of wanted.entries()) {
    await expect(rows.nth(index)).toHaveAccessibleName(route);
    await expect(rows.nth(index)).toContainText(text);
  }
  // A long class name must not squeeze the login out of its row.
  const cut = await rows
    .locator('.t > span:first-child')
    .evaluateAll((names) =>
      names.filter((name) => name.scrollWidth > name.clientWidth).map((name) => name.textContent),
    );
  expect(cut).toEqual([]);
  await shot('admin');
  await order.screenshot({ path: info.outputPath('admin-priority.png') });
  await page
    .getByRole('region', { name: 'Minerals by model' })
    .screenshot({ path: info.outputPath('admin-models.png') });
});
