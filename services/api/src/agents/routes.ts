import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';

import {
  AGENT_SIGN_IN_TTL_SEC,
  AgentApproveRequestSchema,
  AgentSignInRequestSchema,
  AgentTokenRequestSchema,
  readAgentUserCode,
  type AgentListResponse,
  type AgentSelfResponse,
  type AgentSignInDetails,
  type AgentSignInResponse,
} from '@ogm/contracts/agents';
import { authorize } from '@ogm/policy';

import { actorFromPrincipal } from '../accounts/actor.js';
import { HttpError } from '../app/errors.js';
import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings, AppDeps } from '../app/types.js';
import { parseBody } from '../app/validate.js';
import { allowedArtifactRequest } from '../artifacts/app-origin.js';
import { provedRecently } from '../auth/agent-proof.js';
import { isQaUser } from '../auth/qa-accounts.js';
import { clientIp, createRateLimiter } from '../auth/rate-limit.js';
import { gameAccesses, playGrants } from '../games/access-batch.js';
import { listGames } from '../games/games.js';
import { invalidateDeviceRoomAccess } from '../rooms/device.js';
import { createGuessLimit } from '../short-codes/guess-limit.js';
import {
  agentsForUser,
  approveSignIn,
  endAgent,
  exchangeDeviceCode,
  liveAgent,
  POLL_INTERVAL_SEC,
  refuseSignIn,
  startSignIn,
  waitingSignIn,
} from './store.js';

export const prefix = '/api/v1';

/** RFC 8628 leaves the length to the server: long enough to read the page, short for a phone left unlocked. */
const FRESH_SIGN_IN_MS = 10 * 60_000;
const STARTS_AN_HOUR = 30;

type Limits = { start: ReturnType<typeof createRateLimiter>; find: ReturnType<typeof createGuessLimit> };
const limits = new WeakMap<AppDeps, Limits>();
const smallBody = bodyLimit({ maxSize: 4 * 1024 });

export function setup(deps: AppDeps): void {
  limits.set(deps, { start: createRateLimiter(STARTS_AN_HOUR), find: createGuessLimit() });
}

/** The user in person: their own session, in the app. An agent never signs in, lists or ends an agent. */
function person(c: Context<ApiBindings>) {
  const principal = requirePrincipal(c, ['user']);
  if (principal.agent) throw new HttpError(403, 'forbidden');
  return principal;
}

/** The waiting sign-in that a code names. Ten wrong codes in an hour stop the guessing. */
function signInOf(c: Context<ApiBindings>, userId: string): AgentSignInDetails {
  const deps = c.get('deps');
  const code = readAgentUserCode(c.req.param('userCode') ?? '');
  const look = () => (code ? waitingSignIn(deps.db, code) : undefined);
  return limits.get(deps)!.find(c, userId, look, new HttpError(404, 'agent_sign_in_not_found'));
}

/** Another site, a game frame included, must not answer for the user. */
function requireApp(c: Context<ApiBindings>): void {
  if (!allowedArtifactRequest(c)) throw new HttpError(403, 'forbidden');
}

function selfOf(c: Context<ApiBindings>): AgentSelfResponse {
  const { db } = c.get('deps');
  const principal = requirePrincipal(c, ['user']);
  const agent = principal.agent && liveAgent(db, principal.agent.id);
  if (!agent) throw new HttpError(404, 'not_an_agent');
  const actor = actorFromPrincipal(principal);
  const accesses = gameAccesses(db, actor.userId);
  const grants = playGrants(db, actor.userId);
  const needs = { play: 'read', edit: 'make', publish: 'publish' } as const;
  return {
    agentId: agent.id,
    displayName: principal.displayName,
    role:
      principal.platformRole === 'admin' || principal.platformRole === 'maintainer'
        ? principal.platformRole
        : principal.capability === 'creator'
          ? 'maker'
          : 'player',
    scopes: agent.scopes,
    expiresAt: agent.expiresAt,
    games: listGames(db, actor, accesses).map((game) => ({
      id: game.id,
      slug: game.slug ?? game.id,
      title: game.title,
      abilities: (['play', 'edit', 'publish'] as const).filter(
        (ability) =>
          agent.scopes.includes(needs[ability]) &&
          authorize(actor, `game.${ability}`, {
            ownerId: game.ownerId,
            visibility: game.visibility,
            releaseState: game.releaseState,
            granted: grants.has(game.id),
            gameAccess: accesses.get(game.id),
          }).ok,
      ),
    })),
  };
}

