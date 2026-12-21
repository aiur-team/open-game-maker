import { expect, type Locator, type Page, type Route, type TestInfo } from '@playwright/test';
import { installAuthRoutes } from '../fixtures/auth-routes';

export const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({
    status,
    contentType: 'application/json',
    headers: { 'x-ogm-user-id': 'u1' },
    body: JSON.stringify(body),
  });

type Upload = { mime: string | undefined; bytes: Buffer | null };

export async function installExecutorAuth(page: Page) {
  await page.route('**/*', (route) => {
    const host = new URL(route.request().url()).hostname;
    return host === '127.0.0.1' || host === 'localhost' ? route.fallback() : route.abort();
  });
  await installAuthRoutes(page, { signedIn: true });
}

export async function installExecutorRoutes(page: Page) {
  await installExecutorAuth(page);
  await page.route('**/api/catalog/style-families', (route) => json(route, []));
  await page.route('**/api/catalog/browser', (route) =>
    json(route, { trail: [], categories: [], packs: {}, assets: [], nextCursor: null }),
  );
  const sent: Array<Record<string, unknown>> = [];
  const uploads: Upload[] = [];
  const journal: Array<Record<string, unknown>> = [];
  const append = (role: 'operator' | 'executor', text: unknown, requestId?: number) => {
    const pos = journal.length + 1;
    const message = {
      id: `pos_${pos}`,
      pos,
      role,
      text,
      request_id: requestId,
      attachments: [],
      created_at: new Date().toISOString(),
    };
    journal.push(message);
    return message;
  };
  await page.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url());
    const method = route.request().method();
    if (url.pathname === '/api/v1/me')
      return json(route, { user: { id: 'u1' }, platformRole: 'admin', capability: 'creator' });
    if (url.pathname === '/api/v1/me/executor/thread') return json(route, { conversation_id: 'conv', can_send: true });
    if (url.pathname === '/api/v1/me/executor/thread/uploads' && method === 'POST') {
      uploads.push({ mime: route.request().headers()['content-type'], bytes: route.request().postDataBuffer() });
      return json(route, { upload_id: 'up_1' }, 201);
    }
    if (url.pathname === '/api/v1/me/executor/thread/messages' && method === 'POST') {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      sent.push(body);
      const message = append('operator', body.text);
      append('executor', `Reply ${sent.length}`);
      return json(route, { message: { ...message, request_id: message.pos, delivery: 'delivered' } }, 202);
    }
    if (url.pathname === '/api/v1/me/executor/thread/messages') {
      const after = Number(url.searchParams.get('after') ?? 0);
      return json(route, {
        messages: journal.filter((item) => Number(item.pos) > after),
        next_after: journal.length,
        queued: [],
      });
    }
    if (url.pathname === '/api/v1/me/commands') return json(route, { commands: [], sessions: [] });
    if (url.pathname === '/api/v1/telemetry/client-events') return route.fulfill({ status: 204 });
    if (url.pathname === '/api/v1/me/core-commands') return json(route, { commands: [], targets: [] });
    if (url.pathname === '/api/v1/games') return json(route, { games: [] });
    if (url.pathname === '/api/v1/jobs') return json(route, { jobs: [] });
    if (url.pathname.endsWith('/workers'))
      return json(route, { workers: [], daemonUnavailable: false, trackerStale: false, cursor: 0, completed: [] });
    if (url.pathname.endsWith('/review-rounds')) return json(route, { rounds: [] });
    if (url.pathname.endsWith('/previews')) return json(route, { previews: [] });
    if (url.pathname === '/api/v1/notifications/stream')
      return route.fulfill({ contentType: 'text/event-stream', body: 'retry: 60000\n\n' });
    return json(route, { error: 'not_mocked' }, 404);
  });
  return { sent, append, uploads };
}

export async function readPointCrop(crop: Locator): Promise<Buffer> {
  await expect(crop).toBeVisible();
  await expect(crop).toHaveAttribute('src', /^blob:/u);
  return Buffer.from(
    await crop.evaluate(async (element) => {
      const image = element as HTMLImageElement;
      await image.decode();
      const response = await fetch(image.src);
      return Array.from(new Uint8Array(await response.arrayBuffer()));
    }),
  );
}

export function expectPointUpload(uploads: Upload[], crop: Buffer) {
  expect(uploads).toHaveLength(1);
  expect(uploads[0]!.mime).toBe('image/webp');
  expect(uploads[0]!.bytes?.toString('ascii', 0, 4)).toBe('RIFF');
  expect(uploads[0]!.bytes?.toString('ascii', 8, 12)).toBe('WEBP');
  expect(uploads[0]!.bytes).toEqual(crop);
}

export async function expectSendInsideComposer(page: Page) {
  const dialog = page.getByRole('dialog', { name: 'Executor' });
  const composer = dialog.locator('aiur-composer');
  const card = composer.locator('[part="card"]');
  const send = composer.locator('[part="send"]');
  await expect(send).toBeVisible();
  await expect
    .poll(async () => {
      const [sheet, frame, button] = await Promise.all([dialog.boundingBox(), card.boundingBox(), send.boundingBox()]);
      const viewport = page.viewportSize();
      const within = (inner: NonNullable<typeof frame>, outer: NonNullable<typeof frame>) =>
        inner.x >= outer.x - 1 &&
        inner.y >= outer.y - 1 &&
        inner.x + inner.width <= outer.x + outer.width + 1 &&
        inner.y + inner.height <= outer.y + outer.height + 1;
      return Boolean(
        sheet &&
        frame &&
        button &&
        viewport &&
        within(frame, sheet) &&
        within(button, frame) &&
        within(button, { x: 0, y: 0, ...viewport }),
      );
    })
    .toBe(true);
}

export async function expectSquareMediaChoice(thread: Locator) {
  const choice = thread.getByRole('button', { name: 'B', exact: true });
  await expect(choice).toHaveClass(/\bpick\b/u);
  await expect(choice).not.toHaveAttribute('aria-pressed');
  await expect(choice).toHaveAccessibleDescription('Builder’s pick');
  await expect(choice).toHaveAttribute('data-recommended', 'true');
  await expect(choice).toBeVisible();
  const [choiceBounds, pictureBounds] = [await choice.boundingBox(), await choice.locator('img').boundingBox()];
  expect(Math.abs(choiceBounds!.width - choiceBounds!.height)).toBeLessThanOrEqual(1);
  expect(pictureBounds!.height).toBeGreaterThan(choiceBounds!.height - 8);
  const first = thread.getByRole('button', { name: 'A', exact: true });
  await expect(first).not.toHaveAttribute('data-recommended');
  await expect(first).not.toHaveAttribute('aria-description');
  const firstBounds = await first.boundingBox();
  expect(Math.abs(firstBounds!.y - choiceBounds!.y)).toBeLessThanOrEqual(1);
  expect(choiceBounds!.x).toBeGreaterThanOrEqual(firstBounds!.x + firstBounds!.width);
}

/** Review captures have their own gate. Optional browser-test stills must not consume the interaction deadline. */
export async function attachStill(page: Page, testInfo: TestInfo, name: string) {
  try {
    await testInfo.attach(name, { body: await page.screenshot({ timeout: 5000 }), contentType: 'image/png' });
  } catch (error) {
    if (!(error instanceof Error) || error.name !== 'TimeoutError') throw error;
    testInfo.annotations.push({ type: 'screenshot-timeout', description: name });
  }
}
