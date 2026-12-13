import { expect, test, type Page, type TestInfo } from '@playwright/test';
import type { ExportBlocker, ExportCompat, ExportRequest, ExportResponse } from '@ogm/contracts/handheld';

import type { GameMetadata } from '../src/features/editor/api';
import { installAuthRoutes } from './fixtures/auth-routes';
import { mockGamesRoutes } from './fixtures/games-routes';

const gameId = 'g_01BX5ZZKBKACTAV9WEVGEMMVRZ';
const buildId = 'b_01BX5ZZKBKACTAV9WEVGEMMVRZ';
const exportId = 'ex_01BX5ZZKBKACTAV9WEVGEMMVRZ';
const gamePath = `/api/v1/games/${gameId}`;
const downloadPath = `${gamePath}/exports/${exportId}/download`;
const bytes = 1_887_437;
const limit = 24 * 1024 * 1024;
const hardLimit = 30 * 1024 * 1024;
const personal = { allowed: true, blockers: [] };
const blockers: ExportBlocker[] = [
  { kind: 'rights', pack: 'Pixel Dungeon Tiles', license: 'Store licence', reason: 'No redistribution' },
  { kind: 'rights', pack: 'Retro Battle Music', license: 'CC BY-NC 4.0', reason: 'No commercial use' },
];

type Replies = {
  published?: boolean | 'legacy';
  owner?: boolean;
  qa?: boolean;
  exportGame?: GameMetadata['exportGame'];
  compatGate?: Promise<void>;
  compat?: ExportCompat;
  createErrors?: Array<{ status: number; body: object }>;
};

function compatibility({
  owner = true,
  personalAllowed = true,
  shareableAllowed = true,
  size = bytes,
}: { owner?: boolean; personalAllowed?: boolean; shareableAllowed?: boolean; size?: number } = {}): ExportCompat {
  const fits = size <= hardLimit;
  return {
    target: 'miyoo-mini',
    buildId,
    compatible: fits && (personalAllowed || (owner && shareableAllowed)),
    canShare: owner && fits && shareableAllowed,
    defaultFirmware: 'spruce',
    firmwares: ['spruce', 'onion', 'minui', 'allium'],
    checks: [
      { key: 'kind', ok: true },
      { key: 'size', ok: fits, bytes: size, limit },
      {
        key: 'rights',
        ok: personalAllowed && shareableAllowed,
        modes: {
          personal: personalAllowed ? personal : { allowed: false, blockers },
          shareable: shareableAllowed ? personal : { allowed: false, blockers },
        },
      },
    ],
  };
}

function exported({ target, mode, firmware }: ExportRequest): ExportResponse {
  const time = Date.now();
  return {
    target,
    mode,
    firmware,
    gameId,
    exportId,
    buildId,
    playerVersion: '1.0.0',
    url: downloadPath,
    fileName: `dot-chase-1.4.0-${firmware}-${mode}.zip`,
    sha256: '1'.repeat(64),
    sizeBytes: bytes,
    includesPairing: mode === 'personal',
    reused: false,
    createdAt: new Date(time).toISOString(),
    expiresAt: new Date(time + 60_000).toISOString(),
  };
}

