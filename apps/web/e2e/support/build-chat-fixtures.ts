import { expect, type Page, type Route } from '@playwright/test';

import { artifactShot } from './artifact-shot';

/** The build chat spec's job, messages and routes, shared so specs stay within their size allowance. */
export const jobId = 'j_8f1c2a4e-5b6d-4c7e-9f00-1a2b3c4d5e6f';
export const imageId = `sha256:${'a'.repeat(64)}`;
export const secondId = `sha256:${'b'.repeat(64)}`;
export const clipId = `sha256:${'c'.repeat(64)}`;
export const imageUrl = `/blobs/sha256/${imageId.slice(7)}`;

export const job = {
  id: jobId,
  gameId: 'g_8f1c2a4e-5b6d-4c7e-9f00-1a2b3c4d5e6f',
  branchId: 'main',
  creatorId: 'u1',
  kind: 'feature',
  complexity: 3,
  state: 'running',
  pausedReason: null,
  start: 'now',
  startAt: null,
  slot: 'edit',
  plan: {
    title: 'Add the moonlit door',
    summary: 'Add a door to the forest room.',
    scope: { included: ['door'], excluded: [] },
    tickets: [{ key: 'OGM-TEST', skills: [], dependsOn: [], acceptanceCriteria: ['The door opens.'] }],
  },
  reservation: { sizeClass: 'medium', confidence: 'low' },
  reservationUnits: 4,
  usageUnits: 1.5,
  reservationUsedPercent: 38,
  aiurRepo: null,
  aiurIssueNumber: 57,
  idempotencyKey: null,
  createdAt: '2026-11-01T09:00:00Z',
  updatedAt: '2026-11-01T09:01:00Z',
  terminalAt: null,
  stage: 'building',
  stageText: 'Building the door',
  progressPercent: 50,
};

export const messages = [
  message('m_1', 'image', { text: 'First door sketch', media: media(imageId) }),
  message('m_2', 'image', { text: 'Moonlit door sketch', media: media(secondId) }),
  message('m_3', 'clip', {
    text: 'The door swings open',
    media: { ...media(clipId), poster_id: imageId, duration_ms: 4_000 },
  }),
  message('m_4', 'text', { text: 'I added the moonlight.' }),
  message('m_5', 'progress', { actor: 'system', text: 'Door animation wired up' }),
  message('m_6', 'command', {
    text: 'Which door looks right?',
    command: {
      decision_id: '',
      question: 'Which door looks right?',
      options: [
        { id: 'a', label: 'Wooden', media_id: 'm_1' },
        { id: 'b', label: 'Iron', media_id: 'm_2' },
      ],
      recommend: 'a',
      status: 'open',
    },
  }),
];

export async function installBuildRoutes(page: Page, options: { brokenPicker?: boolean; posts?: unknown[] } = {}) {
  await page.route('**/blobs/sha256/*', (route) =>
    route.fulfill({
      path: route.request().url().endsWith(clipId.slice(7))
        ? 'e2e/fixtures/tiny.mp4'
        : 'public/proto/art/goblin-play.webp',
    }),
  );
  await page.route('**/api/v1/games', (route) =>
    json(route, {
      games: options.brokenPicker
        ? [
            {
              id: job.gameId,
              title: { broken: true },
              ownerId: job.creatorId,
              repo: null,
              createdAt: job.createdAt,
            },
          ]
        : [{ id: job.gameId, title: 'Moonlit Door', ownerId: job.creatorId }],
    }),
  );
  await page.route('**/api/v1/jobs?gameId=*', (route) => json(route, { jobs: [job] }));
  await page.route('**/api/v1/jobs?state=active', (route) => json(route, { jobs: [] }));
  await page.route('**/api/v1/budget/status', (route) => json(route, { unitLabel: 'coins' }));
  await page.route('**/api/v1/voice/token', (route) => json(route, { error: 'unavailable' }, 503));
  await page.route('**/api/v1/notifications/stream', (route) =>
    route.fulfill({ status: 200, contentType: 'text/event-stream', body: ': connected\n\n' }),
  );
  await page.route('**/api/v1/jobs/*/commands/budget', (route) => json(route, { used: 1, max: 3 }));
  await page.route('**/api/v1/jobs/*/chat*', async (route) => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON() as { text: string };
      options.posts?.push(body);
      return json(route, message('m_7', 'text', { actor: 'creator', text: body.text, at: new Date().toISOString() }));
    }
    const body = messages
      .map((value, index) => `id: ${index + 1}\nevent: message\ndata: ${JSON.stringify(value)}\n`)
      .join('\n');
    await route.fulfill({ status: 200, contentType: 'text/event-stream', body: `${body}\n` });
  });
  await page.route('**/media.example.test/**', async (route) =>
    route.fulfill({ status: 200, contentType: 'video/mp4', body: '' }),
  );
}

export async function openBuildChat(page: Page) {
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          type TestWindow = Window & { __ogmHost?: { get(name: string): unknown } };
          return Boolean((window as TestWindow).__ogmHost?.get('jobs'));
        }),
      { timeout: 30_000 },
    )
    .toBe(true);
  await page.evaluate((id) => {
    type JobsApi = { open(jobId: string): void };
    type TestWindow = Window & { __ogmHost?: { get(name: string): unknown } };
    ((window as TestWindow).__ogmHost?.get('jobs') as JobsApi).open(id);
  }, jobId);
}

export function message(id: string, kind: string, overrides: Record<string, unknown>) {
  return {
    id,
    job_id: jobId,
    at: '2026-11-01T09:12:30Z',
    actor: 'agent',
    kind,
    ...overrides,
  };
}

export function media(id: string) {
  return { id, width: 640, height: 360 };
}

export async function json(route: Route, body: unknown, status = 200) {
  await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

/** Kevin 2026-12-17 ("where is there duplicate chat?"): Live voice's transcript is the only chat on screen. */
export async function expectVoiceTranscriptAlone(page: Page, reply: string, still: string) {
  const live = page.getByRole('dialog', { name: 'Live voice' });
  const composer = page.locator('aiur-composer');
  await expect(live.getByText(reply)).toBeVisible();
  await expect(composer).toBeHidden();
  await expect(page.getByText(reply)).toHaveCount(2);
  await expect(page.getByText(reply).filter({ visible: true })).toHaveCount(1);
  await artifactShot(page, { path: still, scale: 'css' });
  await live.getByRole('button', { name: 'Back to chat' }).click();
  await expect(composer).toBeVisible();
}
