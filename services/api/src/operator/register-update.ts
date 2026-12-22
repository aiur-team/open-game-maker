import { schema, type Db } from '@ogm/db';
import { and, eq, notInArray, sql } from 'drizzle-orm';

import { HttpError } from '../app/errors.js';
import { PUBLISH_ACTOR } from '../app/internal-auth.js';
import { invalidateArtifactGrants } from '../artifacts/session-grants.js';
import { hasPendingOperatorRelease } from './publish.js';

type Registration = {
  title: string;
  repo: { owner: string; name: string };
  repoVisibility: 'public' | 'private';
  visibility?: 'listed' | 'private';
};
type Daemon = { port: number; checkoutPath: string; unit: string; envFile: string };

export function updateOperatorRegistration(
  db: Db,
  body: Registration,
  daemon: Daemon,
  existing: typeof schema.games.$inferSelect,
  current: typeof schema.gameDaemons.$inferSelect,
  ownerId: string,
) {
  db.transaction(
    (tx) => {
      const liveDaemon = tx.select().from(schema.gameDaemons).where(eq(schema.gameDaemons.slug, current.slug)).get();
      const liveGame = tx.select().from(schema.games).where(eq(schema.games.id, existing.id)).get();
      if (!liveDaemon || !liveGame) throw new HttpError(409, 'publish_binding_changed');
      const changesDaemon =
        liveDaemon.port !== daemon.port ||
        liveDaemon.checkoutPath !== daemon.checkoutPath ||
        liveDaemon.unit !== daemon.unit ||
        liveDaemon.envFile !== daemon.envFile;
      const changesGame =
        liveGame.repoVisibility !== body.repoVisibility ||
        liveGame.ownerId !== ownerId ||
        (body.visibility !== undefined && liveGame.visibility !== body.visibility);
      if (changesDaemon || changesGame) {
        const scope = changesDaemon
          ? sql`lower(${schema.games.githubOwner}) = ${body.repo.owner.toLowerCase()}
                AND lower(${schema.games.githubRepo}) = ${body.repo.name.toLowerCase()}`
          : eq(schema.games.id, liveGame.id);
        const publishing = tx
          .select({ id: schema.jobs.id })
          .from(schema.jobs)
          .innerJoin(schema.games, eq(schema.games.id, schema.jobs.gameId))
          .where(
            and(
              scope,
              eq(schema.jobs.creatorId, PUBLISH_ACTOR),
              notInArray(schema.jobs.state, ['done', 'failed', 'cancelled']),
            ),
          )
          .get();
        if (publishing || hasPendingOperatorRelease(tx, scope)) throw new HttpError(409, 'publish_binding_in_use');
      }
      tx.update(schema.gameDaemons)
        .set({ port: daemon.port, checkoutPath: daemon.checkoutPath, unit: daemon.unit, envFile: daemon.envFile })
        .where(eq(schema.gameDaemons.slug, current.slug))
        .run();
      tx.update(schema.games)
        .set({
          title: body.title,
          ownerId,
          ...(body.visibility === undefined ? {} : { visibility: body.visibility }),
          repoVisibility: body.repoVisibility,
        })
        .where(eq(schema.games.id, existing.id))
        .run();
      if (existing.ownerId !== ownerId || (body.visibility !== undefined && body.visibility !== existing.visibility))
        invalidateArtifactGrants(tx, 'game', existing.id);
    },
    { behavior: 'immediate' },
  );
}