async function openGameSelect(
  page: Page,
  {
    published = true,
    owner = true,
    qa = false,
    exportGame,
    compat = compatibility({ owner }),
    compatGate,
    createErrors = [],
  }: Replies = {},
) {
  await installAuthRoutes(page, { signedIn: true });
  await mockGamesRoutes(page);
  const game = {
    id: gameId,
    title: 'Dot Chase',
    ownerId: owner ? 'u1' : 'someone-else',
    slug: 'dot-chase',
    repo: null,
    visibility: 'listed',
    repoVisibility: 'private',
    releaseState: 'released',
    canPlay: true,
    canEdit: owner,
    canManageAccess: owner,
    canManageRelease: owner,
    publishedReleaseId: published === true ? 'rel_01BX5ZZKBKACTAV9WEVGEMMVRZ' : null,
    createdAt: '2026-11-01T05:00:00Z',
  };
  await page.route('**/api/v1/me', (route) =>
    route.fulfill({
      json: { user: { id: 'u1' }, platformRole: qa ? 'qa' : 'none', capability: owner ? 'creator' : 'player' },
    }),
  );
  await page.route('**/api/v1/games', (route) => route.fulfill({ json: { games: [game] } }));
  await page.route(`**${gamePath}/branches`, (route) => route.fulfill({ json: { branches: [] } }));
  await page.route(`**${gamePath}/access`, (route) => route.fulfill({ json: { users: [] } }));
  await page.route(`**${gamePath}`, (route) =>
    route.fulfill({
      json: {
        ...game,
        ...(published && !qa ? { exportBuildId: buildId, exportGame } : {}),
      },
    }),
  );

  const checks: string[] = [];
  const requests: ExportRequest[] = [];
  await page.route(`**${gamePath}/exports/compat?*`, async (route) => {
    checks.push(new URL(route.request().url()).searchParams.get('target') ?? '');
    await compatGate;
    await route.fulfill({ json: compat });
  });
  await page.route(`**${gamePath}/exports`, async (route) => {
    const request = route.request().postDataJSON() as ExportRequest;
    requests.push(request);
    const error = createErrors[requests.length - 1];
    if (error) return route.fulfill({ status: error.status, json: error.body });

    await route.fulfill({ status: 201, json: exported(request) });
  });
  await page.route(`**${downloadPath}`, async (route) => {
    const request = requests[requests.length - 1];
    if (!request) return route.abort();
    // The empty ZIP's end-of-central-directory record is enough for the real browser download.
    return route.fulfill({
      contentType: 'application/zip',
      headers: { 'content-disposition': `attachment; filename="${exported(request).fileName}"` },
      body: Buffer.from('504b0506000000000000000000000000000000000000', 'hex'),
    });
  });

  await page.goto(`/all?spotlight=${gameId}`);
  const spotlight = page.getByRole('region', { name: 'Dot Chase spotlight' });
  await expect(spotlight.getByRole('button', { name: 'Play Dot Chase' })).toBeVisible();
  return { spotlight, checks, requests };
}

async function openSettings(page: Page, replies?: Replies) {
  const setup = await openGameSelect(page, replies);
  await setup.spotlight.getByRole('button', { name: 'Dot Chase settings' }).click();
  return setup;
}

async function openPicker(page: Page) {
  await page
    .getByRole('region', { name: 'Dot Chase spotlight' })
    .getByRole('button', { name: 'Download', exact: true })
    .click();
  return page.getByRole('dialog', { name: 'Play on a handheld' });
}

async function chooseMini(page: Page) {
  const sheet = await openPicker(page);
  await sheet.getByRole('button', { name: 'Miyoo Mini Flip' }).click();
  return sheet;
}

function downloadButton(page: Page) {
  return page
    .getByRole('dialog', { name: 'Play on a handheld' })
    .getByRole('button', { name: 'Download', exact: true });
}

async function attachScreenshot(page: Page, testInfo: TestInfo, name: string) {
  const path = testInfo.outputPath(`${name}.png`);
  await page.screenshot({ path, animations: 'disabled' });
  await testInfo.attach(name, { path, contentType: 'image/png' });
}

test.use({ colorScheme: 'dark', serviceWorkers: 'block' });

const captureViewports = [
  { name: '390x844', width: 390, height: 844, project: 'phone' },
  { name: '844x390', width: 844, height: 390, project: 'phone' },
  { name: '1440x900', width: 1440, height: 900, project: 'desktop' },
];

