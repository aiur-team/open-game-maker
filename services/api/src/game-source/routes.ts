import {
  CHANGE_REFUSED,
  MAIN_MOVED,
  MAX_CHANGE_REQUEST_BYTES,
  SourceChangeRequestSchema,
  type CommitResult,
  type SourceChangeResponse,
} from '@ogm/contracts';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';

import { HttpError } from '../app/errors.js';
import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings } from '../app/types.js';
import { parseBody } from '../app/validate.js';
import { sourceOriginals } from '../asset-originals/policy.js';
import { requireOwnCopy } from '../forks/own-copy.js';
import { authorizedCreatorReviewGame } from '../games/authorize.js';
import { fileGrantFlag } from '../games/file-grants.js';
import { CommitUnavailable, HttpCommitClient } from '../releases/commit-client.js';
import { readChangeState, readSource } from './commit-reads.js';

export const prefix = '/api/v1';

function accepted(result: CommitResult, base: string): SourceChangeResponse {
  if (result.ok) {
    const { sha: commit, change, ticket } = result;
    if (change === undefined || ticket === undefined) throw new HttpError(503, 'change_unavailable');
    return { change, commit, ticket };
  }
  const { reasons } = result.verdict;
  if (result.moved) throw new HttpError(409, MAIN_MOVED, reasons[0]?.detail, { base, ...result.moved });
  if (reasons.some(({ detail }) => detail === 'github rate limited')) throw new HttpError(503, 'change_unavailable');
  throw new HttpError(422, CHANGE_REFUSED, undefined, { reasons });
}

/*
 * A game's source for whoever may edit the game, and their changes back (#4695). An agent has the rights of its owner.
 * Only the commit service talks to GitHub: no repository, address or credential of it is in any answer here.
 */
const routes = new Hono<ApiBindings>()
  .get('/games/:gameId/source', async (c) => {
    const game = authorizedCreatorReviewGame(c);
    /* Nobody would read the archive, and it holds one of few places until it is read. */
    if (c.req.method === 'HEAD') return c.body(null, 200);
    const deps = c.get('deps');
    const archive = await readSource(deps, game.id, sourceOriginals(c.get('principal')));
    return c.body(archive, 200, { 'content-type': 'application/gzip', 'cache-control': 'private, no-store' });
  })
  .post(
    '/games/:gameId/changes',
    bodyLimit({
      maxSize: MAX_CHANGE_REQUEST_BYTES,
      onError: (c) => c.json({ error: 'change_too_large' }, 413),
    }),
    async (c) => {
      const game = authorizedCreatorReviewGame(c);
      const deps = c.get('deps');
      const change = await parseBody(c, SourceChangeRequestSchema);
      const principal = requirePrincipal(c, ['user']);
      const client = new HttpCommitClient(deps.config.commitInternalUrl, deps.config.commitServiceToken);
      /* One that was handed in before can still be put right. */
      if (change.change === undefined) await requireOwnCopy(deps, client, game, principal);
      const result = await client
        .execute({ kind: 'submit_change', gameId: game.id, ...change, ...fileGrantFlag(deps, game.id) })
        .catch((error: unknown) => {
          if (error instanceof CommitUnavailable) throw new HttpError(503, 'change_unavailable');
          throw error;
        });
      const response = accepted(result, change.base);
      deps.log({
        ...{ event: 'change-submitted', gameId: game.id, change: response.change },
        ...{ userId: principal.userId, agentId: principal.agent?.id },
      });
      return c.json(response, 201);
    },
  )
  .get('/games/:gameId/changes/:change', async (c) => {
    const game = authorizedCreatorReviewGame(c);
    const change = c.req.param('change');
    if (!/^[1-9]\d{0,9}$/u.test(change)) throw new HttpError(404, 'change_not_found');
    c.header('cache-control', 'private, no-store');
    return c.json(await readChangeState(c.get('deps'), game.id, Number(change)));
  });

export default routes;
