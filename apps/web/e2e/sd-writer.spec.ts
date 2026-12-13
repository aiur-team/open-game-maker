import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import type { ExportCompat, ExportRequest, ExportResponse, HandheldFirmware } from '@ogm/contracts/handheld';

import type { KnownDeviceImport } from '../src/lib/api/devices';
import { installAuthRoutes } from './fixtures/auth-routes';
import { mockGamesRoutes } from './fixtures/games-routes';
import { fakeFsaInitScript } from './support/fake-fsa';

const gameId = 'g_01BX5ZZKBKACTAV9WEVGEMMVRZ';
const buildId = 'b_01BX5ZZKBKACTAV9WEVGEMMVRZ';
const exportId = 'ex_01BX5ZZKBKACTAV9WEVGEMMVRZ';
const gamePath = `/api/v1/games/${gameId}`;
const exportsPath = `${gamePath}/exports`;
const downloadPath = `${exportsPath}/${exportId}/download`;
const filesPath = `${exportsPath}/${exportId}/files/`;
const manifestPath = 'OGM/.ogm-sd.json';
const gameDir = 'OGM/games/dot-chase';
const runtimeEntry = 'OGM/runtime/1.0.0/run.sh';
const payload = {
  'App/OGM/config.json': '{"label":"OGM"}',
  'App/OGM/launch.sh': '#!/bin/sh\n',
  [`${gameDir}/${buildId}/game.js`]: 'export function mount() {}\n',
  [`${gameDir}/${buildId}/game.json`]: JSON.stringify({ gameId, buildId }),
  'OGM/pair.json': '{"v":1,"claimToken":"fixture-only"}',
  [runtimeEntry]: '#!/bin/sh\n',
};
const pointers = { [`${gameDir}/current`]: `${buildId}\n`, 'OGM/runtime/current': '1.0.0\n' };
const files: Record<string, string> = { ...payload, ...pointers };
const fileName = 'dot-chase-1.4.0-spruce-personal.zip';
const allowed = { allowed: true, blockers: [] };
const compat: ExportCompat = {
  target: 'miyoo-mini',
  buildId,
  compatible: true,
  canShare: true,
  defaultFirmware: 'spruce',
  firmwares: ['spruce', 'onion', 'minui', 'allium'],
  checks: [
    { key: 'kind', ok: true },
    { key: 'size', ok: true, bytes: 1024, limit: 24 * 1024 * 1024 },
    { key: 'rights', ok: true, modes: { personal: allowed, shareable: allowed } },
  ],
};

async function openDownloaded(page: Page) {
  await installAuthRoutes(page, { signedIn: true });
  await mockGamesRoutes(page);
  const game = {
    id: gameId,
    title: 'Dot Chase',
    ownerId: 'u1',
    slug: 'dot-chase',
    repo: null,
    visibility: 'listed',
    repoVisibility: 'private',
    releaseState: 'released',
    canPlay: true,
    canEdit: true,
    canManageAccess: true,
    canManageRelease: true,
    publishedReleaseId: 'rel_01BX5ZZKBKACTAV9WEVGEMMVRZ',
    createdAt: '2026-11-01T05:00:00Z',
  };
  await page.route('**/api/v1/games', (route) => route.fulfill({ json: { games: [game] } }));
  await page.route(`**${gamePath}/branches`, (route) => route.fulfill({ json: { branches: [] } }));
  await page.route(`**${gamePath}/access`, (route) => route.fulfill({ json: { users: [] } }));
  await page.route(`**${gamePath}`, (route) => route.fulfill({ json: { ...game, exportBuildId: buildId } }));
  await page.route(`**${exportsPath}/compat?*`, (route) => route.fulfill({ json: compat }));
  await page.route(`**${exportsPath}`, (route) => {
    const request = route.request().postDataJSON() as ExportRequest;
    const response: ExportResponse = {
      ...request,
      gameId,
      exportId,
      buildId,
      playerVersion: '1.0.0',
      url: downloadPath,
      fileName,
      sizeBytes: 1024,
      sha256: '1'.repeat(64),
      includesPairing: true,
      reused: false,
      createdAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    };
    return route.fulfill({ status: 201, json: response });
  });
  await page.route(`**${downloadPath}`, (route) =>
    route.fulfill({
      contentType: 'application/zip',
      headers: { 'content-disposition': `attachment; filename="${fileName}"` },
      body: Buffer.from('504b0506000000000000000000000000000000000000', 'hex'),
    }),
  );

  await page.goto(`/all?spotlight=${gameId}`);
  const spotlight = page.getByRole('region', { name: 'Dot Chase spotlight' });
  await spotlight.getByRole('button', { name: 'Dot Chase settings' }).click();
  await spotlight.getByRole('button', { name: 'Download', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'Play on a handheld' });
  await sheet.getByRole('button', { name: 'Miyoo Mini Flip' }).click();
  const downloaded = page.waitForEvent('download');
  await sheet.getByRole('button', { name: 'Download', exact: true }).click();
  expect((await downloaded).suggestedFilename()).toBe(fileName);
  await expect(sheet.getByRole('link', { name: 'Download again' })).toHaveAttribute('href', downloadPath);
  return sheet;
}

