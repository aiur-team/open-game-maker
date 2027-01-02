import { eq } from 'drizzle-orm';
import { readGit } from '@ogm/config/checkout-git';
import { CreatorDecision, gameSourcePrefix, type ReviewSubmission } from '@ogm/contracts';
import { schema, type Db } from '@ogm/db';

type RoundQuestion = { question: string; recommendation: string };
const keyFor = (roundId: string) => `review:round-questions:${roundId}`;

/**
 * Keeps the questions behind a round's decision ids, read from the game's decision list at the round's commit: the
 * checkout is gone by the time somebody reads the card. An id that is answered or not in the list is left out (#5213).
 */
export async function keepRoundQuestions(
  db: Db,
  checkout: string | undefined,
  game: { slug: string | null; githubPath: string | null },
  { id, sha, decisionIds = [] }: Pick<ReviewSubmission, 'id' | 'sha' | 'decisionIds'>,
): Promise<void> {
  if (!checkout || game.githubPath == null || !decisionIds.length) return;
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
