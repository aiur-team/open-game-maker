import type { Principal } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import type { Context, MiddlewareHandler } from 'hono';

import { isGameplayRequest } from '../gameplay/policy.js';
import { allowHeaders } from './browser-cors.js';
import { HttpError } from './errors.js';
import { resolvePrincipal } from './principal.js';
import { neverPassedOn } from './roles.js';
import { signStatement, STATEMENT_HEADER } from './studio-statement.js';
import type { ApiBindings, AppDeps } from './types.js';

// Prod's side of #4734: what only the studio serves goes there for makers and administrators, with a statement of who asks.

const ANSWER_MS = 5_000;
const METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE']);
// What the app sends, less what is prod's own: the token and the session's id.
const passedHeaders = [
  ...allowHeaders.filter((name) => name !== 'authorization' && name !== 'x-ogm-expected-session-id'),
  'content-length',
];
// A cookie of the studio would sign the browser in there; the rest describe the connection between the two servers.
const droppedHeaders = ['set-cookie', 'connection', 'keep-alive', 'transfer-encoding'];

type User = Extract<Principal, { kind: 'user' }>;
const makesGames = (principal: Principal | null): principal is User =>
  principal?.kind === 'user' && principal.capability === 'creator' && principal.platformRole !== 'qa';

export const passesToStudio = ({ production, studioApiUrl, promotionToken }: AppDeps['config']): boolean =>
  production === true && !!studioApiUrl && !!promotionToken;

/** Prod: the studio answers this request, for a person who may make games. Anybody else gets prod's own answer. */
export const passToStudio: MiddlewareHandler<ApiBindings> = async (c, next) => {
  const { config } = c.get('deps');
  const principal = c.get('principal');
  if (
    !passesToStudio(config) ||
    !METHODS.has(c.req.method) ||
    neverPassedOn.some((prefix) => c.req.path.startsWith(prefix)) ||
    !makesGames(principal) ||
    // Signed in here with a session: no agent, no paired device.
    principal.agent ||
    !c.get('sessionId') ||
    // The studio cannot see where a request came from, and a game may not use what makers use.
    isGameplayRequest(c)
  )
    return next();
  return askStudio(c, principal);
};

/**
 * Prod: a game that only the studio has, one without a version for players yet, is the studio's to answer for. A game
 * that prod has never waits for the studio.
 */
export const passUnknownGame: MiddlewareHandler<ApiBindings> = async (c, next) => {
  const id = c.req.param('gameId') ?? '';
  const { db, config } = c.get('deps');
  const here = () => db.select({ id: schema.games.id }).from(schema.games).where(eq(schema.games.id, id)).get();
  return !passesToStudio(config) || !id.startsWith('g_') || here() ? next() : passToStudio(c, next);
};

const unavailable = () =>
  new HttpError(503, 'studio_unavailable', 'Editing is not available right now. Try again in a moment.');

async function askStudio(c: Context<ApiBindings>, principal: User): Promise<Response> {
  const deps = c.get('deps');
  const { method } = c.req;
  const { pathname, search } = new URL(c.req.url);
  const reads = method === 'GET' || method === 'HEAD';
  const headers = new Headers({ 'x-request-id': c.get('requestId'), 'accept-encoding': 'identity' });
  for (const name of passedHeaders) {
    const value = c.req.header(name);
    if (value !== undefined) headers.set(name, value);
  }
  // A change may take long, and one that is cut off may have happened. So the studio is asked for a sign of life first.
  if (!reads) (await answered(new URL('/healthz', deps.config.studioApiUrl), {})).body?.cancel().catch(() => {});
  headers.set(
    STATEMENT_HEADER,
    signStatement(deps.config.promotionToken!, {
      sub: principal.userId,
      role: principal.platformRole,
      fresh: c.get('agentAuthenticated'),
      method,
      target: pathname + search,
    }),
  );
  const target = new URL(deps.config.studioApiUrl!);
  target.pathname = pathname;
  target.search = search;
  const response = await answered(
    target,
    { method, headers, ...(reads ? {} : { body: c.req.raw.body, duplex: 'half' }) },
    reads,
  );
  // Another server at that address, or a studio that does not take the statement: its accounts may be older than prod's.
  const refused = response.status === 401 && (await errorCode(response)) === 'unauthenticated';
  if (refused || response.headers.get('x-request-id') !== c.get('requestId')) {
    void response.body?.cancel().catch(() => {});
    deps.log({ event: 'studio_refused', status: response.status, requestId: c.get('requestId') });
    throw unavailable();
  }
  const answer = new Response(response.body, response);
  for (const name of droppedHeaders) answer.headers.delete(name);
  // `fetch` has unpacked it, so its length is another one too.
  if (answer.headers.has('content-encoding'))
    for (const name of ['content-encoding', 'content-length']) answer.headers.delete(name);
  for (const name of [...answer.headers.keys()]) if (name.startsWith('access-control-')) answer.headers.delete(name);
  if (answer.body && answer.headers.get('content-type')?.startsWith('text/event-stream'))
    return endWithRight(deps, principal.userId, new Headers(c.req.raw.headers), answer);
  return answer;
}

const errorCode = async (response: Response): Promise<unknown> =>
  (
    (await response
      .clone()
      .json()
      .catch(() => null)) as { error?: unknown } | null
  )?.error;

/** The studio's answer as soon as it begins; what follows may take its time. */
async function answered(target: URL, init: RequestInit, soon = true): Promise<Response> {
  const late = new AbortController();
  const timer = soon ? setTimeout(() => late.abort(), ANSWER_MS) : undefined;
  try {
    return await fetch(target, { ...init, redirect: 'manual', signal: late.signal });
  } catch {
    throw unavailable();
  } finally {
    clearTimeout(timer);
  }
}

/** A stream outlives the check at its start, so each part asks again whether this session still may see it. */
function endWithRight(deps: AppDeps, userId: string, headers: Headers, response: Response): Response {
  const body = response.body!.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      async transform(chunk, controller) {
        const principal = await resolvePrincipal(deps, headers, true).catch(() => null);
        if (makesGames(principal) && principal.userId === userId) controller.enqueue(chunk);
        else controller.terminate();
      },
    }),
  );
  return new Response(body, response);
}
