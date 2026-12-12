import { cp, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test';

import { endTempSuite, testTempDir } from '../../../scripts/test/temp-directories';
import { makeDeviceImportFixture } from '../../../services/api/test/device-import-fixture';
import { installAuthRoutes } from './fixtures/auth-routes';

const fixture = new URL('../../../packages/device-sync/test/fixtures/OGM/', import.meta.url);
const fakeKey = 'fixture-only-device-key-must-stay-on-card';
const fakeToken = 'fixture-only-credential-must-stay-on-card';

test.use({ serviceWorkers: 'block' });
test.afterEach(() => endTempSuite());

async function capture(page: Page, testInfo: TestInfo, state: string) {
  const viewport = page.viewportSize();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  const path = testInfo.outputPath(`${state}-${viewport?.width}x${viewport?.height}.png`);
  await page.screenshot({ path, animations: 'disabled', scale: 'css' });
  await testInfo.attach(state, { path, contentType: 'image/png' });
}

async function downloadPairToken(page: Page, button: Locator): Promise<string> {
  const [download] = await Promise.all([page.waitForEvent('download'), button.click()]);
  expect(download.suggestedFilename()).toBe('pair.json');
  const pair = JSON.parse(await readFile(await download.path(), 'utf8')) as { claimToken: string };
  expect(pair.claimToken).toMatch(/^ogp1\./u);
  return pair.claimToken;
}

test('imports an OGM folder, keeps card credentials local, and recognizes a repeat import', async ({
  page,
}, testInfo) => {
  const folder = join(testTempDir('ogm-browser-card-'), 'OGM');
  await cp(fixture, folder, { recursive: true });
  await Promise.all([
    writeFile(join(folder, 'data', 'device.key'), fakeKey),
    writeFile(join(folder, 'data', 'credential.json'), JSON.stringify({ deviceToken: fakeToken })),
  ]);

  const { app, deps, authorization, card } = makeDeviceImportFixture();
  const uploads: { target: string; body: string; contentType: string | undefined }[] = [];
  try {
    await page.route('**/api/v1/**', (route) => route.fulfill({ status: 404, json: { error: 'not_found' } }));
    await installAuthRoutes(page, { signedIn: true });
    await page.route(/\/api\/v1\/me\/(?:devices(?:\/[^?]*)?|device-imports(?:\/link)?)(?:\?|$)/, async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const headers = request.headers();
      const body = request.postData();
      if (url.pathname.startsWith('/api/v1/me/device-imports') && body !== null) {
        uploads.push({ target: url.pathname + url.search, body, contentType: headers['content-type'] });
      }
      const response = await app.request(url.href, {
        method: request.method(),
        headers: { ...headers, ...authorization },
        body,
      });
      await route.fulfill({
        status: response.status,
        headers: Object.fromEntries(response.headers),
        body: await response.text(),
      });
    });

    await page.setViewportSize(
      testInfo.project.name === 'phone' ? { width: 390, height: 844 } : { width: 1280, height: 800 },
    );
    await page.goto('/settings/devices');
    const open = page.getByRole('button', { name: 'Import from SD card' });
    const sheet = page.getByRole('dialog', { name: 'Import from a card' });
    const picker = sheet.getByLabel('Choose OGM folder');

    await open.click();
    await expect(sheet.getByText('Drop the OGM folder', { exact: true })).toBeVisible();
    await capture(page, testInfo, 'drop');
    await picker.setInputFiles(folder);
    const link = sheet.getByRole('button', { name: 'Link to me' });
    await expect(link).toBeVisible();
    await expect(sheet.getByText('Not linked', { exact: true })).toBeVisible();
    await capture(page, testInfo, 'unknown');

    await link.click();
    const importButton = sheet.getByRole('button', { name: 'Import', exact: true });
    await expect(importButton).toBeEnabled();
    await expect(sheet.getByText('Scores', { exact: true })).toBeVisible();
    await expect(sheet.getByText('41', { exact: true })).toBeVisible();
    await expect(sheet.getByText('Saves', { exact: true })).toBeVisible();
    await expect(sheet.getByText('4', { exact: true })).toBeVisible();
    await expect(sheet.getByRole('button', { name: 'Players 2' })).toBeVisible();
    await capture(page, testInfo, 'preview');

    const firstPairToken = await downloadPairToken(page, sheet.getByRole('button', { name: 'Download pair.json' }));

    await importButton.click();
    await expect(sheet.getByText('Import complete', { exact: true })).toBeVisible();
    const done = sheet.getByRole('button', { name: 'Done' });
    await done.click();
    await expect(sheet).toBeHidden();
    const reissuedPairToken = await downloadPairToken(
      page,
      page.getByRole('button', { name: 'Download pair.json for Miyoo Mini Flip' }),
    );
    expect(reissuedPairToken).not.toBe(firstPairToken);

    await open.click();
    await picker.setInputFiles(folder);
    await expect(sheet.getByText('Nothing new', { exact: true })).toBeVisible();
    await expect(importButton).toHaveCount(0);
    await capture(page, testInfo, 'nothing');
    await done.click();

    await open.click();
    const transfer = await page.evaluateHandle((contents) => {
      const data = new DataTransfer();
      data.items.add(new File([contents], 'example.ogmsync'));
      return data;
    }, card);
    await sheet.getByText('Drop the OGM folder', { exact: true }).dispatchEvent('drop', { dataTransfer: transfer });
    await expect(sheet.getByText('Nothing new', { exact: true })).toBeVisible();
    await transfer.dispose();

    const endpoint = '/api/v1/me/device-imports';
    const preview = `${endpoint}?dryRun=1`;
    const linkEndpoint = `${endpoint}/link`;
    expect(uploads.map(({ target }) => target)).toEqual([
      preview,
      linkEndpoint,
      preview,
      endpoint,
      linkEndpoint,
      preview,
      preview,
    ]);
    for (const { body } of uploads) {
      expect(body).not.toContain(fakeKey);
      expect(body).not.toContain(fakeToken);
      expect(body).not.toContain('device.key');
      expect(body).not.toContain('credential.json');
    }
    const [signedHeader, ...records] = card
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    expect(uploads.filter(({ target }) => target === linkEndpoint).map(({ body }) => JSON.parse(body))).toEqual([
      { deviceId: signedHeader.device, publicKey: signedHeader.publicKey, kind: 'miyoo', name: 'Miyoo Mini Flip' },
      { deviceId: signedHeader.device },
    ]);
    for (const { body, contentType } of uploads.slice(0, -1).filter(({ target }) => target !== linkEndpoint)) {
      expect(contentType).toBe('application/x-ndjson');
      const [header, ...submitted] = body
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line));
      expect(header).toMatchObject({
        type: 'header',
        device: signedHeader.device,
        publicKey: signedHeader.publicKey,
      });
      expect(header).not.toHaveProperty('sig');
      expect(submitted).toEqual(records);
    }
    expect(uploads.at(-1)?.body.trim()).toBe(card.trim());
  } finally {
    await page.close();
    deps.sqlite.close();
  }
});
