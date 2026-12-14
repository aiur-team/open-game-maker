import { commandSource, type ReviewCommand } from './review-command';
import type { WorkerReview } from './useWorkerReviews';

// One card per ticket round (#2153): the rounds list and worker Commands can each carry the same round, and the
// creator must never see or answer it twice. A newer round supersedes the older one with its Command, a Command of a
// shown round is answered through that round's card, and a round posted twice as Commands shows its newest post.
// Distinct questions on one ticket each keep their card, so no worker waits on a question nobody can see.
export function oneCardPerRound(
  reviews: readonly WorkerReview[],
  commands: readonly ReviewCommand[],
): { reviews: WorkerReview[]; commands: ReviewCommand[] } {
  const open = reviews.filter((review) => review.kind === 'standalone-preview' || !review.round.superseded);
  const ticketsWithRounds = new Set(
    open.flatMap((review) => (review.kind === 'standalone-preview' ? [] : [`${review.gameId}:${review.round.ticket}`])),
  );
  // The same round posted twice names the same round, or else repeats the question and its options exactly; wording
  // alone is not enough, as distinct decisions often share a prompt such as "Which is best?".
  const roundOf = (command: ReviewCommand) =>
    `${commandSource(command)}:${command.ticket}:${command.review_round_id ? `round:${command.review_round_id}` : `q:${command.question.trim().toLowerCase()}:${JSON.stringify(command.options)}`}`;
  const newest = new Map<string, ReviewCommand>();
  for (const command of commands) {
    if (!command.ticket) continue;
    const best = newest.get(roundOf(command));
    if (!best || (Date.parse(command.opened_at) || 0) >= (Date.parse(best.opened_at) || 0))
      newest.set(roundOf(command), command);
  }
  return {
    reviews: open,
    commands: commands.filter((command) => {
      if (!command.ticket) return true;
      // A shown round carries its own Command; a Command of the ticket's earlier round is superseded with that round.
      if (command.review_round_id && ticketsWithRounds.has(`${commandSource(command)}:${command.ticket}`)) return false;
      return newest.get(roundOf(command)) === command;
    }),
  };
}
