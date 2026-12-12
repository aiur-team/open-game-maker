import { readFileSync } from 'node:fs';

import { encodeSaveQrEnvelope, encodeSaveQrFrames } from '@gm/device-sync/save-qr';
import { expect, test, type Page, type Route } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';

const claimPath = '/connect/save-claim';
const claimApi = '**/api/v1/me/save-claims';
const coverUrl = '/brand/gm.webp';
const record = JSON.parse(
  readFileSync(
    new URL(
      '../test/fixtures/OGM/data/g_00000000000000000000000001/saves/prf_00000000000000000000000001/auto.json',
      import.meta.resolve('@gm/device-sync/save-qr'),
    ),
    'utf8',
  ),
) as Parameters<typeof encodeSaveQrEnvelope>[0];
const envelope = encodeSaveQrEnvelope(record);
if (!envelope) throw new Error('The synthetic handheld save must fit in a QR transfer.');
const payload = Buffer.from(envelope).toString('base64url');
const staticLink = `${claimPath}#${payload}`;
const gameApi = `**/api/v1/games/${record.game}`;
const frames = encodeSaveQrFrames(envelope);
if (!frames || frames.length < 2) throw new Error('The synthetic handheld save must produce multiple frames.');
const firstFrame = frames[0]!;
const remainingFrames = frames.slice(1).reverse();

type ClaimRequest = { payload: string; preview?: boolean };
type MockCamera = { frames: string[]; reads: number; stops: number; deny: boolean };

declare global {
  interface Window {
    mockSaveCamera: MockCamera;
  }
}

test.use({ serviceWorkers: 'block' });

