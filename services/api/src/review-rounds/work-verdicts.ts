import { createWorkEventLog } from '@ogm/builder';
import type { WorkRef, WorkRunner } from '@ogm/contracts';
import { schema, type Db } from '@ogm/db';
import { and, eq, isNull } from 'drizzle-orm';

import { isWorkBacked } from '../jobs/repo.js';
import { otherPhaseInProgress } from './owners.js';
import { dispatchRework, type ReworkDelivery } from './rework.js';
import type { ReviewRound } from './store.js';

// Runner keys allow [A-Za-z0-9_.:-] up to 128 characters; the suffixes below stay inside that.
const reviewKey = (roundId: string) => `review-${roundId}`.replace(/[^A-Za-z0-9_.:-]/gu, '-').slice(0, 110);

/** The ticket and game label of a round whose ticket the work runner owns, or null for an aiur ticket. */
export function workRound(db: Db, round: ReviewRound): { ref: WorkRef; slug: string } | null {
  const game = db.select().from(schema.games).where(eq(schema.games.id, round.gameId)).get();
  const issue = Number(round.ticket);
  if (!game?.slug || !game.githubOwner || !game.githubRepo || !Number.isSafeInteger(issue) || issue <= 0) return null;
  const repo = `${game.githubOwner}/${game.githubRepo}`;
  return isWorkBacked(db, { aiurRepo: repo, aiurIssueNumber: issue })
    ? { ref: { repo, issue }, slug: game.slug }
    : null;
}

/**
 * A review verdict for app-filed work (#3432). An open ticket hears it as a message its worker reads on the next turn
 * (the launcher resumes a live ticket with new messages). A closed one gets a follow-up ticket that carries the notes
 * as its first message, so the creator's words stay in OGM and GitHub holds only opaque pointers. The verdict counts
 * as consumed once the worker has read the message, or at once for a follow-up, which starts from it.
 */
export function workReworkDelivery(
  db: Db,
  runner: WorkRunner,
  work: { ref: WorkRef; slug: string },
  roundId: string,
): ReworkDelivery {
  const events = createWorkEventLog(db);
  const { ref, slug } = work;
  const key = reviewKey(roundId);
  return {
    async findMarker() {
      if (!events.find(ref, 'message.posted', key)) return null;
      if (events.find(ref, 'message.consumed', key)) return { runId: `work:${key}` };
      // Closed before its worker read the notes: the next pass hands them to a follow-up.
      return (await runner.read(ref)).state === 'closed'
        ? { runId: null, pending: false, terminal: true }
        : { runId: null, pending: true };
    },
    async rework(_ticket, reason, round) {
      if ((await runner.read(ref)).state !== 'closed') {
        await runner.message(ref, reason, key);
        return;
      }
      const followUp = await runner.file({
        repo: ref.repo,
        title: `Review follow-up for #${ref.issue}`,
        body: `The creator reviewed #${ref.issue} (round ${round.id}) and asked for changes. Their notes are this ticket's first app message.`,
        labels: [`game:${slug}`],
        key: `${key}-follow-up`,
      });
      await runner.message(followUp, reason, key);
      await runner.start(followUp, `${key}-start`);
      return `work:${followUp.repo}#${followUp.issue}`;
    },
  };
}

/** Delivers every answered needs-work verdict on app-filed tickets; aiur tickets stay with the aiur review sync. */
export async function dispatchWorkVerdicts(deps: {
  db: Db;
  runner: WorkRunner;
  log: (entry: Record<string, unknown>) => void;
  now?: () => string;
}): Promise<void> {
  const now = deps.now ?? (() => new Date().toISOString());
  const rounds = deps.db
    .select()
    .from(schema.reviewRounds)
    .where(
      and(
        eq(schema.reviewRounds.verdict, 'needs_work'),
        isNull(schema.reviewRounds.consumedByRun),
        isNull(schema.reviewRounds.changedPerNotesSha),
      ),
    )
    .all();
  for (const round of rounds) {
    if (round.track === 'prototype-publish' || otherPhaseInProgress(deps.db, round)) continue;
    const work = workRound(deps.db, round);
    if (!work) continue;
    try {
      await dispatchRework(deps.db, round, workReworkDelivery(deps.db, deps.runner, work, round.id), now);
    } catch (error) {
      deps.log({ event: 'work_verdict_failed', roundId: round.id, error: (error as Error).name });
    }
  }
}
