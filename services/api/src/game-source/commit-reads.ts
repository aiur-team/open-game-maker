import {
  CommitPlaceSchema,
  SourceChangeStateSchema,
  type CommitPlace,
  type SourceChangeState,
  type SourceOriginals,
} from '@ogm/contracts';
import { z } from 'zod';

import { commitService } from '../app/commit-service.js';
import { HttpError } from '../app/errors.js';
import type { AppDeps } from '../app/types.js';

/** The whole archive has to be read in this time. */
const SOURCE_MS = 15 * 60_000;
/** The editor waits for it. A first checkout that takes longer goes on, and the next read finds it. */
const CHECKOUT_MS = 60_000;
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

const VisibilitySchema = z.object({ visibility: z.enum(['private', 'public', 'unknown']) });

/** What GitHub says about a repository now; `unknown` also when nobody answers. */
export async function readRepositoryVisibility(deps: AppDeps, owner: string, name: string) {
  const path = `/internal/repositories/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/visibility`;
  const response = await read(deps, path, 'visibility_unavailable', STATE_MS).catch(() => undefined);
  const answer = VisibilitySchema.safeParse(response?.ok ? await response.json().catch(() => null) : null);
  return answer.success ? answer.data.visibility : 'unknown';
}

const CheckoutSchema = z.object({ path: z.string().min(1), commit: z.string() });

/** Where the studio keeps `main` of a game in a repository of its own, brought up to date. */
export async function readStudioCheckout(deps: AppDeps, gameId: string): Promise<string> {
  const path = `/internal/games/${encodeURIComponent(gameId)}/checkout`;
  const response = await read(deps, path, 'checkout_unavailable', CHECKOUT_MS);
  const checkout = CheckoutSchema.safeParse(response.ok ? await response.json().catch(() => null) : null);
  if (!checkout.success) throw new HttpError(503, 'checkout_unavailable');
  return checkout.data.path;
}

/** Whether a commit is on the game's main, and no older than `after`. */
export async function readCommitPlace(
  deps: AppDeps,
  gameId: string,
  sha: string,
  after?: string,
): Promise<CommitPlace> {
  const path = `/internal/games/${encodeURIComponent(gameId)}/commits/${sha}${after ? `?after=${after}` : ''}`;
  const response = await read(deps, path, 'commit_unavailable', STATE_MS);
  const place = CommitPlaceSchema.safeParse(response.ok ? await response.json().catch(() => null) : null);
  if (!place.success) throw new HttpError(503, 'commit_unavailable');
  return place.data;
}

const PlaceSchema = z.object({ place: z.boolean() });

/** Whether a copy of this release has a place on the account: beside the other games, or a repository we may make. */
export async function readCopyPlace(deps: AppDeps, gameId: string, sha: string, owner: string): Promise<boolean> {
  const path = `/internal/games/${encodeURIComponent(gameId)}/copies/${encodeURIComponent(owner)}/${sha}`;
  const response = await read(deps, path, 'copy_place_unavailable', STATE_MS);
  const answer = PlaceSchema.safeParse(response.ok ? await response.json().catch(() => null) : null);
  if (!answer.success) throw new HttpError(503, 'copy_place_unavailable');
  return answer.data.place;
}
