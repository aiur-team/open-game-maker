import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import type { TestFrameOptions } from './fixtures/external-storage/host';
import { startExternalStorageFixture, testGames, testUsers } from './fixtures/external-storage/server';

async function launch(page: Page, options: TestFrameOptions) {
  const expectedPrefix = { draft: '/d/', preview: '/p/', live: '/l/', published: '/g/' }[options.channel];
  const response = page.waitForResponse((candidate) => {
    const url = new URL(candidate.url());
    return (
      url.origin === options.gamesOrigin &&
      url.pathname.startsWith(expectedPrefix) &&
      url.pathname.endsWith('/index.html')
    );
  });
  const restored = await page.evaluate((value) => window.storageFixture.launch(value), options);
  const served = await response;
  expect(served.status()).toBe(200);
  const opaque = options.channel !== 'published';
  const frame = page.locator('iframe[title="Game"]');
  await expect(frame).toHaveAttribute(
    'sandbox',
    opaque ? 'allow-scripts allow-pointer-lock' : 'allow-scripts allow-same-origin allow-pointer-lock',
  );
  const policy = (await served.allHeaders())['content-security-policy'];
  if (opaque) expect(policy).toContain('sandbox allow-scripts allow-pointer-lock');
  else expect(policy).not.toContain('sandbox');
  const output = page.frameLocator('iframe[title="Game"]').locator('output');
  const firstTick = JSON.parse(await output.innerText());
  return { restored, firstTick };
}

const empty = { save: null, hero: null, files: null, scratch: null, ready: true };
const recovered = { save: '42', hero: 7, files: [1, 2, 3], scratch: null, ready: true };

test('round-trips isolated imported storage through real draft, preview, live and published saves', async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  const { appOrigin, close, ...connection } = await startExternalStorageFixture();
  let otherAccount: BrowserContext | undefined;
  try {
    otherAccount = await browser.newContext();
    await page.goto(appOrigin);
    await page.waitForFunction(() => !!window.storageFixture);
    const frameOptions = { ...connection, ...testGames[0], userId: testUsers[0] };
    const draft = await launch(page, { ...frameOptions, channel: 'draft', seed: '42' });
    expect(draft).toEqual({ restored: false, firstTick: { ...empty, opaque: true, native: null } });
    expect(await page.evaluate(() => window.storageFixture.save())).toEqual({ state: 'saved_cloud', revision: 1 });
    for (const channel of ['draft', 'preview', 'live'] as const) {
      const reopened = await launch(page, { ...frameOptions, channel });
      expect(reopened).toEqual({ restored: true, firstTick: { ...recovered, opaque: true, native: null } });
    }
    const invalid = await launch(page, { ...frameOptions, channel: 'draft', symlink: true });
    expect(invalid.restored).toBe(true);
    await expect(page.evaluate(() => window.storageFixture.save())).rejects.toThrow(/regular file|capture|save/i);
    expect(await page.evaluate(() => window.storageFixture.current())).toEqual({ revision: 1, status: 'ok' });

    const publishedA = await launch(page, { ...frameOptions, channel: 'published', seed: 'A' });
    expect(publishedA).toEqual({
      restored: true,
      firstTick: { ...recovered, opaque: false, native: 'native-sentinel' },
    });
    expect(await page.evaluate(() => window.storageFixture.save())).toEqual({ state: 'saved_cloud', revision: 2 });
    const publishedB = { ...frameOptions, ...testGames[1], channel: 'published' } as const;
    const gameB = await launch(page, { ...publishedB, seed: 'B' });
    expect(gameB).toEqual({ restored: false, firstTick: { ...empty, opaque: false, native: 'native-sentinel' } });
    expect(await page.evaluate(() => window.storageFixture.save())).toEqual({ state: 'saved_cloud', revision: 1 });
    expect((await launch(page, { ...frameOptions, channel: 'published' })).firstTick.save).toBe('A');
    expect((await launch(page, publishedB)).firstTick.save).toBe('B');

    const guest = await otherAccount.newPage();
    await guest.goto(appOrigin);
    await guest.waitForFunction(() => !!window.storageFixture);
    const other = await launch(guest, { ...frameOptions, channel: 'published', userId: testUsers[1] });
    expect(other).toEqual({ restored: false, firstTick: { ...empty, opaque: false, native: 'native-sentinel' } });
  } finally {
    await Promise.all([otherAccount?.close(), close()]);
  }
});
