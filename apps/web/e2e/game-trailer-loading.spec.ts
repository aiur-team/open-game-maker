import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { openWhileLoading } from './support/held-trailer';

test.use({ serviceWorkers: 'block' });
test.setTimeout(120_000);

const sizes = [
  { width: 390, height: 844 },
  { width: 844, height: 390 },
  { width: 820, height: 1180 },
  { width: 1440, height: 900 },
];

const fixture = JSON.parse(readFileSync(new URL('./fixtures/games.json', import.meta.url), 'utf8')) as {
  games: Array<{ id: string }>;
};

for (const size of sizes) {
  test(`a loading trailer shows a spinner clear of the picture's middle at ${size.width}x${size.height}`, async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'each case sets its own viewport');
    await page.setViewportSize(size);
    const release = await openWhileLoading(page);
    await page.goto('/all?test&spotlight=g_1', { waitUntil: 'domcontentloaded' });
    const spinner = page.getByRole('status', { name: 'Loading trailer' });
    await expect(spinner).toBeVisible({ timeout: 90_000 });
    const mark = (await spinner.boundingBox())!;
    const art = (await page.locator('.games-spotlight-media').boundingBox())!;
    const middle = {
      x: art.x + art.width / 4,
      y: art.y + art.height / 4,
      width: art.width / 2,
      height: art.height / 2,
    };
    const others = [
      middle,
      (await page.getByRole('button', { name: 'Close game' }).boundingBox())!,
      (await page.getByRole('button', { name: 'Full screen' }).boundingBox())!,
    ];
    for (const box of others)
      expect(
        mark.x < box.x + box.width &&
          box.x < mark.x + mark.width &&
          mark.y < box.y + box.height &&
          box.y < mark.y + mark.height,
      ).toBe(false);
    expect(mark.x).toBeGreaterThan(art.x);
    release();
    await expect(spinner).toHaveCount(0, { timeout: 15_000 });
    await expect(page.locator('.game-trailer-layer video')).toHaveAttribute('data-playing');
  });
}

// On a computer the title and both marks share one line.
for (const size of sizes.slice(0, 3)) {
  test(`shows a game's whole title at ${size.width}x${size.height}`, async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'each case sets its own viewport');
    await page.setViewportSize(size);
    (await openWhileLoading(page))();
    const title = 'Goblin Cellar and the Very Long Way Home to the Hills';
    const game = { ...fixture.games[0], id: 'g_long', slug: 'long', title, stats: { version: '12.34.5', plays: 1200 } };
    await page.route('**/api/v1/games', (route) => route.fulfill({ json: { games: [...fixture.games, game] } }));
    await page.goto('/all?test&spotlight=g_long', { waitUntil: 'domcontentloaded' });
    const heading = page.getByRole('heading', { name: title });
    await expect(heading).toBeVisible({ timeout: 90_000 });
    expect(
      await heading.evaluate((element) => {
        const box = element.getBoundingClientRect();
        const column = element.closest('.games-spotlight-copy')!.getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(element);
        const text = range.getBoundingClientRect();
        const tags = [...element.parentElement!.querySelectorAll('.games-version-pill, .games-plays-pill')];
        return {
          cut: text.width > box.width + 1 || text.height > box.height + 4,
          tags: tags.length,
          tagsOutside: tags.some((tag) => tag.getBoundingClientRect().right > column.right + 1),
        };
      }),
    ).toEqual({ cut: false, tags: 2, tagsOutside: false });
  });
}

test('a trailer that cannot load leaves only the picture', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'one project is enough');
  await openWhileLoading(page);
  let fail!: () => void;
  const failed = new Promise<void>((resolve) => (fail = resolve));
  await page.route('**/fixture-trailer.mp4', async (route) => {
    await failed;
    await route.abort('internetdisconnected');
  });
  await page.goto('/all?test&spotlight=g_1', { waitUntil: 'domcontentloaded' });
  const spinner = page.getByRole('status', { name: 'Loading trailer' });
  await expect(spinner).toBeVisible({ timeout: 90_000 });
  fail();
  await expect(spinner).toHaveCount(0);
});
