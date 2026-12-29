import {
  CHANGE_REFUSED,
  MAIN_MOVED,
  MAX_CHANGE_REQUEST_BYTES,
  PublishChangeRequestSchema,
  SourceChangeRequestSchema,
  type CommitResult,
  type SourceChangeResponse,
} from '@ogm/contracts';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';

import { HttpError } from '../app/errors.js';
import type { ApiBindings } from '../app/types.js';
import { parseBody } from '../app/validate.js';
import { sourceOriginals } from '../asset-originals/policy.js';
import { authorizedCreatorReviewGame, authorizedGameById } from '../games/authorize.js';
import { fileGrantFlag } from '../games/file-grants.js';
import { CommitUnavailable, HttpCommitClient } from '../releases/commit-client.js';
import { changeRecord, changeWork, refusedBuild, requestPreview } from './change-builds.js';
import { readChangeState, readSource } from './commit-reads.js';
import { markOutsideCode, unmarkOutsideCode } from './outside-code.js';
import { readPicture } from './pictures.js';
import { publishChange } from './publish-change.js';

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

function changeOf(c: Context<ApiBindings>): number {
  const change = c.req.param('change') ?? '';
  if (!/^[1-9]\d{0,9}$/u.test(change)) throw new HttpError(404, 'change_not_found');
  return Number(change);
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
      const first = markOutsideCode(deps, game.id);
      const client = new HttpCommitClient(deps.config.commitInternalUrl, deps.config.commitServiceToken);
      const result = await client
        .execute({ kind: 'submit_change', gameId: game.id, ...change, ...fileGrantFlag(deps, game.id) })
        .catch((error: unknown) => {
          if (error instanceof CommitUnavailable) throw new HttpError(503, 'change_unavailable');
          throw error;
        });
      if (!result.ok && first) unmarkOutsideCode(deps, game.id);
      const response = accepted(result, change.base);
      requestPreview(deps, { gameId: game.id, ...response });
      const principal = c.get('principal');
      deps.log({
        ...{ event: 'change-submitted', gameId: game.id, change: response.change },
        ...(principal.kind === 'user' ? { userId: principal.userId, agentId: principal.agent?.id } : {}),
      });
      return c.json(response, 201);
    },
  )
  .get('/games/:gameId/changes/:change', async (c) => {
    const game = authorizedCreatorReviewGame(c);
    const deps = c.get('deps');
    const change = changeOf(c);
    c.header('cache-control', 'private, no-store');
    const state = await readChangeState(deps, game.id, change);
    /* Handed in before the studio kept a record of its changes. */
    markOutsideCode(deps, game.id);
    return c.json({ ...state, ...changeWork(deps, game, changeRecord(deps, game.id, change)) });
  })
  .post('/games/:gameId/changes/:change/publish', async (c) => {
    const game = authorizedCreatorReviewGame(c);
    authorizedGameById(c, 'game.publish', game.id);
    const deps = c.get('deps');
    const change = changeOf(c);
    const { commit } = await parseBody(c, PublishChangeRequestSchema);
    const state = await readChangeState(deps, game.id, change);
    const record = await publishChange(deps, game.id, state, commit);
    const principal = c.get('principal');
    deps.log({
      ...{ event: 'change-published', gameId: game.id, change },
      ...(principal.kind === 'user' ? { userId: principal.userId, agentId: principal.agent?.id } : {}),
    });
    return c.json({ ...state, ...changeWork(deps, game, record) }, 202);
  })
  .get('/games/:gameId/changes/:change/pictures/:picture', (c) => {
    const game = authorizedCreatorReviewGame(c);
    const deps = c.get('deps');
    const record = changeRecord(deps, game.id, changeOf(c));
    const buildId = record && refusedBuild(deps, record);
    const picture = buildId && readPicture(deps, buildId, c.req.param('picture'));
    if (!picture) throw new HttpError(404, 'picture_not_found');
    return c.body(new Uint8Array(picture), 200, { 'content-type': 'image/png', 'cache-control': 'private, no-store' });
  });

export default routes;
