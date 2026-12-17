import type { Page, Route } from '@playwright/test';
import { detail, gameId, MP4, STILL } from './ticket-detail-fixtures';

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
    if (path === `/api/v1/games/${gameId}/build-order/forest`)
      return json(route, {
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
      });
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
    if (path === `/api/v1/games/${gameId}/tickets/12/detail`) return json(route, detail('12', true));
    if (path === `/api/v1/games/${gameId}/tickets/11/detail`) return json(route, detail('11', false));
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
  await installBlobRoutes(page);
}

async function installBlobRoutes(page: Page) {
  await page.route('**/blobs/sha256/*', (route) => {
    const name = new URL(route.request().url()).pathname.split('/').pop();
    if (name === 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')
      return route.fulfill({ contentType: 'image/svg+xml', body: STILL });
    if (name === 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb')
      return route.fulfill({ contentType: 'video/mp4', body: MP4 });
    return route.fulfill({ contentType: 'audio/mpeg', body: Buffer.alloc(0) });
  });
}

async function json(route: Route, body: unknown, status = 200) {
  await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}
