import type { Page } from '@playwright/test';

import { installAuthRoutes } from './auth-routes';
import { mockGamesRoutes } from './games-routes';

/** One line of a task's conversation, as the server sends it. */
export type Line = { id: string; at: string; text: string; kind?: 'step' };

/** Line n, one to three sentences long. */
export const numbered = (n: number): Line => ({
  id: `l${n}`,
  at: new Date(Date.UTC(2026, 11, 18, 10, 0, n)).toISOString(),
  text: `Line ${n}. ${'The jump controls were checked on the smaller phone. '.repeat(1 + (n % 3))}`,
});

/** The running task "Jump task" in Activity; the test answers its conversation itself. */
export async function mockTask(page: Page, detail: Record<string, string> = {}) {
  await page.route('**/api/v1/**', (route) => route.fulfill({ json: {} }));
  await page.route('**/api/v1/jobs?*', (route) => route.fulfill({ json: { jobs: [] } }));
  await page.route('**/api/v1/me/commands**', (route) => route.fulfill({ json: { commands: [], sessions: [] } }));
  await page.route('**/api/v1/me/core-commands', (route) => route.fulfill({ json: { commands: [], targets: [] } }));
  await installAuthRoutes(page, { signedIn: true });
  await mockGamesRoutes(page);
  await page.route('**/api/v1/games/*/tickets/completed', (route) => route.fulfill({ json: { tickets: [] } }));
  await page.route('**/api/v1/games/*/tickets/*/detail?activity=1', (route) =>
    route.fulfill({ json: { title: 'Jump task', status: 'working', media: [], timeline: [], ...detail } }),
  );
  await page.route('**/api/v1/games/*/review-rounds?*', (route) => route.fulfill({ json: { rounds: [] } }));
  await page.route('**/api/v1/games/g_1/workers?activity=1', (route) =>
    route.fulfill({ json: { workers: [{ ticket: '1', title: 'Jump task', state: 'in-progress', percent: 50 }] } }),
  );
  await page.route('**/api/v1/games/*/tickets/*/workflow?activity=1', (route) =>
    route.fulfill({ json: { workflow: null } }),
  );
  await page.route('**/api/v1/games/*/tickets/*/timeline?activity=1', (route) =>
    route.fulfill({ json: { timeline: [] } }),
  );
  await page.route('**/api/v1/games/*/tickets/*/stills?activity=1', (route) =>
    route.fulfill({ json: { stills: [], pending: 0 } }),
  );
}
