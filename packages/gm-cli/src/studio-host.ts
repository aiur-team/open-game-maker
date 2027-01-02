import { homedir, userInfo } from 'node:os';
import { join } from 'node:path';

import { CommandError, UsageError, type GmContext } from './command.js';
import { readEnvFile } from './commands/publish/index.js';

export type StudioHost = { api: string; token: string };

/** The studio's API as its own host reaches it. */
export function studioHost(ctx: GmContext): StudioHost {
  const envDir = ctx.env?.OGM_ENV_DIR || join(ctx.home ?? homedir(), '.config', 'ogm', 'env');
  const env = readEnvFile(join(envDir, 'api.env'));
  if (!env.OGM_INTERNAL_TOKEN || !env.OGM_API_PORT)
    throw new UsageError(`${envDir}/api.env has no OGM_INTERNAL_TOKEN or OGM_API_PORT`, 'run it on the API host');
  return { api: `http://127.0.0.1:${env.OGM_API_PORT}`, token: env.OGM_INTERNAL_TOKEN };
}

/** Who asks, as the studio's log names them. */
export const whoAsks = (): string => userInfo().username;

const REFUSED: Record<string, string> = {
  build_not_found: 'there is no such build',
  build_released: 'this build is already released',
  build_not_waiting: 'this build waits for nothing: no version would be made of it',
  build_not_held: 'this build is not held',
  build_superseded: 'a newer build took its place, so it can no longer be released',
  input_check_required: 'this build has not passed its input check yet, and stays held',
  input_check_failed: 'this build failed its input check',
};

/** One request about held builds; `by` makes it a change. */
export async function askBuilds<T>({ api, token }: StudioHost, path: string, by?: string): Promise<T> {
  const response = await fetch(`${api}/internal/operator/builds/${path}`, {
    ...(by === undefined ? {} : { method: 'POST', body: JSON.stringify({ by }) }),
    headers: { 'x-ogm-internal': token, 'content-type': 'application/json' },
    redirect: 'error',
    /* Making a version checks its rights and its files first. */
    signal: AbortSignal.timeout(5 * 60_000),
  }).catch((error: Error) => {
    throw new CommandError(`the studio's API does not answer: ${error.message}`);
  });
  const body = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (response.ok) return body;
  throw new CommandError(REFUSED[body.error ?? ''] ?? `the API answered HTTP ${response.status}: ${body.error ?? ''}`);
}