async function end(c: Context<ApiBindings>, userId: string, agentId: string) {
  const deps = c.get('deps');
  /* An agent that ended already is found too: repeating retries the rooms eviction that an outage interrupted. */
  if (!endAgent(deps.db, userId, agentId)) throw new HttpError(404, 'agent_not_found');
  await invalidateDeviceRoomAccess(deps, userId, agentId);
  return c.body(null, 204);
}

const routes = new Hono<ApiBindings>();
for (const path of ['/agents/*', '/me/agents/*', '/me/agent'])
  routes.use(path, async (c, next) => {
    if (c.get('deps').config.agentSignIn !== true) throw new HttpError(404, 'agent_sign_in_off');
    c.header('cache-control', 'no-store');
    await next();
  });

export default routes
  .post('/agents/sign-ins', smallBody, async (c) => {
    const deps = c.get('deps');
    if (!limits.get(deps)!.start(clientIp(c.req.raw.headers))) throw new HttpError(429, 'rate_limited');
    const { deviceCode, userCode } = startSignIn(deps.db, await parseBody(c, AgentSignInRequestSchema));
    const page = new URL('/connect/agent', deps.config.appOrigin);
    const verificationUri = page.href;
    page.searchParams.set('code', userCode);
    return c.json(
      {
        deviceCode,
        userCode,
        verificationUri,
        verificationUriComplete: page.href,
        expiresIn: AGENT_SIGN_IN_TTL_SEC,
        interval: POLL_INTERVAL_SEC,
      } satisfies AgentSignInResponse,
      201,
    );
  })
  .post('/agents/token', smallBody, async (c) => {
    const { deviceCode } = await parseBody(c, AgentTokenRequestSchema);
    const result = exchangeDeviceCode(c.get('deps').db, deviceCode);
    return 'error' in result ? c.json(result, 400) : c.json(result);
  })
  .get('/agents/sign-ins/:userCode', (c) => c.json(signInOf(c, person(c).userId)))
  .post('/agents/sign-ins/:userCode/approve', smallBody, async (c) => {
    requireApp(c);
    const { db } = c.get('deps');
    const { userId } = person(c);
    // An agent outlives a session, so a QA account never gets one, like a paired device (#2953).
    if (isQaUser(db, userId)) throw new HttpError(403, 'forbidden');
    const { scopes } = await parseBody(c, AgentApproveRequestSchema);
    const signIn = signInOf(c, userId);
    const sessionId = c.get('sessionId');
    if (!sessionId || !provedRecently(db, sessionId, userId, FRESH_SIGN_IN_MS))
      throw new HttpError(401, 'fresh_sign_in_required');
    if (!approveSignIn(db, signIn, userId, scopes)) throw new HttpError(404, 'agent_sign_in_not_found');
    return c.body(null, 204);
  })
  .post('/agents/sign-ins/:userCode/refuse', (c) => {
    requireApp(c);
    const signIn = signInOf(c, person(c).userId);
    if (!refuseSignIn(c.get('deps').db, signIn.userCode)) throw new HttpError(404, 'agent_sign_in_not_found');
    return c.body(null, 204);
  })
  .get('/me/agents', (c) =>
    c.json({ agents: agentsForUser(c.get('deps').db, person(c).userId) } satisfies AgentListResponse),
  )
  .delete('/me/agents/:agentId', (c) => end(c, person(c).userId, c.req.param('agentId')))
  .get('/me/agent', (c) => c.json(selfOf(c)))
  .delete('/me/agent', (c) => {
    const principal = requirePrincipal(c, ['user']);
    if (!principal.agent) throw new HttpError(404, 'not_an_agent');
    return end(c, principal.userId, principal.agent.id);
  });
