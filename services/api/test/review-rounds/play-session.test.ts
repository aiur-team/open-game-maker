import { beforeEach, expect, it, vi } from 'vitest';
import { schema } from '@ogm/db';
import { reviewPlayGate } from '../../src/review-rounds/play-gate.js';
import { makeApp, makeDeps } from '../helpers.js';

const browser = vi.hoisted(() => ({ checkReviewPlay: vi.fn() }));
vi.mock('@ogm/gm-verify', () => ({
  acquireSlot: async () => ({ release: () => {} }),
  checkReviewPlay: browser.checkReviewPlay,
}));

const preview = 'https://preview.example.test:8444';
const path = '/g/g_1?mode=edit&build=build_1';

beforeEach(() => {
  browser.checkReviewPlay.mockReset();
  browser.checkReviewPlay.mockImplementation(async (url: string) => ({
    url,
    browser: 'webkit',
    verdict: 'pass',
    durationMs: 60_000,
    viewport: { width: 390, height: 844, deviceScaleFactor: 3, hasTouch: true },
    peakJsHeapBytes: null,
    peakDecodedImageBytes: null,
  }));
});

async function setup(previews: string[]) {
  const deps = makeDeps();
  const { app } = await makeApp(deps);
  deps.config.previewOrigins = previews;
  return { app, deps, url: new URL(path, deps.config.appOrigin).href };
}

it('opens the build on the preview as the QA admin, and never for a QA account', async () => {
  const { app, deps, url } = await setup([preview]);
  const passes = browser.checkReviewPlay.getMockImplementation()!;
  const as = (path: string, cookie: string) => app.request(path, { headers: { cookie } });
  const seen: { id: string; platformRole: string; agentStatus: number }[] = [];
  browser.checkReviewPlay.mockImplementation(async (opened: string, storageState: unknown, cookie: string) => {
    const me = (await (await as('/api/v1/me', cookie)).json()) as { user: { id: string }; platformRole: string };
    // The editor's review and preview routes refuse a session without agent proof.
    const agentRoute = await as('/api/v1/jobs', cookie);
    seen.push({ id: me.user.id, platformRole: me.platformRole, agentStatus: agentRoute.status });
    return passes(opened, storageState, cookie);
  });

  expect(reviewPlayGate(deps, url, 'u_person').state).toBe('checking');
  await vi.waitFor(() => expect(reviewPlayGate(deps, url, 'u_person').state).toBe('pass'), 10_000);

  const [opened, storageState, cookie] = browser.checkReviewPlay.mock.calls[0]!;
  expect(opened).toBe(`${preview}${path}`);
  expect(storageState).toBeUndefined();
  expect(seen[0]!.platformRole).toBe('admin');
  expect([401, 403]).not.toContain(seen[0]!.agentStatus);
  expect(deps.db.select().from(schema.user).all()).toEqual([
    expect.objectContaining({ id: seen[0]!.id, email: 'qa-health-admin@app.example.test' }),
  ]);
  // The session ends with its check, so no cookie is left to reuse.
  expect((await as('/api/v1/me', cookie as string)).status).toBe(401);
  expect(deps.db.select().from(schema.session).all()).toEqual([]);

  // The check's own browser asks about other review links; that must not queue more checks.
  const other = url.replace('build_1', 'build_2');
  expect(reviewPlayGate(deps, other, seen[0]!.id).state).toBe('unchecked');
  expect(browser.checkReviewPlay).toHaveBeenCalledTimes(1);
}, 60_000);

it('logs a session that cannot be set up, and opens no browser', async () => {
  const { deps, url } = await setup([preview]);
  deps.db
    .insert(schema.allowedUsers)
    .values({ email: 'qa-health-admin@app.example.test', role: 'admin', addedBy: 'u_owner', addedAt: '2026-01-01' })
    .run();
  reviewPlayGate(deps, url, 'u_person');
  await vi.waitFor(() => expect(reviewPlayGate(deps, url, 'u_person').state).toBe('fail'), 10_000);
  expect(deps.lines).toContainEqual(expect.objectContaining({ event: 'review-play-check-setup-failed' }));
  expect(browser.checkReviewPlay).not.toHaveBeenCalled();
});

it('checks nothing without a preview origin', async () => {
  const { deps, url } = await setup([]);
  expect(reviewPlayGate(deps, url, 'u_person').state).toBe('unchecked');
  expect(browser.checkReviewPlay).not.toHaveBeenCalled();
});