async function capture(page: Page, testInfo: TestInfo, name: string) {
  const viewport = page.viewportSize();
  const path = testInfo.outputPath(`${name}-${viewport?.width}x${viewport?.height}.png`);
  await page.screenshot({ path, animations: 'disabled', scale: 'css' });
  await testInfo.attach(name, { path, contentType: 'image/png' });
}

async function mockCardFiles(
  page: Page,
  files: Record<string, string>,
  fw: HandheldFirmware,
  waitForFile?: (path: string) => Promise<void> | undefined,
) {
  const manifest = {
    v: 1,
    fw,
    files: Object.fromEntries(
      Object.entries(files)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([path, body]) => [
          path,
          { sha256: createHash('sha256').update(body).digest('hex'), size: Buffer.byteLength(body) },
        ]),
    ),
  };
  const fetched: string[] = [];
  await page.route(`**${filesPath}**`, async (route) => {
    const path = decodeURIComponent(new URL(route.request().url()).pathname.slice(filesPath.length));
    fetched.push(path);
    if (path === manifestPath) return route.fulfill({ json: manifest });
    const body = files[path];
    if (body === undefined) return route.fulfill({ status: 404 });
    await waitForFile?.(path);
    await route.fulfill({ body, contentType: 'application/octet-stream' });
  });
  return fetched;
}

test.use({ colorScheme: 'dark', serviceWorkers: 'block' });

