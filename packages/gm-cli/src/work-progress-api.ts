import { homedir } from 'node:os';

import { UsageError, type GmContext } from './command.js';
import { hostEnv, request } from './commands/publish/index.js';

/** Calls the API's internal progress route with the host's token. */
export async function progressRequest(ctx: GmContext, path: string, body?: unknown, api?: string) {
  const env = hostEnv(ctx, ctx.home ?? homedir());
  if (!env.OGM_INTERNAL_TOKEN) throw new UsageError('no internal token', 'set OGM_INTERNAL_TOKEN in api.env');
  const base = (api ?? (env.OGM_API_PORT ? `http://127.0.0.1:${env.OGM_API_PORT}` : '')).replace(/\/+$/, '');
  if (!base) throw new UsageError('no API port', 'set OGM_API_PORT in api.env or pass --api');
  return request(`${base}/internal/work/progress${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      'x-ogm-internal': env.OGM_INTERNAL_TOKEN,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(20_000),
  });
}

/** The question to add to a note, or nothing when the agent reported lately or the API did not answer. */
export async function progressAsk(ctx: GmContext, repo: string, issue: number): Promise<string> {
  try {
    const result = await progressRequest(ctx, `?${new URLSearchParams({ repo, issue: String(issue) })}`);
    if (result.status !== 200 || (JSON.parse(result.body) as { ask?: unknown }).ask !== true) return '';
  } catch {
    return '';
  }
  return `. Then report your progress: gm work progress ${repo}#${issue} <percent> <reason>`;
}
