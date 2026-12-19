import { Hono } from 'hono';
import { eq } from 'drizzle-orm';
import { schema } from '@ogm/db';
import type { ApiBindings } from '../app/types.js';
import { HttpError } from '../app/errors.js';
import { requireCommandOwner } from '../commands/owner.js';
import { authorizedCreatorReviewGame } from '../games/authorize.js';
import { currentPreview, listPreviews } from '../previews/store.js';
import { getRound, latestPublishedPrototypeRound, latestRoundForTicket } from './store.js';
import { ticketOpenForDelivery } from './task-retirement.js';
import {
  decisionMatchesTask,
  expectedMediaTask,
  gameMatchesTask,
  roundMatchesTask,
} from '../commands/task-media-identity.js';

type Media = { kind: string; ref: string; role?: 'target' };
export default new Hono<ApiBindings>().post('/games/:gameId/review-rounds/:id/missing-media', async (c) => {
  requireCommandOwner(c);
  const game = authorizedCreatorReviewGame(c);
  const deps = c.get('deps');
  const expected = expectedMediaTask(c.req.query());
  const round = getRound(deps.db, game.id, c.req.param('id'));
  if (
    !round ||
    round.verdict !== null ||
    deps.db.select().from(schema.reviewDismissals).where(eq(schema.reviewDismissals.roundId, round.id)).get()
  )
    throw new HttpError(404, 'review_round_not_found');
  if (
    (round.track === 'prototype-publish'
      ? latestPublishedPrototypeRound(deps.db, game.id)
      : latestRoundForTicket(deps.db, game.id, round.ticket)
    )?.id !== round.id
  )
    throw new HttpError(409, 'review_round_superseded');
  const media = JSON.parse(round.media) as Media[];
  if (c.req.query('kind') === 'build' && round.track !== 'prototype-publish') {
    const build = media.find((item) => item.kind === 'build' && item.ref !== '');
    if (!build) throw new HttpError(409, 'review_changed');
    if (build.ref === `live-${round.id}`) throw new HttpError(409, 'media_present');
    const previews = await listPreviews(deps, game.id);
    if (
      previews.some(
        (preview) => preview.ticket === round.ticket && preview.buildId === build.ref && currentPreview(deps, preview),
      )
    )
      throw new HttpError(409, 'media_present');
  } else if (
    media.some(
      (item) =>
        (((['still', 'clip'].includes(item.kind) && item.role !== 'target') ||
          (item.kind === 'audio' && round.audioVerified)) &&
          /^sha256:[0-9a-f]{64}$/u.test(item.ref)) ||
        (item.kind === 'build' && item.ref !== ''),
    )
  )
    throw new HttpError(409, 'media_present');
  const client = await deps.aiurClientForGame(game.id);
  if (
    expected &&
    (expected.ticket !== round.ticket ||
      !gameMatchesTask(deps, game.id, expected) ||
      !roundMatchesTask(deps, game.id, round.id, expected) ||
      !decisionMatchesTask(await client.decision(expected.command_id), expected))
  )
    throw new HttpError(409, 'task_changed');
  const currentRound = getRound(deps.db, game.id, round.id);
  if (!currentRound || currentRound.verdict !== null) throw new HttpError(404, 'review_round_not_found');
  if (
    (round.track === 'prototype-publish'
      ? latestPublishedPrototypeRound(deps.db, game.id)
      : latestRoundForTicket(deps.db, game.id, round.ticket)
    )?.id !== round.id
  )
    throw new HttpError(409, 'review_round_superseded');
  if (!(await ticketOpenForDelivery(deps, `game:${game.id}`, round.ticket)))
    throw new HttpError(409, 'ticket_not_open');
  if (expected && (!gameMatchesTask(deps, game.id, expected) || !roundMatchesTask(deps, game.id, round.id, expected)))
    throw new HttpError(409, 'task_changed');
  const receipt = await client.message(
    round.ticket,
    'This creator review is missing media. Please add the media and resend it.',
    `review-media:${round.id}`,
    AbortSignal.timeout(15000),
  );
  if (receipt.warning) throw new HttpError(502, 'message_unconfirmed');
  return c.json({ status: 'asked' });
});
