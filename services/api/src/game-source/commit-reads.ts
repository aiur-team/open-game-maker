import { SourceChangeStateSchema, type SourceChangeState, type SourceOriginals } from '@ogm/contracts';

import { commitService } from '../app/commit-service.js';
import { HttpError } from '../app/errors.js';
import type { AppDeps } from '../app/types.js';

/** The whole archive has to be read in this time. */
const SOURCE_MS = 15 * 60_000;
const STATE_MS = 60_000;

/** Only the commit service's own words of a refusal go on; anything else of a failure may name the repository. */
async function refusalOf(response: Response, known: Record<string, number>, otherwise: string): Promise<HttpError> {
  const body = (await response.json().catch(() => null)) as { error?: unknown; message?: unknown } | null;
  const code = typeof body?.error === 'string' && Object.hasOwn(known, body.error) ? body.error : undefined;
  if (code === undefined) return new HttpError(503, otherwise);
  const message = typeof body?.message === 'string' ? body.message : undefined;
  return new HttpError(known[code] as 404 | 413 | 503, code, message);
}

async function read(deps: AppDeps, path: string, unavailable: string, timeoutMs: number): Promise<Response> {
  const commit = commitService(deps);
  if (!commit) throw new HttpError(503, unavailable);
  try {
    return await fetch(`${commit.baseUrl}${path}`, {
      headers: { authorization: `Bearer ${commit.token}` },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    throw new HttpError(503, unavailable);
  }
}

export async function readSource(deps: AppDeps, gameId: string, originals: SourceOriginals): Promise<ReadableStream> {
  const path = `/internal/games/${encodeURIComponent(gameId)}/source?originals=${originals}`;
  const response = await read(deps, path, 'source_unavailable', SOURCE_MS);
  if (!response.ok) throw await refusalOf(response, { source_too_large: 413, source_busy: 503 }, 'source_unavailable');
  if (!response.body) throw new HttpError(503, 'source_unavailable');
  return response.body;
}

export async function readChangeState(deps: AppDeps, gameId: string, change: number): Promise<SourceChangeState> {
  const path = `/internal/games/${encodeURIComponent(gameId)}/changes/${change}`;
  const response = await read(deps, path, 'change_unavailable', STATE_MS);
  if (!response.ok) throw await refusalOf(response, { change_not_found: 404 }, 'change_unavailable');
  const state = SourceChangeStateSchema.safeParse(await response.json().catch(() => null));
  if (!state.success) throw new HttpError(503, 'change_unavailable');
  return state.data;
}
