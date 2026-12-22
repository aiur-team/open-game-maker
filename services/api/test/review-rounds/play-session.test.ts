import { beforeEach, expect, it, vi } from 'vitest';
import { schema } from '@ogm/db';
import { ensureMainBranch } from '../../src/design/store.js';
import { reviewPlayGate } from '../../src/review-rounds/play-gate.js';
import { GAME, seedDesignGame } from '../design-decisions/fixtures.js';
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
  await settled(deps, url, 'unchecked');
  expect(deps.lines).toContainEqual(expect.objectContaining({ event: 'review-play-check-setup-failed' }));
  expect(browser.checkReviewPlay).not.toHaveBeenCalled();
});

/** The same database behind an API that just started, so nothing is left in memory. */
async function restart(deps: ReturnType<typeof makeDeps>) {
  const started = { ...deps, config: { ...deps.config } };
  await makeApp(started);
  started.config.previewOrigins = [preview];
  return started;
}

async function settled(deps: ReturnType<typeof makeDeps>, url: string, state: 'pass' | 'fail' | 'unchecked') {
  expect(reviewPlayGate(deps, url, 'u_person').state).toBe('checking');
  await vi.waitFor(() => expect(reviewPlayGate(deps, url, 'u_person').state).toBe(state), 10_000);
}

it('keeps a pass across a restart, for exactly the build that passed', async () => {
  const { deps, url } = await setup([preview]);
  await settled(deps, url, 'pass');
  const restarted = await restart(deps);
  expect(reviewPlayGate(restarted, url, 'u_person')).toEqual({ state: 'pass' });
  expect(reviewPlayGate(restarted, `${url}&scenario=yard`, 'u_person').state).toBe('checking');
  expect(reviewPlayGate(restarted, url.replace('build_1', 'build_2'), 'u_person').state).toBe('checking');
  await vi.waitFor(() => expect(browser.checkReviewPlay).toHaveBeenCalledTimes(3), 10_000);
  const opened = browser.checkReviewPlay.mock.calls.map(([link]) => link as string);
  expect(opened).toEqual([
    `${preview}${path}`,
    `${preview}${path}&scenario=yard`,
    `${preview}${path.replace('build_1', 'build_2')}`,
  ]);
}, 60_000);

it('keeps the live generation a pass belongs to', async () => {
  const { deps } = await setup([preview]);
  const generation = '11111111-1111-1111-1111-111111111111';
  const url = new URL(`/live/demo/42?generation=${generation}`, deps.config.appOrigin).href;
  const passes = browser.checkReviewPlay.getMockImplementation()!;
  browser.checkReviewPlay.mockImplementation(async (...args: unknown[]) => ({
    ...(await passes(...args)),
    generation,
  }));
  await settled(deps, url, 'pass');
  expect(reviewPlayGate(await restart(deps), url, 'u_person')).toEqual({ state: 'pass', generation });
  expect(browser.checkReviewPlay).toHaveBeenCalledTimes(1);
}, 60_000);

it.each([
  ['a failed check', { verdict: 'fail', reason: 'WebKit tab crash' }],
  ['a pass that stopped early', { durationMs: 59_999 }],
  ['a pass at another size', { viewport: { width: 844, height: 390, deviceScaleFactor: 3, hasTouch: true } }],
])(
  'checks again after a restart when the last result was %s',
  async (_name, result) => {
    const { deps, url } = await setup([preview]);
    const passes = browser.checkReviewPlay.getMockImplementation()!;
    browser.checkReviewPlay.mockImplementationOnce(async (...args: unknown[]) => ({
      ...(await passes(...args)),
      ...result,
    }));
    await settled(deps, url, 'fail');
    await settled(await restart(deps), url, 'pass');
    expect(browser.checkReviewPlay).toHaveBeenCalledTimes(2);
  },
  60_000,
);

it('checks an editor link again after a restart once the design it opens has changed', async () => {
  const { deps } = await setup([preview]);
  seedDesignGame(deps);
  const branch = ensureMainBranch(deps.sqlite, GAME);
  const link = (path: string) => new URL(`/g/${GAME}${path}`, deps.config.appOrigin).href;
  const editor = link('?mode=edit&build=build_1');
  const slice = link('/play?build=build_1&scenario=yard');
  await settled(deps, editor, 'pass');
  await settled(deps, slice, 'pass');
  expect(reviewPlayGate(await restart(deps), editor, 'u_person').state).toBe('pass');

  deps.sqlite.prepare('UPDATE branches SET head_rev = head_rev + 1 WHERE id = ?').run(branch.id);
  const restarted = await restart(deps);
  expect(reviewPlayGate(restarted, slice, 'u_person').state).toBe('pass');
  await settled(restarted, editor, 'pass');
  expect(browser.checkReviewPlay).toHaveBeenCalledTimes(3);
}, 60_000);

it('checks again after a restart what passed an earlier version of the check', async () => {
  const { deps, url } = await setup([preview]);
  await settled(deps, url, 'pass');
  deps.sqlite
    .prepare("UPDATE app_meta SET value = json_remove(value, '$.check') WHERE key LIKE 'review:play-check:%'")
    .run();
  await settled(await restart(deps), url, 'pass');
  expect(browser.checkReviewPlay).toHaveBeenCalledTimes(2);
}, 60_000);

it('checks a link that names no build again after a restart', async () => {
  const { deps } = await setup([preview]);
  const url = new URL('/g/g_1/play', deps.config.appOrigin).href;
  await settled(deps, url, 'pass');
  await settled(await restart(deps), url, 'pass');
  expect(browser.checkReviewPlay).toHaveBeenCalledTimes(2);
}, 60_000);

it('checks nothing without a preview origin', async () => {
  const { deps, url } = await setup([]);
  expect(reviewPlayGate(deps, url, 'u_person').state).toBe('unchecked');
  expect(browser.checkReviewPlay).not.toHaveBeenCalled();
});
