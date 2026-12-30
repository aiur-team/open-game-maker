import type { CommandReview } from '@ogm/contracts';
import type { Context } from 'hono';

import { HttpError } from '../app/errors.js';
import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings } from '../app/types.js';
import { listCommandsForGame, parseCommand } from '../build-chat/store.js';
import type { GameRow } from '../games/games.js';
import { answerCommand } from '../job-commands/answer.js';
import { answerResponse } from '../job-commands/routes.js';

type Answer = { option_id?: string; version: number; review?: CommandReview };

/** Answers a question the app keeps itself (#4919) through the game's route, as the job route does. */
export async function answerAppOwned(c: Context<ApiBindings>, game: GameRow, decisionId: string, body: Answer) {
  const deps = c.get('deps');
  /* Answered questions too, so a repeated send finds the answer it already gave. */
  const row = listCommandsForGame(deps.sqlite, game.id).find((each) => parseCommand(each)?.decision_id === decisionId);
  const job = row && (await deps.registry.chatJobs?.get(row.jobId));
  if (!row || !job || job.gameId !== game.id) throw new HttpError(404, 'command_not_found');
  if (body.version !== parseCommand(row)!.version)
    return c.json({ status: 'open' as const, by: 'other' as const }, 409);
  return answerResponse(
    c,
    await answerCommand({
      deps,
      job,
      row,
      optionId: body.option_id,
      source: 'player',
      roundPrincipalId: requirePrincipal(c, ['user']).userId,
      ...(body.review ? { review: body.review } : {}),
    }),
  );
}
