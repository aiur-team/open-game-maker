import { Hono } from 'hono';
import type { ApiBindings } from '../app/types.js';
import { HttpError } from '../app/errors.js';
import { findCommand, parseCommand } from '../build-chat/store.js';
import { authorizedCreatorReviewGame } from '../games/authorize.js';
import { ticketOpenForDelivery } from '../review-rounds/task-retirement.js';
import { hasMissingDeclaredMedia } from './core.js';
import { findGameCommand } from './list.js';
import { requireCommandOwner } from './owner.js';
import { decisionMatchesTask, expectedMediaTask, gameMatchesTask } from './task-media-identity.js';

export default new Hono<ApiBindings>().post('/games/:gameId/commands/:decisionId/missing-media', async (c) => {
  requireCommandOwner(c);
  const game = authorizedCreatorReviewGame(c);
  const deps = c.get('deps');
  const expected = expectedMediaTask(c.req.query());
  const command = await findGameCommand(deps, game, c.req.param('decisionId'));
  if (!command || !command.ticket) throw new HttpError(404, 'command_not_found');
  if (command.options.every((option) => option.media || option.audio || option.audioClips?.length || option.playable))
    throw new HttpError(409, 'media_present');
  const client = await deps.aiurClientForGame(game.id);
  const decision = await client.decision(command.decision_id);
  if (expected && (!decisionMatchesTask(decision, expected) || !gameMatchesTask(deps, game.id, expected)))
    throw new HttpError(409, 'task_changed');
  if (
    decision.decision_id !== command.decision_id ||
    decision.ticket.identifier !== command.ticket ||
    decision.version !== command.version ||
    !['open', 'pending', 'deferred'].includes(decision.decision_status) ||
    decision.answer ||
    decision.active_answer
  )
    throw new HttpError(409, 'command_changed');
  // A declared attachment may still be copying to the blob store. Do not report it as absent.
  const stored = command.job_id ? findCommand(deps.sqlite, command.job_id, command.command_id) : null;
  const original = stored ? parseCommand(stored) : null;
  const missing = command.options.filter(
    (option) => !option.media && !option.audio && !option.audioClips?.length && !option.playable,
  );
  const undeclared = missing.filter(
    (option) => !original?.options.some((item) => item.id === option.id && (item.media_id || item.playable)),
  );
  if (!undeclared.length || !hasMissingDeclaredMedia(decision, { ...command, options: undeclared }))
    throw new HttpError(409, 'media_unavailable');
  if (!(await ticketOpenForDelivery(deps, `game:${game.id}`, command.ticket)))
    throw new HttpError(409, 'ticket_not_open');
  if (expected && !gameMatchesTask(deps, game.id, expected)) throw new HttpError(409, 'task_changed');
  const receipt = await client.message(
    command.ticket,
    'This creator review is missing media. Please add media for every option and resend it.',
    `review-media:${command.decision_id}:${command.version}`,
    AbortSignal.timeout(15000),
  );
  if (receipt.warning) throw new HttpError(502, 'message_unconfirmed');
  return c.json({ status: 'asked' });
});