test('strips the static fragment and retries a missed confirmation only after a click', async ({ page }) => {
  await installAuthRoutes(page, { signedIn: true });
  await page.clock.install();
  let confirms = 0;
  let releaseFirstConfirm!: () => void;
  const firstConfirm = new Promise<void>((resolve) => {
    releaseFirstConfirm = resolve;
  });
  const requests = await recordClaims(page, async (route, request) => {
    if (request.preview) return route.fulfill({ json: { status: 'applied' } });
    if (++confirms === 1) {
      await firstConfirm;
      return;
    }
    await route.fulfill({ json: { status: 'applied' } });
  });

  await page.goto(staticLink);
  await expect(page.getByRole('heading', { name: 'Claim a save' })).toBeVisible();
  await expect(page).toHaveURL((url) => url.pathname === claimPath && !url.hash);
  const confirm = page.getByRole('button', { name: 'Confirm upload' });
  await expect(confirm).toBeVisible();
  await expect(page.getByText('Blobs VS Blocks', { exact: true })).toBeVisible();
  await expect(page.locator('.save-claim-cover img')).toHaveAttribute('src', coverUrl);
  expect(requests).toEqual([{ payload, preview: true }]);

  await confirm.click();
  await expect.poll(() => confirms).toBe(1);
  await page.clock.fastForward(10_001);
  releaseFirstConfirm();
  const retry = page.getByRole('button', { name: 'Try again' });
  await expect(retry).toBeVisible();
  expect(requests).toEqual([{ payload, preview: true }, { payload }]);
  await retry.click();
  await expect(page.getByText('Save uploaded', { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Play', exact: true })).toBeVisible();
  expect(requests).toEqual([{ payload, preview: true }, { payload }, { payload }]);
});

test('switches accounts without forcing the previous sign-in method', async ({ page }) => {
  const auth = { signedIn: true, google: true };
  await installAuthRoutes(page, auth);
  await page.route('**/auth/sign-out', async (route) => {
    auth.signedIn = false;
    await route.fulfill({ json: { success: true } });
  });
  const requests = await recordClaims(page, (route) =>
    route.fulfill({ status: 404, json: { error: 'device_not_found' } }),
  );

  await page.goto(staticLink);
  await page.getByRole('button', { name: 'Switch account' }).click();
  await expect(page.getByRole('button', { name: 'Continue with Google' })).toBeVisible();
  const signIn = new URL(page.url());
  expect(signIn.searchParams.get('next')).toMatch(/^\/connect\/save-claim\?pending=[0-9a-f-]{36}$/u);
  expect(signIn.searchParams.has('reauth')).toBe(false);
  expect(requests).toEqual([{ payload, preview: true }]);
});

test('waits for the game title before offering confirmation', async ({ page }) => {
  await installAuthRoutes(page, { signedIn: true });
  await page.clock.install();
  const requests = await recordClaims(page, (route) => route.fulfill({ json: { status: 'applied' } }));
  let replyToLookup!: () => void;
  const lookupFailed = new Promise<void>((resolve) => {
    replyToLookup = resolve;
  });
  await page.route(
    gameApi,
    async () => {
      await lookupFailed;
    },
    { times: 1 },
  );

  await page.goto(staticLink);
  const confirm = page.getByRole('button', { name: 'Confirm upload' });
  await expect(page.getByText('Loading the game title…')).toBeVisible();
  await expect(confirm).toHaveCount(0);
  await page.clock.fastForward(10_001);
  replyToLookup();
  await expect(page.getByRole('alert')).toHaveText('Could not load the game title. Try again.');
  await expect(confirm).toHaveCount(0);

  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText('Blobs VS Blocks', { exact: true })).toBeVisible();
  await expect(confirm).toBeVisible();
  expect(requests).toEqual([{ payload, preview: true }]);
});

test('resumes a static claim in the tab that opened the sign-in link', async ({ page, context }) => {
  await installAuthRoutes(page);
  const expiredKey = 'ogm.pendingSaveClaim.00000000-0000-0000-0000-000000000000';
  await page.addInitScript(
    ({ key, value }) => localStorage.setItem(key, JSON.stringify({ payload: value, expiresAt: 0 })),
    { key: expiredKey, value: payload },
  );
  const beforeSignIn = await recordClaims(page, (route) => route.fulfill({ json: { status: 'applied' } }));

  await page.goto(claimPath);
  await expect(page.getByRole('heading', { name: 'Claim a save' })).toBeVisible();
  expect(await page.evaluate((key) => localStorage.getItem(key), expiredKey)).toBeNull();

  await page.goto(staticLink);
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  const next = new URL(page.url()).searchParams.get('next');
  expect(next).toMatch(/^\/connect\/save-claim\?pending=[0-9a-f-]{36}$/u);
  expect(page.url()).not.toContain(payload);
  expect(beforeSignIn).toEqual([]);

  const signedIn = await context.newPage();
  await installAuthRoutes(signedIn, { signedIn: true });
  const requests = await recordClaims(signedIn, (route) => route.fulfill({ json: { status: 'applied' } }));
  await signedIn.goto(`/signin?${new URLSearchParams({ next: next! })}`);

  await expect(signedIn.getByRole('button', { name: 'Confirm upload' })).toBeVisible();
  await expect(signedIn).toHaveURL((url) => url.pathname === claimPath && !url.search && !url.hash);
  expect(requests).toEqual([{ payload, preview: true }]);
  expect(
    await signedIn.evaluate((value) => Object.values(localStorage).some((item) => item.includes(value)), payload),
  ).toBe(false);
});

test('holds a stale save as pending and does not confirm the same export twice', async ({ page }) => {
  await installAuthRoutes(page, { signedIn: true });
  const importId = 'sim_00000000000000000000000001';
  let hasPendingCopy = false;
  const requests = await recordClaims(page, (route, request) => {
    if (hasPendingCopy) return route.fulfill({ json: { status: 'already_imported', importId } });
    if (request.preview) return route.fulfill({ json: { status: 'pending' } });
    hasPendingCopy = true;
    return route.fulfill({ json: { status: 'pending', importId } });
  });

  await page.goto(staticLink);
  const confirm = page.getByRole('button', { name: 'Confirm upload' });
  await confirm.click();
  await expect(page.getByText('Save pending', { exact: true })).toBeVisible();
  const saves = page.getByRole('link', { name: 'Open Saves' });
  await expect(saves).toBeVisible();
  await expect(saves).toHaveAttribute('href', `/g/${record.game}?hud=saves`);

  // Rescan from outside the claim screen, as the phone's Camera app would do.
  await page.goto('about:blank');
  await page.goto(staticLink);
  await expect(page.getByText('Save already imported', { exact: true })).toBeVisible();
  await expect(saves).toBeVisible();
  await expect(confirm).toHaveCount(0);
  expect(requests).toEqual([{ payload, preview: true }, { payload }, { payload, preview: true }]);
});

test('never sends an invalid fragment or confirms a rejected preview', async ({ page }) => {
  await installAuthRoutes(page, { signedIn: true });
  const requests = await recordClaims(page, (route) =>
    route.fulfill({ status: 422, json: { error: 'bad_signature' } }),
  );

  await page.goto(`${claimPath}#AQA`);
  await expect(page.getByText('This save QR could not be read.')).toBeVisible();
  await expect(page).toHaveURL((url) => url.pathname === claimPath && !url.hash);
  await expect(page.getByRole('button', { name: 'Confirm upload' })).toHaveCount(0);
  expect(requests).toEqual([]);

  await page.goto(staticLink);
  await expect(page.getByRole('alert')).toHaveText('This save could not be verified. Try Wi-Fi sync.');
  await expect(page.getByRole('button', { name: 'Confirm upload' })).toHaveCount(0);
  expect(requests).toEqual([{ payload, preview: true }]);
});

test('collects numbered frames locally and discards an interrupted transfer', async ({ page }) => {
  await installAuthRoutes(page, { signedIn: true });
  await installCamera(page);
  const requests = await recordClaims(page, (route) => route.fulfill({ json: { status: 'applied' } }));

  await page.goto(claimPath);
  const start = page.getByRole('button', { name: 'Scan with camera' });
  const stop = page.getByRole('button', { name: 'Stop scanning' });
  await start.click();
  await feedFrames(page, [firstFrame, firstFrame]);
  await expect.poll(() => page.evaluate(() => window.mockSaveCamera.reads)).toBe(2);
  await stop.click();
  await expect.poll(() => page.evaluate(() => window.mockSaveCamera.stops)).toBe(1);
  expect(requests).toEqual([]);

  await start.click();
  await feedFrames(page, remainingFrames);
  await expect.poll(() => page.evaluate(() => window.mockSaveCamera.reads)).toBe(2 + remainingFrames.length);
  await expect(stop).toBeVisible();
  expect(requests).toEqual([]);

  await feedFrames(page, [firstFrame]);
  await expect(page.getByRole('button', { name: 'Confirm upload' })).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.mockSaveCamera.stops)).toBe(2);
  expect(requests).toEqual([{ payload, preview: true }]);
});

