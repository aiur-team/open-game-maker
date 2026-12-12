import { EventEmitter } from 'node:events';
import { schema } from '@ogm/db';
import { afterEach, expect, it, vi } from 'vitest';
import { asUser, installUsers, makeApp, makeDeps, seedAccounts, type TestUser } from './helpers.js';

const launchWebkit = vi.hoisted(() => vi.fn());
vi.mock('../../../packages/gm-verify/src/browser.js', () => ({ launchWebkit }));
vi.mock('../../../packages/gm-verify/src/browser-scope.js', () => ({ pageExceededMemory: async () => false }));
import { checkReviewPlay } from '../../../packages/gm-verify/src/review-play.js';

const owner: TestUser = {
  kind: 'user',
  userId: 'owner',
  displayName: 'Owner',
  email: 'owner@example.test',
  capability: 'creator',
  platformRole: 'none',
};
const qa: TestUser = {
  kind: 'user',
  userId: 'qa',
  displayName: 'QA',
  email: 'qa@example.test',
  capability: 'creator',
  platformRole: 'qa',
};
const player: TestUser = {
  kind: 'user',
  userId: 'player',
  displayName: 'Player',
  email: 'player@example.test',
  capability: 'player',
  platformRole: 'none',
};

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

it('reports a real coming-soon denial but accepts the read-only QA account on the same play path', async () => {
  const deps = makeDeps();
  installUsers(deps, [owner, qa, player]);
  seedAccounts(deps, [owner, qa, player]);
  deps.db
    .insert(schema.games)
    .values({
      id: 'game-soon',
      ownerId: owner.userId,
      title: 'Soon',
      slug: 'soon',
      visibility: 'listed',
      releaseState: 'coming_soon',
      repoVisibility: 'private',
      createdAt: '2026-01-01T00:00:00.000Z',
    })
    .run();
  const { app } = await makeApp(deps);
  const url = 'https://app.example.test/play/soon?build=build1';
  const responses: number[] = [];
  const browser = Object.assign(new EventEmitter(), {
    newContext: vi.fn(async ({ storageState }: { storageState: string }) => {
      const user = storageState === 'qa.json' ? qa : player;
      let allowed = false;
      const page = Object.assign(new EventEmitter(), {
        goto: async () => {
          const response = await app.request('/api/v1/games/resolve/soon', { headers: asUser(user.userId) });
          responses.push(response.status);
          allowed = response.ok;
          page.emit('response', {
            url: () => 'https://app.example.test/api/v1/games/resolve/soon',
            request: () => ({ method: () => 'GET' }),
            status: () => response.status,
            json: () => response.clone().json(),
          });
          return { ok: () => true };
        },
        frames: () => [],
        evaluate: async () => ({ seen: allowed, connected: allowed }),
        locator: () => ({ count: async () => 0 }),
      });
      return {
        request: {
          get: async () => {
            const response = await app.request('/api/v1/me', { headers: asUser(user.userId) });
            return { status: () => response.status, ok: () => response.ok, json: () => response.json() };
          },
        },
        addInitScript: vi.fn(),
        newPage: async () => page,
        close: async () => {},
      };
    }),
    close: async () => {},
  });
  launchWebkit.mockResolvedValue(browser);
  vi.useFakeTimers();
  let pending = checkReviewPlay(url, 'player.json');
  await vi.advanceTimersByTimeAsync(31_000);
  expect(await pending).toMatchObject({ verdict: 'fail', failure: 'coming_soon' });
  pending = checkReviewPlay(url, 'qa.json', undefined, { requireQa: true });
  await vi.advanceTimersByTimeAsync(61_000);
  expect(await pending).toMatchObject({ verdict: 'pass', sessionRole: 'qa', browser: 'webkit' });
  expect(responses).toEqual([403, 200]);
  expect(deps.db.select().from(schema.games).get()?.releaseState).toBe('coming_soon');
}, 30_000);