for (const { name, width, height, project } of captureViewports) {
  test(`starts a personal ZIP with one tap after the device pick at ${name}`, async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== project, 'the viewport belongs to its named device project');
    await page.setViewportSize({ width, height });
    let showChecks!: () => void;
    const compatGate = new Promise<void>((resolve) => {
      showChecks = resolve;
    });
    const { checks, requests, spotlight } = await openSettings(page, { compatGate });
    await expect(spotlight.getByRole('button', { name: 'Download', exact: true })).toBeVisible();
    await attachScreenshot(page, testInfo, `ExportSettings-${name}`);
    const sheet = await openPicker(page);
    for (const device of ['Steam Deck', 'Android handheld', 'Other handhelds']) {
      const tile = sheet.getByRole('button', { name: new RegExp(device) });
      await expect(tile).toHaveAttribute('aria-disabled', 'true');
      await expect(tile).toContainText('Soon');
    }
    await attachScreenshot(page, testInfo, `ExportDevice-${name}`);
    await sheet.getByRole('button', { name: 'Miyoo Mini Flip' }).click();
    try {
      await expect(sheet.getByText('Checking the game')).toBeVisible();
      await attachScreenshot(page, testInfo, `ExportChecking-${name}`);
    } finally {
      showChecks();
    }
    await expect(downloadButton(page)).toBeEnabled();
    await expect(sheet.getByText('Licensed for publishing')).toBeVisible();
    const header = await sheet.getByRole('heading', { name: 'Play on a handheld' }).boundingBox();
    const checksBox = await sheet.getByRole('list', { name: 'Checks' }).boundingBox();
    expect(header && checksBox && header.y + header.height <= checksBox.y).toBe(true);
    await attachScreenshot(page, testInfo, `ExportCheck-${name}`);

    const received = page.waitForEvent('download');
    await downloadButton(page).click();
    expect((await received).suggestedFilename()).toBe('dot-chase-1.4.0-spruce-personal.zip');
    await expect(page).toHaveURL(new RegExp(`/all\\?spotlight=${gameId}$`));
    expect(requests).toEqual([
      { target: 'miyoo-mini', mode: 'personal', firmware: 'spruce', expectedBuildId: buildId },
    ]);
    expect(checks).toEqual(['miyoo-mini']);
    for (const step of ['Unzip to the card', 'Card into the Flip', 'Open Apps → OGM']) {
      await expect(sheet.getByText(step, { exact: true })).toBeVisible();
    }
    await expect(sheet.locator('img')).toHaveCount(3);
    await expect(sheet.getByText('Pairs to you')).toBeVisible();
    await expect(sheet.getByRole('link', { name: 'Download again' })).toHaveAttribute('href', downloadPath);
    await attachScreenshot(page, testInfo, `ExportDone-${name}`);
    await sheet.getByRole('button', { name: 'Done', exact: true }).click();
    await expect(sheet).toBeHidden();
  });
}

test('keeps the owner settings available without offering Download before a playable build exists', async ({
  page,
}) => {
  const { spotlight } = await openSettings(page, { published: false });
  await expect(spotlight.getByRole('button', { name: 'Activity', exact: true })).toBeVisible();
  await expect(spotlight.getByRole('button', { name: 'Download', exact: true })).toHaveCount(0);
});

test('offers Download for a playable legacy build without a release record', async ({ page }) => {
  const { spotlight } = await openSettings(page, { published: 'legacy' });
  await expect(spotlight.getByRole('button', { name: 'Download', exact: true })).toBeVisible();
});

test('hides the export cog for a read-only QA viewer', async ({ page }) => {
  const { spotlight } = await openGameSelect(page, { owner: false, qa: true });
  await expect(spotlight.getByRole('button', { name: 'Dot Chase settings' })).toHaveCount(0);
});

test('explains 3D incompatibility and offers Steam Deck for later', async ({ page }, testInfo) => {
  await openSettings(page, {
    exportGame: { requires3d: true, isGbaRom: false },
    compat: {
      ...compatibility(),
      compatible: false,
      canShare: false,
      checks: [{ key: 'kind', ok: false, reason: 'No published Mini package' }],
    },
  });
  const sheet = await chooseMini(page);
  await expect(sheet.getByText('Needs 3D graphics')).toBeVisible();
  const deck = sheet.getByRole('button', { name: /Steam Deck/ });
  await expect(deck).toHaveAttribute('aria-disabled', 'true');
  await expect(deck).toContainText('Soon');
  await expect(downloadButton(page)).toHaveCount(0);
  await attachScreenshot(page, testInfo, `ExportIncompatible-${testInfo.project.name}`);
  await sheet.getByRole('button', { name: 'Pick another device' }).click();
  await expect(sheet.getByRole('button', { name: 'Miyoo Mini Flip' })).toBeVisible();
});

