import { isForkMergeDaemonSlug } from '@ogm/contracts';
import { schema, type Db } from '@ogm/db';
import { eq } from 'drizzle-orm';

/** Resolve a staging daemon only from its durable gate and the still-bound target repository. */
export function forkDaemonTarget(db: Db, slug: string) {
  if (!isForkMergeDaemonSlug(slug)) return undefined;
  const branchId = `b_${slug.slice('forkgate-'.length).toUpperCase()}`;
  const gates = db
    .select()
    .from(schema.forkMergeGates)
    .where(eq(schema.forkMergeGates.stagingBranchId, branchId))
    .all();
  if (gates.length !== 1) return undefined;
  const gate = gates[0]!;
  const job = gate.jobId ? db.select().from(schema.jobs).where(eq(schema.jobs.id, gate.jobId)).get() : undefined;
  if (!job || job.gameId !== gate.gameId || job.branchId !== gate.stagingBranchId) return undefined;
  const game = db.select().from(schema.games).where(eq(schema.games.id, gate.gameId)).get();
  if (
    !game ||
    !gate.targetOwner ||
    !gate.targetRepo ||
    gate.targetPath === null ||
    game.githubOwner !== gate.targetOwner ||
    game.githubRepo !== gate.targetRepo ||
    game.githubPath !== gate.targetPath
  )
    return undefined;
  const match = /^games\/([a-z0-9]+(?:-[a-z0-9]+)*)$/u.exec(gate.targetPath);
  if (gate.targetPath !== '' && !match) return undefined;
  return { branchId, gameSlug: match?.[1] ?? null, repo: `${gate.targetOwner}/${gate.targetRepo}` };
}
