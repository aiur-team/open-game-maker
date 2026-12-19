import type { Decision } from '@ogm/aiur-client';
import { decisionKeyFromMarker } from '@ogm/contracts';
import { schema, type Db } from '@ogm/db';
import { daemonRowForGame } from '../jobs/daemons.js';
import { isForCreator } from '../job-commands/correlate.js';
import type { ReviewRound } from './store.js';
import { readTaskSource } from './task-provenance.js';
import { linkObservedReviewCommand } from './task-links.js';

// The daemon's real creator decisions supply provenance even if nobody has opened the Tasks feed yet.
export function discoverTaskCommands(
  db: Db,
  game: typeof schema.games.$inferSelect,
  round: ReviewRound,
  decisions: Decision[],
): void {
  if (!game.githubOwner || !game.githubRepo) return;
  const repo = `${game.githubOwner}/${game.githubRepo}`.toLowerCase();
  const daemon = daemonRowForGame(db, game.id);
  const source = readTaskSource(db, game.id, 'round', round.id);
  if (
    !daemon ||
    !source ||
    source.repo !== repo ||
    source.ticket !== round.ticket ||
    (source.daemon && source.daemon !== daemon.slug)
  )
    return;
  for (const decision of decisions) {
    if (
      decision.ticket.identifier !== round.ticket ||
      decisionKeyFromMarker(decision.context?.long_context_markdown) !== round.id ||
      !isForCreator(decision) ||
      !/^dec_[a-f0-9]{16}$/u.test(decision.decision_id) ||
      !Number.isSafeInteger(decision.version) ||
      decision.version < 1
    )
      continue;
    linkObservedReviewCommand(db, game.id, repo, daemon.slug, {
      ticket: round.ticket,
      review_round_id: round.id,
      decision_id: decision.decision_id,
      version: decision.version,
    });
  }
}
