import { homedir } from 'node:os';

import type { AiurClient } from '@ogm/aiur-client';
import { daemonPaths, isRegisteredDaemon, type FeedFleet } from '@ogm/builder';
import { forkMergeDaemonSlug } from '@ogm/contracts';
import { schema, type Db } from '@ogm/db';
import { asc, eq, sql } from 'drizzle-orm';

import { HttpError } from '../app/errors.js';

// A daemon is keyed by the game's slug, so a game id resolves to its row through the game's own slug. Two games in
// one instance repository therefore reach their own daemon and never each other's. A game registered into a
// repository whose daemon is already registered (`gm games register` shares it) has no row of its own and uses that
// repository's daemon; never guess when more than one matches.
export function daemonRowForGame(
  db: Db,
  gameId: string,
  repository?: string,
): typeof schema.gameDaemons.$inferSelect | undefined {
  const game = db
    .select({ slug: schema.games.slug, owner: schema.games.githubOwner, repo: schema.games.githubRepo })
    .from(schema.games)
    .where(eq(schema.games.id, gameId))
    .get();
  if (!game?.slug) return undefined;
  const repo =
    repository?.toLowerCase() ?? (game.owner && game.repo ? `${game.owner}/${game.repo}`.toLowerCase() : undefined);
  const matching = (slug: string) => {
    const row = db.select().from(schema.gameDaemons).where(eq(schema.gameDaemons.slug, slug)).get();
    return row && (!repo || row.repo.toLowerCase() === repo) ? row : undefined;
  };
  const current = matching(game.slug);
  if (current) return current;
  const previous = db
    .select({ slug: schema.gameSlugs.slug })
    .from(schema.gameSlugs)
    .where(eq(schema.gameSlugs.gameId, gameId))
    .all();
  for (const { slug: oldSlug } of previous) {
    const daemon = matching(oldSlug);
    if (daemon) return daemon;
  }
  if (!repo) return undefined;
  const shared = db
    .select()
    .from(schema.gameDaemons)
    .where(sql`lower(${schema.gameDaemons.repo}) = ${repo}`)
    .all();
  const registered = shared.filter((row) => isRegisteredDaemon(homedir(), row));
  return registered.length === 1 ? registered[0] : undefined;
}

/** Resolve the daemon from the job's durable staging gate; never fall back to main for a staged job. */
export function daemonSlugForJob(db: Db, jobId: string): string | undefined {
  const job = db.select().from(schema.jobs).where(eq(schema.jobs.id, jobId)).get();
  if (!job) return undefined;
  const gates = db.select().from(schema.forkMergeGates).where(eq(schema.forkMergeGates.jobId, jobId)).all();
  if (gates.length > 1) return undefined;
  const gate = gates[0];
  if (gate) {
    const game = db.select().from(schema.games).where(eq(schema.games.id, job.gameId)).get();
    if (
      gate.gameId !== job.gameId ||
      gate.stagingBranchId !== job.branchId ||
      !gate.targetOwner ||
      !gate.targetRepo ||
      game?.githubOwner !== gate.targetOwner ||
      game.githubRepo !== gate.targetRepo ||
      game.githubPath !== gate.targetPath
    )
      return undefined;
    try {
      return forkMergeDaemonSlug(gate.stagingBranchId);
    } catch {
      return undefined;
    }
  }
  if (job.branchId !== 'main') return undefined;
  return (
    daemonRowForGame(db, job.gameId)?.slug ??
    db.select({ slug: schema.games.slug }).from(schema.games).where(eq(schema.games.id, job.gameId)).get()?.slug ??
    undefined
  );
}

export function daemonRowForJob(db: Db, jobId: string): typeof schema.gameDaemons.$inferSelect | undefined {
  const slug = daemonSlugForJob(db, jobId);
  if (!slug) return undefined;
  const job = db.select().from(schema.jobs).where(eq(schema.jobs.id, jobId)).get();
  if (!job) return undefined;
  if (job.branchId === 'main') return daemonRowForGame(db, job.gameId);
  const gate = db.select().from(schema.forkMergeGates).where(eq(schema.forkMergeGates.jobId, jobId)).get();
  const row = db.select().from(schema.gameDaemons).where(eq(schema.gameDaemons.slug, slug)).get();
  return row && gate && row.repo.toLowerCase() === `${gate.targetOwner}/${gate.targetRepo}`.toLowerCase()
    ? row
    : undefined;
}

// Drafts have no game yet; use an operator-registered daemon, which the fleet will not stop when idle.
export function daemonRowForRepo(db: Db, repo: string): typeof schema.gameDaemons.$inferSelect | undefined {
  const matches = db
    .select()
    .from(schema.gameDaemons)
    .where(sql`lower(${schema.gameDaemons.repo}) = ${repo.toLowerCase()}`)
    .orderBy(asc(schema.gameDaemons.createdAt), asc(schema.gameDaemons.slug))
    .all();
  // `core` is reserved by the chat client resolver for the platform daemon.
  const registered = matches.filter(
    (row) => row.slug !== 'core' && row.checkoutPath !== daemonPaths(homedir(), row.slug).dir,
  );
  return registered.length === 1 ? registered[0] : undefined;
}

export function createDaemonDirectory(db: Db, fleet: Pick<FeedFleet, 'daemonFor'>) {
  async function clientFor(row: typeof schema.gameDaemons.$inferSelect): Promise<AiurClient> {
    const running = await fleet.daemonFor(row.slug);
    if (!running) throw new HttpError(503, 'daemon_credentials_unavailable');
    return running.client;
  }

  return {
    async clientForSlug(slug: string): Promise<AiurClient | null> {
      const row = db.select().from(schema.gameDaemons).where(eq(schema.gameDaemons.slug, slug)).get();
      return row ? fleet.daemonFor(row.slug).then((running) => running?.client ?? null) : null;
    },
    // A game's daemon, reached from the game id every job and route carries. Throws when the game has none.
    async clientForGame(gameId: string): Promise<AiurClient> {
      const row = daemonRowForGame(db, gameId);
      if (!row) throw new HttpError(409, 'daemon_not_found');
      return clientFor(row);
    },
    async clientForJob(jobId: string): Promise<AiurClient> {
      const row = daemonRowForJob(db, jobId);
      if (!row) throw new HttpError(409, 'daemon_not_found');
      return clientFor(row);
    },
  };
}
