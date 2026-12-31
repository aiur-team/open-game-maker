import { homedir } from 'node:os';
import { join } from 'node:path';

import type { GmContext } from './command.js';
import { readEnvFile } from './commands/publish/index.js';
import type { PlayCheckVerdict, PlayRecord } from './qa-play-record.js';

export type PlayCheckSummary = {
  verdict: PlayCheckVerdict;
  build: PlayRecord['build'];
  checks: Omit<PlayRecord, 'build'>[];
};

/**
 * Record a play on the API, which holds a game's prototype review until its build passed on a phone (#2150). Hosts
 * without the internal API skip it. Returns why the API did not record it, if it did not.
 */
export async function recordPlayCheck(ctx: GmContext, summary: PlayCheckSummary): Promise<string | undefined> {
  const envDir = ctx.env?.OGM_ENV_DIR || join(ctx.home ?? homedir(), '.config', 'ogm', 'env');
  const api = readEnvFile(join(envDir, 'api.env'));
  if (!api.OGM_INTERNAL_TOKEN || !api.OGM_API_PORT || !/^\d+$/u.test(api.OGM_API_PORT)) return undefined;
  const { gameId, buildId } = summary.build;
  try {
    const response = await fetch(
      `http://127.0.0.1:${api.OGM_API_PORT}/internal/operator/games/${encodeURIComponent(gameId)}/builds/${encodeURIComponent(buildId)}/play-checks`,
      {
        method: 'POST',
        headers: { 'x-ogm-internal': api.OGM_INTERNAL_TOKEN, 'content-type': 'application/json' },
        body: JSON.stringify(summary),
        redirect: 'error',
        signal: AbortSignal.timeout(20_000),
      },
    );
    if (response.ok) {
      const { review } = (await response.json().catch(() => ({}))) as { review?: { state?: string; reason?: string } };
      if (review?.state === 'waiting')
        ctx.err(`play-check: note: the play is recorded; its review round waits (${review.reason})`);
      return undefined;
    }
    const problem = `the API did not record the play (HTTP ${response.status})`;
    ctx.err(`play-check: ${problem}`);
    return problem;
  } catch (error) {
    const problem = `the API did not record the play (${error instanceof Error ? error.message : String(error)})`;
    ctx.err(`play-check: ${problem}`);
    return problem;
  }
}
