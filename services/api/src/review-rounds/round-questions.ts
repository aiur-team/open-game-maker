import { eq } from 'drizzle-orm';
import { readGit } from '@ogm/config/checkout-git';
import { CreatorDecision, gameSourcePrefix, type ReviewSubmission } from '@ogm/contracts';
import { schema, type Db } from '@ogm/db';

import { reviewDaemonForGame } from './daemon.js';
import { reviewCheckout } from './tracks.js';

type RoundQuestion = { question: string; recommendation: string };
const keyFor = (roundId: string) => `review:round-questions:${roundId}`;

/** The folder that holds a ticket's work: its fleet workspace, or the game's one checkout. */
export async function roundCheckout(db: Db, gameId: string, ticket: string): Promise<string | undefined> {
  const daemon = reviewDaemonForGame(db, gameId);
  return daemon && reviewCheckout(daemon.checkoutPath, ticket, daemon.repo).catch(() => daemon.checkoutPath);
}

/**
 * Keeps the questions behind a round's decision ids, read from the game's decision list at the round's commit: the
 * checkout is gone by the time somebody reads the card. An id that is answered or not in the list is left out (#5213).
 */
export async function keepRoundQuestions(
  db: Db,
  game: { id: string; slug: string | null; githubPath: string | null },
  { id, ticket, sha, decisionIds = [] }: Pick<ReviewSubmission, 'id' | 'ticket' | 'sha' | 'decisionIds'>,
  workspace?: string,
): Promise<void> {
  if (game.githubPath == null || !decisionIds.length) return;
  const checkout = workspace ?? (await roundCheckout(db, game.id, ticket));
  if (!checkout) return;
  const found = new Map<string, RoundQuestion>();
  const paths = [`${gameSourcePrefix(game.githubPath)}docs/decisions.json`, `docs/${game.slug}/decisions.json`];
  if (game.githubPath === '') paths.push('ogm/docs/decisions.json');
  for (const path of paths) {
    const entries = await readGit(checkout, ['show', `${sha}:${path}`], { timeout: 15_000, maxBuffer: 4 * 1024 * 1024 })
      .then(({ stdout }) => JSON.parse(stdout) as unknown)
      .catch(() => null);
    for (const entry of Array.isArray(entries) ? entries : []) {
      const decision = CreatorDecision.safeParse(entry).data;
      if (decision && decision.status !== 'answered' && !found.has(decision.id))
        found.set(decision.id, { question: decision.question, recommendation: decision.recommendation });
    }
  }
  const questions = decisionIds.flatMap((decision) => found.get(decision) ?? []);
  if (!questions.length) return;
  db.insert(schema.appMeta)
    .values({ key: keyFor(id), value: JSON.stringify(questions) })
    .onConflictDoNothing()
    .run();
}

export function roundQuestions(db: Db, roundId: string): RoundQuestion[] {
  const row = db
    .select()
    .from(schema.appMeta)
    .where(eq(schema.appMeta.key, keyFor(roundId)))
    .get();
  return row ? (JSON.parse(row.value) as RoundQuestion[]) : [];
}
