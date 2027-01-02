import { schema, type Db } from '@ogm/db';
import { eq, sql } from 'drizzle-orm';

import { HttpError } from '../app/errors.js';
import { invalidateArtifactGrants } from '../artifacts/session-grants.js';
import { dropOwnRow } from '../games/further-owners.js';
import { refuseWhilePublishing } from './publish.js';
import { requireUnreleasedNamed } from './unreleased-work.js';

type Registration = {
  title: string;
  repo: { owner: string; name: string };
  repoVisibility: 'public' | 'private';
  visibility?: 'listed' | 'private';
  unreleasedNamed?: true;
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
      if (body.repoVisibility === 'public' && liveGame.repoVisibility === 'private' && !body.unreleasedNamed)
        requireUnreleasedNamed(tx, body.repo);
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
        refuseWhilePublishing(tx, scope);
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
      dropOwnRow(tx, existing.id, ownerId);
      if (existing.ownerId !== ownerId || (body.visibility !== undefined && body.visibility !== existing.visibility))
        invalidateArtifactGrants(tx, 'game', existing.id);
    },
    { behavior: 'immediate' },
  );
}
