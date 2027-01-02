import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { AiurHttpError, type AiurBuildActivityClient, type BuildActivityRead } from '@ogm/aiur-client';

import type { ApiBindings } from '../app/types.js';
import { HttpError } from '../app/errors.js';
import { requirePrincipal } from '../app/principal.js';
import { authorizedReviewGame } from '../games/authorize.js';
import { isOwner } from '../games/games.js';
import { isReviewAdmin } from '../games/review-admin.js';
import { gameBuildOrderTickets } from '../build-order/scope.js';

// The server side of @aiur/build-activity (docs/plans/aiur-activity-2598.md): OGM decides which tickets belong to the
// game, and the Aiur grant never leaves this process.
export const prefix = '/api/v1';
const routes = new Hono<ApiBindings>();

// Aiur refuses a larger grant. Its token also names every member and travels in one request header, which Aiur's server
// caps at 10,000 bytes, so the qualified names are capped well under that.
const MAX_MEMBERS = 500;
const MAX_MEMBER_BYTES = 6_000;

const Member = z.object({
  identity: z.object({ repository: z.string(), id: z.string(), kind: z.literal('ticket') }),
  dependencies: z.array(z.string()),
  unblocks: z.array(z.string()),
});
const Members = z.array(Member);
// Each document's repository, members and their relations. Aiur filters everything else to the same grant.
const Named = {
  snapshot: z
    .object({
      contract: z.literal('aiur.build_activity'),
      contract_version: z.literal(1),
      repository: z.string(),
      sections: z.strictObject({ now: Members, plan: Members, nq: Members, hist: Members }),
    })
    .transform(({ repository, sections }) => ({ repository, members: Object.values(sections).flat() })),
  history: z.object({ rows: Members }).transform(({ rows }) => ({ repository: undefined, members: rows })),
  'build-order': z
    .object({
      contract: z.literal('aiur.build_order'),
      contract_version: z.literal(1),
      repository: z.string(),
      tickets: z.array(z.object({ activity_identity: Member.shape.identity })),
    })
    .transform(({ repository, tickets }) => ({
      repository,
      members: tickets.map((t) => ({ identity: t.activity_identity, dependencies: [], unblocks: [] })),
    })),
};

function emptyDocument(resource: BuildActivityRead['resource'], repository: string) {
  if (resource === 'build-order')
    return { contract: 'aiur.build_order', contract_version: 1, repository, tickets: [], features: [] };
  if (resource === 'history') throw new HttpError(409, 'resync_required');
  return {
    contract: 'aiur.build_activity',
    contract_version: 1,
    version: 'empty',
    repository,
    observed_at: null,
    sections: { now: [], plan: [], nq: [], hist: [] },
    lanes: [],
    features: [],
    history: { total: 0, next_cursor: null },
  };
}

// Aiur already filters to the grant. Check again so another game's ticket never reaches the browser.
function requireScope(
  resource: BuildActivityRead['resource'],
  body: unknown,
  repository: string,
  allowed: Set<string>,
): void {
  const named = Named[resource].safeParse(body);
  const ours = (name: string) => name.toLowerCase() === repository;
  if (
    !named.success ||
    (named.data.repository !== undefined && !ours(named.data.repository)) ||
    named.data.members.some(
      ({ identity, dependencies, unblocks }) =>
        !ours(identity.repository) || [identity.id, ...dependencies, ...unblocks].some((id) => !allowed.has(id)),
    )
  )
    throw new HttpError(503, 'build_activity_unavailable');
}

// Newest first, so a game past the grant limits keeps its current work.
function grantMembers(repository: string, tickets: { ticket: string }[]) {
  let bytes = 0;
  return [...new Set(tickets.map((ticket) => ticket.ticket))]
    .sort((a, b) => Number(b) - Number(a))
    .slice(0, MAX_MEMBERS)
    .filter((id) => (bytes += `"${repository}#${id}",`.length) <= MAX_MEMBER_BYTES);
}

async function read(c: Context<ApiBindings>, request: BuildActivityRead) {
  const principal = requirePrincipal(c, ['user']);
  if (principal.capability !== 'creator' || principal.platformRole === 'qa') throw new HttpError(403, 'forbidden');
  const game = authorizedReviewGame(c);
  const deps = c.get('deps');
  if (!isOwner(deps.db, game, principal.userId) && !isReviewAdmin(deps, principal))
    throw new HttpError(403, 'forbidden');
  c.header('Cache-Control', 'no-store');
  const tickets = await gameBuildOrderTickets(deps, game);
  const repository = `${game.githubOwner}/${game.githubRepo}`.toLowerCase();
  const members = grantMembers(repository, tickets);
  if (members.length === 0) return c.json(emptyDocument(request.resource, repository));
  const client = (await deps.aiurClientForGame(game.id)) as Partial<AiurBuildActivityClient>;
  if (!client.buildActivity) throw new HttpError(503, 'build_activity_unavailable');
  const body = await client
    .buildActivity(
      principal.userId,
      { repository, members },
      request,
      AbortSignal.any([c.req.raw.signal, AbortSignal.timeout(15_000)]),
    )
    .catch((error: unknown) => {
      // The package restarts from the snapshot on this code.
      if (error instanceof AiurHttpError && error.code === 'resync_required')
        throw new HttpError(409, 'resync_required');
      if (error instanceof AiurHttpError && error.code === 'invalid_cursor') throw new HttpError(422, 'invalid_cursor');
      throw new HttpError(503, 'build_activity_unavailable');
    });
  requireScope(request.resource, body, repository, new Set(members));
  return c.json(body as object);
}

function pageLimit(value: string | undefined) {
  if (value === undefined) return {};
  if (!/^(?:[1-9][0-9]?|100)$/u.test(value)) throw new HttpError(422, 'invalid_request');
  return { limit: value };
}

routes.get('/games/:gameId/build-activity/snapshot', (c) =>
  read(c, { resource: 'snapshot', ...pageLimit(c.req.query('limit')) }),
);

routes.get('/games/:gameId/build-activity/history', (c) => {
  const cursor = c.req.query('cursor');
  if (!cursor || cursor.length > 2048) throw new HttpError(422, 'invalid_cursor');
  return read(c, { resource: 'history', cursor, ...pageLimit(c.req.query('limit')) });
});

routes.get('/games/:gameId/build-activity/build-order', (c) => {
  const root = c.req.query('root');
  if (root !== undefined && !/^[1-9][0-9]{0,9}$/u.test(root)) throw new HttpError(422, 'invalid_request');
  return read(c, { resource: 'build-order', ...(root ? { root } : {}) });
});

export default routes;