test('writes the card with commit files last, imports scores and writes zero files on a second run', async ({
  page,
}, testInfo) => {
  await page.setViewportSize(
    testInfo.project.name === 'phone' ? { width: 390, height: 844 } : { width: 1440, height: 900 },
  );
  const fixture = new URL('../../../packages/device-sync/test/fixtures/OGM/data/', import.meta.url);
  const identity = readFileSync(new URL('device.json', fixture), 'utf8');
  const scoreFile = 'g_00000000000000000000000001/scores.jsonl';
  const [record] = readFileSync(new URL(scoreFile, fixture), 'utf8').split('\n');
  const key = 'fixture-only-private-device-key';
  await page.addInitScript(fakeFsaInitScript, {
    'spruce/.keep': '',
    'OGM/data/device.json': identity,
    'OGM/data/device.key': key,
    [`OGM/data/${scoreFile}`]: `${record}\n`,
  });

  let releaseFile!: () => void;
  const fileGate = new Promise<void>((resolve) => {
    releaseFile = resolve;
  });
  const fetched = await mockCardFiles(page, files, 'spruce', (path) => (path === runtimeEntry ? fileGate : undefined));

  const uploads: string[] = [];
  let imported = false;
  await page.route(/\/api\/v1\/me\/device-imports(?:\?|$)/u, (route) => {
    const request = route.request();
    const newScores = Number(!imported);
    if (!new URL(request.url()).searchParams.has('dryRun')) {
      uploads.push(request.postData() ?? '');
      imported = true;
    }
    const response: KnownDeviceImport = {
      device: { deviceId: JSON.parse(identity).deviceId, known: true, name: 'Miyoo Mini Flip' },
      summary: {
        scores: 1,
        newScores,
        newBests: [],
        duplicates: 1 - newScores,
        flagged: 0,
        savesApplied: 0,
        saveConflicts: 0,
        unsupported: 0,
      },
      profiles: [],
      results: [],
    };
    return route.fulfill({ json: response });
  });

  const sheet = await openDownloaded(page);
  const write = sheet.getByRole('button', { name: 'Write to SD card' });
  try {
    await write.focus();
    await page.keyboard.press('Enter');
    await expect(sheet.getByRole('progressbar', { name: 'Writing to the card' })).toBeVisible();
    await expect.poll(() => fetched.includes(runtimeEntry)).toBe(true);
    const writes = await page.evaluate(() => window.__fsa.writes);
    expect(writes).toContain('App/OGM/launch.sh');
    expect(writes).not.toContain(manifestPath);
    for (const pointer of Object.keys(pointers)) expect(writes).not.toContain(pointer);
    await capture(page, testInfo, 'ExportSdWriting');
  } finally {
    releaseFile();
  }
  await expect(sheet.getByText('Files updated', { exact: true })).toBeVisible();
  await expect(sheet.getByText(String(Object.keys(payload).length), { exact: true })).toBeVisible();
  await expect(sheet.getByText('Scores read', { exact: true })).toBeVisible();
  await expect(sheet.getByText('1', { exact: true })).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Done', exact: true })).toBeFocused();
  await capture(page, testInfo, 'ExportSdWritten');

  const state = await page.evaluate(() => ({
    writes: window.__fsa.writes,
    reads: window.__fsa.reads,
    pickerCalls: window.__fsa.pickerCalls,
    data: window.__fsa.tree.get('OGM/data/device.key'),
  }));
  const payloadCount = Object.keys(payload).length;
  expect(state.writes.slice(0, payloadCount).sort()).toEqual(Object.keys(payload).sort());
  expect(state.writes.slice(payloadCount, -1).sort()).toEqual(Object.keys(pointers).sort());
  expect(state.writes.at(-1)).toBe(manifestPath);
  expect(state.pickerCalls).toEqual([{ active: true, options: { id: 'ogm-sd', mode: 'readwrite' } }]);
  expect(state.data).toBe(key);
  expect(state.reads).not.toContain('OGM/data/device.key');
  expect(uploads).toHaveLength(1);
  const [header, submitted] = uploads[0]!
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  expect(header).toMatchObject({ type: 'header', device: JSON.parse(identity).deviceId });
  expect(submitted).toEqual(JSON.parse(record!));
  expect(uploads[0]).not.toContain(key);
  expect(uploads[0]).not.toContain('device.key');

  const requestsAfterFirstRun = fetched.length;
  await sheet.getByRole('button', { name: 'Back' }).click();
  await write.click();
  await expect(sheet.getByText('Already up to date', { exact: true })).toBeVisible();
  expect(fetched.slice(requestsAfterFirstRun)).toEqual([manifestPath]);
  expect(await page.evaluate(() => window.__fsa.writes)).toEqual(state.writes);
  await sheet.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(sheet).toBeHidden();
});

test('keeps ZIP downloads when the directory picker API is absent', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(window, 'showDirectoryPicker', { value: undefined }));
  const sheet = await openDownloaded(page);
  await expect(sheet.getByRole('button', { name: 'Write to SD card' })).toHaveCount(0);
  const downloaded = page.waitForEvent('download');
  await sheet.getByRole('link', { name: 'Download again' }).click();
  expect((await downloaded).suggestedFilename()).toBe(fileName);
});

