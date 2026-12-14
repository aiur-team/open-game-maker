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
  expect(reviewPlayGate(deps, url, 'u_person').state).toBe('checking');
  await vi.waitFor(() => expect(reviewPlayGate(deps, url, 'u_person').state).toBe('pass'), 10_000);

  const [opened, storageState, cookie] = browser.checkReviewPlay.mock.calls[0]!;
  expect(opened).toBe(`${preview}${path}`);
  expect(storageState).toBeUndefined();
  const me = await app.request('/api/v1/me', { headers: { cookie: cookie as string } });
  const account = (await me.json()) as { user: { id: string }; platformRole: string };
  expect(account.platformRole).toBe('admin');
  // The editor's review and preview routes refuse a session without agent proof.
  const agentRoute = await app.request('/api/v1/jobs', { headers: { cookie: cookie as string } });
  expect([401, 403]).not.toContain(agentRoute.status);
  expect(deps.db.select().from(schema.user).all()).toEqual([
    expect.objectContaining({ id: account.user.id, email: 'qa-health-admin@app.example.test' }),
  ]);

  // The check's own browser asks about other review links; that must not queue more checks.
  const other = url.replace('build_1', 'build_2');
  expect(reviewPlayGate(deps, other, account.user.id).state).toBe('unchecked');
  expect(browser.checkReviewPlay).toHaveBeenCalledTimes(1);

  // One held session serves later checks.
  reviewPlayGate(deps, other, 'u_person');
  await vi.waitFor(() => expect(browser.checkReviewPlay).toHaveBeenCalledTimes(2), 10_000);
  expect(browser.checkReviewPlay.mock.calls[1]![2]).toBe(cookie);
}, 60_000);

it('checks nothing without a preview origin', async () => {
  const { deps, url } = await setup([]);
  expect(reviewPlayGate(deps, url, 'u_person').state).toBe('unchecked');
  expect(browser.checkReviewPlay).not.toHaveBeenCalled();
});
