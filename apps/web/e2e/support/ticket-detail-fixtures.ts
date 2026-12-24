import { readFileSync } from 'node:fs';
import type { Locator, Page, Route } from '@playwright/test';

/** The ticket detail spec's game, media and ticket fixtures, kept apart so the spec stays within its size allowance. */
export const gameId = 'g_87300000-0000-4000-8000-000000000001';
export const MP4 = readFileSync(new URL('../fixtures/tiny.mp4', import.meta.url));
export const STILL = `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="270" viewBox="0 0 480 270">
  <rect width="480" height="270" fill="#3c3836"/><ellipse cx="240" cy="190" rx="150" ry="46" fill="#689d6a"/>
</svg>`;
export const detail = (ticket: string, running: boolean) => ({
  ticket,
  title: running ? 'Forest backdrop' : 'Blob trailer',
  status: running ? 'working' : 'done',
  phase: running ? 'work' : null,
  running,
  activity: running ? 'Capturing stills' : null,
  summary: running
    ? 'Painting the forest behind the blobs; the first stills are in.'
    : 'The trailer loops now and shipped after your second look.',
  issueUrl: `https://github.com/owner/blobs/issues/${ticket}`,
  pr: running ? null : { number: 66, url: 'https://github.com/owner/blobs/pull/66', state: 'merged', ci: 'passed' },
  mediaPending: 0,
  media: [
    {
      id: 's',
      kind: 'image',
      blobId: 'sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      caption: 'Forest still',
    },
    {
      id: 'c',
      kind: 'video',
      blobId: 'sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
      caption: 'Opening cut',
    },
    {
      id: 'a',
      kind: 'audio',
      blobId: 'sha256:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc',
      caption: null,
    },
  ],
  timeline: [
    { at: '2026-11-17T09:00:00Z', kind: 'round_started', label: 'Round 1 started', quote: null },
    { at: '2026-11-17T10:00:00Z', kind: 'creator_verdict', label: 'Needs changes', quote: 'make it loop' },
    ...(running ? [] : [{ at: '2026-11-17T12:00:00Z', kind: 'pr_merged', label: null, quote: null }]),
  ],
});

const buildOrder = {
  contract: 'aiur.build_order',
  contract_version: 1,
  build_order_id: 'forest',
  title: 'Forest',
  generated_at: '2026-11-17T12:00:00Z',
  sources: { pack: { status: 'known' }, tracker: { status: 'known' }, progress: { status: 'known' } },
  progress: { status: 'known', total: 2, done: 1, percent: 50 },
  epics: [],
  features: [],
  lanes: [],
  gates: [],
  waves: [
    { index: 1, label: 'Wave 1', tickets: ['11'] },
    { index: 2, label: 'Wave 2', tickets: ['12'] },
  ],
  critical_path: { status: 'known', hours: 2, tickets: ['11', '12'] },
  edges: [{ kind: 'depends_on', from: '12', to: '11', state: 'cleared' }],
  tickets: [
    {
      id: '11',
      number: 11,
      title: 'Blob trailer',
      phase: 1,
      status: 'done',
      progress_percent: 100,
      started_at: '2026-11-17T08:00:00Z',
      ended_at: '2026-11-17T09:00:00Z',
    },
    {
      id: '12',
      number: 12,
      title: 'Forest backdrop',
      phase: 2,
      status: 'running',
      progress_percent: 40,
      started_at: '2026-11-17T09:00:00Z',
      estimate_hours: 2,
    },
  ],
};

export async function installApi(page: Page, { hasFiledJob = true } = {}) {
  await page.route('**/api/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/v1/notifications/stream')
      return route.fulfill({ contentType: 'text/event-stream', body: 'retry: 60000\n\n' });
    if (path === '/api/v1/me') return json(route, { user: { id: 'u1' }, platformRole: 'none', capability: 'creator' });
    if (path === '/api/v1/games')
      return json(route, {
        games: [{ id: gameId, ownerId: 'u1', title: 'Blobs', repo: null, createdAt: '2026-11-01' }],
      });
    if (path === `/api/v1/games/${gameId}/workers`)
      return json(route, { workers: [{ ticket: '12', title: 'Forest backdrop', percent: 40, etaSeconds: null }] });
    if (path === `/api/v1/games/${gameId}/build-order`) return json(route, { features: ['forest'] });
    if (path === `/api/v1/games/${gameId}/build-order/forest`) return json(route, buildOrder);
    if (path === `/api/v1/games/${gameId}/tickets/12/conversation`)
      return json(route, {
        workerState: 'running',
        workerUnavailable: false,
        messages: [{ text: 'The first forest still is ready.' }],
      });
    if (path === `/api/v1/games/${gameId}/tickets/completed`)
      return json(route, {
        tickets: [
          {
            ticket: '11',
            title: 'Blob trailer',
            outcome: 'Completed',
            closedAt: '2026-11-17T12:00:00Z',
            url: 'https://github.com/owner/blobs/issues/11',
            jobId: null,
          },
        ],
      });
    const [, ticket, read] = /\/tickets\/(11|12)\/(detail|workflow|timeline)$/u.exec(path) ?? [];
    if (ticket) {
      const task = detail(ticket, ticket === '12');
      if (read === 'workflow') return json(route, { workflow: null });
      return json(route, read === 'timeline' ? { timeline: task.timeline } : task);
    }
    if (/\/(commands|previews|review-rounds)$/.test(path))
      return json(route, { commands: [], previews: [], rounds: [] });
    if (path === '/api/v1/jobs')
      return json(route, {
        jobs: hasFiledJob
          ? [
              {
                id: 'j_12',
                gameId,
                creatorId: 'u1',
                aiurIssueNumber: 12,
                state: 'filed',
                plan: { title: 'Forest backdrop', summary: '', scope: { included: [], excluded: [] }, tickets: [] },
                updatedAt: '2026-11-17T12:00:00Z',
              },
            ]
          : [],
      });
    if (path.startsWith('/api/v1/jobs')) return json(route, { messages: [] });
    return json(route, { error: 'not_mocked', path }, 404);
  });
  await page.route('**/blobs/sha256/*', (route) => {
    const name = new URL(route.request().url()).pathname.split('/').pop();
    if (name === 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')
      return route.fulfill({ contentType: 'image/svg+xml', body: STILL });
    if (name === 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb')
      return route.fulfill({ contentType: 'video/mp4', body: MP4 });
    return route.fulfill({ contentType: 'audio/mpeg', body: Buffer.alloc(0) });
  });
  await page.route('**/*', (route) => {
    const host = new URL(route.request().url()).hostname;
    return host === '127.0.0.1' || host === 'localhost' ? route.fallback() : route.abort('blockedbyclient');
  });
}

async function json(route: Route, body: unknown, status = 200) {
  await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

/**
 * Pixels between a conversation's header and its log. Both are read in one frame, because the window may still be
 * springing in; rounded to a hundredth, because its transform leaves float noise on boxes that touch.
 */
export const gapBelowHeader = (log: Locator) =>
  log.evaluate((el) => {
    const header = el.closest('[role="dialog"]')!.querySelector('.ticket-chat-header, .tkm-h')!;
    return Math.round((el.getBoundingClientRect().top - header.getBoundingClientRect().bottom) * 100) / 100;
  });