test('waits for an interrupted card write to settle before enabling retry', async ({ page }) => {
  await page.addInitScript(fakeFsaInitScript, { 'spruce/.keep': '' });
  const firstFile = 'App/OGM/config.json';
  await mockCardFiles(page, files, 'spruce');
  const sheet = await openDownloaded(page);
  const write = sheet.getByRole('button', { name: 'Write to SD card' });
  const releaseClose = await page.evaluateHandle((firstFile) => {
    let release!: () => void;
    const closing = new Promise<void>((resolve) => {
      release = resolve;
    });
    window.__fsa.beforeClose = (path) => {
      if (path !== firstFile) return;
      window.__fsa.beforeClose = undefined;
      return closing;
    };
    return release;
  }, firstFile);

  try {
    await write.click();
    await expect.poll(() => page.evaluate(() => window.__fsa.beforeClose === undefined)).toBe(true);
    await sheet.getByRole('button', { name: 'Back' }).click();
    await expect(write).toBeDisabled();
    expect(await page.evaluate(() => window.__fsa.writes)).toEqual([]);
  } finally {
    await page.evaluate((release) => release(), releaseClose);
    await releaseClose.dispose();
  }

  await expect(write).toBeEnabled();
  expect(await page.evaluate(() => window.__fsa.writes)).toEqual([firstFile]);
  await write.click();
  await expect(sheet.getByText('Files updated', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.__fsa.writes.at(-1))).toBe(manifestPath);
});

test('cancels the picker and asks before writing to an unrecognized folder', async ({ page }) => {
  await page.addInitScript(fakeFsaInitScript, {});
  const fetched = await mockCardFiles(page, files, 'spruce');
  const sheet = await openDownloaded(page);
  const write = sheet.getByRole('button', { name: 'Write to SD card' });
  await page.evaluate(() => {
    window.__fsa.pickerError = 'AbortError';
  });
  await write.click();
  await expect.poll(() => page.evaluate(() => window.__fsa.pickerCalls.length)).toBe(1);
  await expect(write).toBeEnabled();
  await expect(sheet.getByRole('alert')).toHaveCount(0);

  await page.evaluate(() => {
    window.__fsa.pickerError = undefined;
  });
  await write.click();
  await expect(sheet.getByRole('button', { name: 'Write anyway' })).toBeVisible();
  await sheet.getByRole('button', { name: 'Cancel' }).click();
  await expect(write).toBeEnabled();
  expect(await page.evaluate(() => window.__fsa.writes)).toEqual([]);
  expect(fetched).toEqual([]);

  await write.click();
  await sheet.getByRole('button', { name: 'Write anyway' }).click();
  await expect(sheet.getByText('Files updated', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.__fsa.writes.at(-1))).toBe(manifestPath);
  expect(await page.evaluate(() => window.__fsa.pickerCalls.length)).toBe(3);
});

test('requires confirmation to create a fresh export for the card’s firmware', async ({ page }) => {
  await page.addInitScript(fakeFsaInitScript, { '.allium/.keep': '' });
  const launcher = 'Apps/OGM.pak/launch.sh';
  const fetched = await mockCardFiles(page, { [launcher]: '#!/bin/sh\n' }, 'allium');
  const sheet = await openDownloaded(page);
  await sheet.getByRole('button', { name: 'Write to SD card' }).click();
  await expect(sheet.getByText('This card runs Allium', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.__fsa.writes)).toEqual([]);
  expect(fetched).toEqual([]);

  const created = page.waitForRequest((request) => request.method() === 'POST' && request.url().endsWith(exportsPath));
  await sheet.getByRole('button', { name: 'Use Allium' }).click();
  expect((await created).postDataJSON()).toEqual({ target: 'miyoo-mini', mode: 'personal', firmware: 'allium' });
  await expect(sheet.getByText('Files updated', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.__fsa.writes)).toEqual([launcher, manifestPath]);
  expect(await page.evaluate(() => window.__fsa.pickerCalls.length)).toBe(1);
});
