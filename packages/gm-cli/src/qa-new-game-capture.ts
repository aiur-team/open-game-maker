import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { GmContext } from './command.js';
import type { NewGameQaApi } from './qa-new-game-api.js';
import type { GitHubRequest } from './qa-new-game-folder-github.js';
import { newGameParents } from './qa-new-game-github.js';
import type { NewGameCaptureResult, NewGameRunServices } from './qa-new-game-run.js';
import { verifyNewGame } from './qa-new-game-verify.js';
import { newGameViewport } from './qa-new-game-viewport.js';
import { withBrowser } from './qa.js';

const VIEWPORTS = [
  { width: 390, height: 844 },
  { width: 844, height: 390 },
] as const;
type CaptureConfig = {
  origin: string;
  cookie: { name: string; value: string };
  repo: string;
  out: string;
  api: NewGameQaApi;
  request: GitHubRequest;
};

/** Release the browser before cleaning the game; release the maker's planning slot before the next orientation. */
export async function captureNewGamePlans(
  ctx: GmContext,
  config: CaptureConfig,
  created: Parameters<NewGameRunServices['capture']>[0],
  cleanCaptured: Parameters<NewGameRunServices['capture']>[1],
): Promise<NewGameCaptureResult[]> {
  const { origin, cookie, repo, out, api, request } = config;
  const rows: NewGameCaptureResult[] = [];
  for (const viewport of VIEWPORTS) {
    const name = `${viewport.width}x${viewport.height}`;
    let parkedPlanPath: string | undefined;
    try {
      const row = await withBrowser(ctx, (browser) =>
        newGameViewport(browser, {
          origin,
          cookie,
          out,
          viewport,
          onCreated: created,
          verify: async (page, gameId, requestId, finishedAt, still, turns) => {
            const plan = await verifyNewGame(
              page,
              gameId,
              requestId,
              repo,
              api,
              (r, id) => newGameParents(r, id, request),
              request,
              finishedAt,
              still,
              turns,
            );
            const path = join(out, `${name}-parked-plan.json`);
            writeFileSync(path, `${JSON.stringify(plan, null, 2)}\n`, { mode: 0o600 });
            parkedPlanPath = path;
          },
          cleanup: async () => undefined,
        }),
      );
      if (row.ok && !parkedPlanPath) {
        row.ok = false;
        row.failures.push('parked plan receipt is missing');
      }
      rows.push({ ...row, ...(parkedPlanPath ? { parkedPlan: parkedPlanPath } : {}) });
    } catch (error) {
      rows.push({
        viewport: name,
        ok: false,
        failures: [error instanceof Error ? error.message.split('\n')[0]! : 'browser setup failed'],
        stills: [],
        mp4: null,
      });
    }
    if (!(await cleanCaptured())) break;
  }
  return rows;
}