test('lists restricted packs for the owner and keeps personal downloads available', async ({ page }, testInfo) => {
  const { checks, requests } = await openSettings(page, { compat: compatibility({ shareableAllowed: false }) });
  const sheet = await chooseMini(page);
  await expect(sheet.getByText('Personal use only', { exact: true })).toBeVisible();
  for (const blocker of blockers) {
    await expect(sheet.getByText(blocker.pack!, { exact: true })).toBeVisible();
    await expect(sheet.getByText(new RegExp(blocker.license!))).toBeVisible();
  }
  await expect(downloadButton(page)).toBeEnabled();
  await attachScreenshot(page, testInfo, `ExportBlocked-${testInfo.project.name}`);
  const received = page.waitForEvent('download');
  await downloadButton(page).click();
  expect((await received).suggestedFilename()).toBe('dot-chase-1.4.0-spruce-personal.zip');
  expect(checks).toEqual(['miyoo-mini']);
  expect(requests).toEqual([{ target: 'miyoo-mini', mode: 'personal', firmware: 'spruce', expectedBuildId: buildId }]);
});

test('keeps the archive unavailable when both modes are blocked', async ({ page }) => {
  await openSettings(page, { compat: compatibility({ personalAllowed: false, shareableAllowed: false }) });
  const sheet = await chooseMini(page);
  await expect(sheet.getByText('Download blocked by asset rights')).toBeVisible();
  await expect(sheet.getByText('Pixel Dungeon Tiles')).toBeVisible();
  await expect(downloadButton(page)).toHaveCount(0);
});

test('lets a player download for their own devices only', async ({ page }) => {
  const { spotlight } = await openSettings(page, { owner: false });
  await expect(spotlight.getByRole('button', { name: 'Activity', exact: true })).toHaveCount(0);
  const sheet = await chooseMini(page);
  await expect(sheet.getByText('Licensed for publishing')).toBeVisible();
  await expect(sheet.getByRole('button', { name: /Shareable|For my devices/ })).toHaveCount(0);
  await expect(downloadButton(page)).toBeEnabled();
});

test('explains an oversized package without offering a download', async ({ page }) => {
  await openSettings(page, { compat: compatibility({ size: 32 * 1024 * 1024 }) });
  const sheet = await chooseMini(page);
  await expect(sheet.getByText(/32(?:\.\d+)? MB of 24(?:\.\d+)? MB/)).toBeVisible();
  await expect(downloadButton(page)).toHaveCount(0);
});

test('uses structured blockers returned when rights change during export', async ({ page }) => {
  await openSettings(page, {
    createErrors: [
      { status: 409, body: { error: 'export_blocked', message: 'Export blocked', details: { blockers } } },
    ],
  });
  const sheet = await chooseMini(page);
  await downloadButton(page).click();
  await expect(sheet.getByText('Retro Battle Music')).toBeVisible();
  await expect(downloadButton(page)).toHaveCount(0);
});

test('retries a failed export or opens the existing report composer', async ({ page }) => {
  const error = { status: 503, body: { error: 'player_unavailable' } };
  const { requests } = await openSettings(page, { createErrors: [error, error] });
  const sheet = await chooseMini(page);
  await downloadButton(page).click();
  await sheet.getByRole('button', { name: 'Try again' }).click();
  await expect(sheet.getByRole('button', { name: 'Report a problem' })).toBeVisible();
  expect(requests).toEqual([
    { target: 'miyoo-mini', mode: 'personal', firmware: 'spruce', expectedBuildId: buildId },
    { target: 'miyoo-mini', mode: 'personal', firmware: 'spruce', expectedBuildId: buildId },
  ]);
  await sheet.getByRole('button', { name: 'Report a problem' }).click();
  await expect(
    page.getByRole('dialog', { name: 'File a bug' }).getByRole('textbox', { name: 'Describe the issue' }),
  ).toBeVisible();
});