test('recovers from camera denial and stops the recovered camera when leaving the screen', async ({ page }) => {
  await installAuthRoutes(page, { signedIn: true, github: 'octocat' });
  await installCamera(page, true);

  await page.goto(claimPath);
  const start = page.getByRole('button', { name: 'Scan with camera' });
  await start.click();
  await expect(page.getByRole('alert')).toBeVisible();
  await page.evaluate(() => {
    window.mockSaveCamera.deny = false;
  });
  await start.click();
  await feedFrames(page, [firstFrame]);
  await expect.poll(() => page.evaluate(() => window.mockSaveCamera.reads)).toBe(1);

  // Exercise route cleanup while keeping the camera mock alive in the same document.
  await page.evaluate(() => {
    window.history.pushState(null, '', '/connect/github');
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  await expect(page.getByText('@octocat')).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.mockSaveCamera.stops)).toBe(1);
});

async function recordClaims(page: Page, reply: (route: Route, request: ClaimRequest) => Promise<void>) {
  const requests: ClaimRequest[] = [];
  await page.route('**/api/v1/telemetry/client-events', (route) => route.fulfill({ status: 204 }));
  await page.route(gameApi, (route) =>
    route.fulfill({ json: { id: record.game, title: 'Blobs VS Blocks', coverUrl } }),
  );
  await page.route(claimApi, (route) => {
    const request = route.request();
    expect(request.method()).toBe('POST');
    const body = request.postDataJSON() as ClaimRequest;
    requests.push(body);
    return reply(route, body);
  });
  return requests;
}

async function feedFrames(page: Page, frames: string[]) {
  await page.evaluate((values) => window.mockSaveCamera.frames.push(...values), frames);
}

async function installCamera(page: Page, deny = false) {
  await page.addInitScript((denied) => {
    const camera: MockCamera = { frames: [], reads: 0, stops: 0, deny: denied };
    window.mockSaveCamera = camera;
    navigator.mediaDevices.getUserMedia = async () => {
      if (camera.deny) throw new DOMException('Camera blocked', 'NotAllowedError');
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d')!;
      const stream = canvas.captureStream(12);
      const track = stream.getVideoTracks()[0]!;
      const stop = track.stop.bind(track);
      const timer = window.setInterval(() => ctx.fillRect(0, 0, 1, 1), 30);
      track.stop = () => {
        camera.stops += 1;
        window.clearInterval(timer);
        stop();
      };
      return stream;
    };
    class MockBarcodeDetector {
      static async getSupportedFormats() {
        return ['qr_code'];
      }

      async detect() {
        const rawValue = camera.frames.shift();
        if (!rawValue) return [];
        camera.reads += 1;
        return [{ rawValue }];
      }
    }
    Object.defineProperty(window, 'BarcodeDetector', { value: MockBarcodeDetector, configurable: true });
  }, deny);
}
