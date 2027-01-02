import type { Page } from '@playwright/test';
import { linkedRoundTask } from './task-fixtures';

export const reviewGameId = 'g_8f1c2a4e-5b6d-4c7e-9f00-1a2b3c4d5e6f';

function menuTasks(gameId: string | undefined, origin: string) {
  return {
    tasks: gameId
      ? [
          linkedRoundTask({
            gameId,
            title: 'Goblin Cellar',
            commandNumber: 16,
            origin,
            round: { id: 'round-16', ticket: '16', question: 'Liquid orbs, round 4', postedAt: '2026-11-13T00:00:00Z' },
          }),
        ]
      : [],
    incomplete: false,
  };
}

const workers = [
  {
    ticket: '969',
    title: 'Dusk and torch',
    percent: 80,
    etaSeconds: null,
    state: 'in-progress',
    last: 'Warmer torch or cooler dusk?',
  },
  {
    ticket: '41',
    title: 'Forest road',
    percent: 55,
    etaSeconds: null,
    state: 'in-progress',
    last: 'Placing tree clusters from the forests',
  },
  {
    ticket: '22',
    title: 'First half playable',
    percent: 64,
    etaSeconds: null,
    state: 'in-progress',
    last: 'Wiring the boss door',
  },
  { ticket: '16', title: 'UI kit with liquid orbs', percent: null, etaSeconds: null, state: 'human-review' },
];

/** The game's tickets, a review ready with a still, a decision waiting on #969, and Energy readings. */
export async function installMenuData(page: Page, taskGameId?: string) {
  const gameId = taskGameId ?? 'game';
  await page.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.slice('/api/v1'.length).replace(`/games/${gameId}`, '/games/game');
    const json = (body: unknown) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(body),
        headers: { 'x-ogm-user-id': 'u1', 'x-ogm-capability': 'creator', 'x-ogm-platform-role': 'none' },
      });
    if (path === '/games' && route.request().method() === 'GET')
      return json({ games: [{ id: gameId, title: 'Goblin Cellar', ownerId: 'u1', live: true }] });
    if (path === '/games/game' && route.request().method() === 'GET')
      return json({
        id: gameId,
        ownerId: 'u1',
        title: 'Goblin Cellar',
        visibility: 'private',
        canEdit: true,
        repoVisibility: 'private',
      });
    if (path === '/games/game/workers') return json({ workers });
    if (path === '/games/game/branches')
      return json({
        branches: [{ id: 'main', name: 'main', status: 'active', version: '3', latestBuildId: 'b_3' }],
      });
    if (path === '/games/game/builds') return json({ builds: [{ id: 'b_3', branchId: 'main', status: 'tested' }] });
    if (path === '/games/game/releases') return json({ releases: [] });
    if (path === '/games/game/forks')
      return json({
        forkedFrom: null,
        forkReleaseId: 'rel_1',
        canOffer: false,
        offers: [
          {
            id: 'offer_1',
            title: 'Chain counter sound',
            from: { id: 'g_night', title: 'Goblin Cellar Night' },
            creatorName: 'Ada',
          },
        ],
        forks: [
          { id: 'g_night', title: 'Goblin Cellar Night', creatorName: 'Ada', published: true },
          { id: 'g_mine', title: 'Goblin Cellar Zen', creatorName: 'Kit', published: false },
        ],
      });
    if (path === '/games/game/fork-check') return json({ state: 'ready', refusal: null });
    if (path === '/games/game/review-rounds')
      return json({
        rounds: [
          {
            id: 'round-16',
            ticket: '16',
            question: 'Liquid orbs, round 4',
            media: [{ kind: 'still', url: `${url.origin}/proto/art/town.png` }],
          },
        ],
      });
    if (path === '/games/game/previews') return json({ previews: [] });
    if (path === '/me/tasks') return json(menuTasks(taskGameId, url.origin));
    if (path.startsWith('/me/commands')) return json({ commands: [], question_sessions: [] });
    if (path === '/energy')
      return json({
        level: 'healthy',
        preference: 'balanced',
        windows: [],
        services: [],
        sources: [
          {
            id: 'claude:week',
            label: 'Claude',
            usedPercent: 62,
            resetsAt: new Date(Date.now() + 2 * 86_400_000).toISOString(),
            basis: 'reported',
            observedAt: null,
            stale: false,
          },
          {
            id: 'codex:primary',
            label: 'Codex',
            usedPercent: 91,
            resetsAt: new Date(Date.now() + 9 * 86_400_000).toISOString(),
            basis: 'reported',
            observedAt: null,
            stale: false,
          },
        ],
      });
    return route.fallback();
  });
}