test('downloads a personal ZIP for the selected card system', async ({ page }) => {
  const { requests } = await openSettings(page);
  const sheet = await chooseMini(page);
  await sheet.getByRole('button', { name: 'Card system: spruceOS' }).click();
  await sheet.getByRole('group', { name: 'Card system options' }).getByRole('button', { name: 'MinUI' }).click();
  const received = page.waitForEvent('download');
  await downloadButton(page).click();
  expect((await received).suggestedFilename()).toBe('dot-chase-1.4.0-minui-personal.zip');
  expect(requests).toEqual([{ target: 'miyoo-mini', mode: 'personal', firmware: 'minui', expectedBuildId: buildId }]);
  await expect(sheet.getByText('Open Tools → OGM', { exact: true })).toBeVisible();
  await expect(sheet.getByText('Pairs to you')).toBeVisible();
});

test('uses the selected build’s native Game Boy Advance instructions', async ({ page }) => {
  await openSettings(page, { exportGame: { requires3d: false, isGbaRom: true } });
  const sheet = await chooseMini(page);
  await expect(sheet.getByText('Game Boy Advance', { exact: true })).toBeVisible();
  const received = page.waitForEvent('download');
  await downloadButton(page).click();
  await received;
  await expect(sheet.getByText('Open Game Boy Advance', { exact: true })).toBeVisible();
  await expect(sheet.getByText('Skip replacing existing .sav or .srm files.')).toBeVisible();
  await expect(sheet.getByText('Pairs to you')).toHaveCount(0);
});

type PadTestWindow = typeof window & { pressExportPad(index: number): Promise<void> };

test('reaches Download from the game-select cog by controller and returns one step with B', async ({ page }) => {
  await page.addInitScript(() => {
    const buttons = Array.from({ length: 16 }, () => ({ value: 0, pressed: false }));
    const pad = { index: 0, id: 'Export test pad', mapping: 'standard', connected: true, axes: [0, 0], buttons };
    Object.defineProperty(navigator, 'getGamepads', { value: () => [pad] });
    const poll = () =>
      new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    (window as PadTestWindow).pressExportPad = async (index) => {
      buttons[index] = { value: 1, pressed: true };
      await poll();
      buttons[index] = { value: 0, pressed: false };
      await poll();
    };
  });
  const press = (index: number) => page.evaluate((button) => (window as PadTestWindow).pressExportPad(button), index);
  const { checks, spotlight } = await openGameSelect(page);
  const settings = spotlight.getByRole('button', { name: 'Dot Chase settings' });
  await expect(settings).toBeVisible();
  await expect(spotlight.getByRole('button', { name: 'Close game' })).toBeFocused();
  await press(13);
  await expect(spotlight.getByRole('button', { name: 'Play Dot Chase' })).toBeFocused();
  await press(13);
  await expect(spotlight.getByRole('button', { name: 'Edit Dot Chase' })).toBeFocused();
  await press(13);
  await expect(settings).toBeFocused();
  await press(0);
  await expect(spotlight.getByRole('button', { name: 'Activity', exact: true })).toBeFocused();
  await press(12);
  const download = spotlight.getByRole('button', { name: 'Download', exact: true });
  await expect(download).toBeFocused();
  await press(0);
  const sheet = page.getByRole('dialog', { name: 'Play on a handheld' });
  const mini = sheet.getByRole('button', { name: 'Miyoo Mini Flip' });
  await expect(mini).toBeFocused();
  await press(15);
  await expect(sheet.getByRole('button', { name: /Steam Deck/ })).toBeFocused();
  await press(0);
  await expect(mini).toBeVisible();
  expect(checks).toEqual([]);
  await press(14);
  await expect(mini).toBeFocused();
  await press(0);
  await expect(downloadButton(page)).toBeEnabled();
  await press(1);
  await expect(mini).toBeFocused();
  await press(1);
  await expect(sheet).toBeHidden();
  await expect(download).toBeFocused();
});
