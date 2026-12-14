import { homedir } from 'node:os';

import { daemonPaths, unitName } from '@ogm/builder';
import { schema } from '@ogm/db';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';

import { RegisterGameBody } from '../admin/shapes.js';
import { HttpError } from '../app/errors.js';
import { invalidateArtifactGrants } from '../artifacts/session-grants.js';
import type { AppDeps } from '../app/types.js';
import { findGame } from '../games/games.js';
import { assertGameListable } from '../games/listing.js';
import { registerExistingGame, registrationSlug } from '../games/register.js';
import { validateRegistrationDescription } from '../games/registration-description.js';
import { findGameBySlugOrId } from '../games/slug.js';

export const OperatorRegisterBody = RegisterGameBody.extend({ slug: z.string().min(1).max(48) }).strict();

type Input = z.infer<typeof OperatorRegisterBody>;

export function registerOperatorGame(deps: AppDeps, body: Input) {
  const { db } = deps;
  registrationSlug(body.repo.path, body.slug);
  const descriptionCheck = validateRegistrationDescription(body.daemon.checkoutPath, body.repo.path);
  const existing = findGameBySlugOrId(db, body.slug);
  if (
    existing &&
    (existing.slug !== body.slug ||
      existing.githubOwner?.toLowerCase() !== body.repo.owner.toLowerCase() ||
      existing.githubRepo?.toLowerCase() !== body.repo.name.toLowerCase() ||
      existing.githubPath !== body.repo.path)
  ) {
    throw new HttpError(409, 'game_slug_taken');
  }
  // A re-registration without an owner keeps the game's owner; only a new game falls back to the instance owner.
  let ownerId = body.ownerId ?? existing?.ownerId ?? deps.config.instanceOwnerId;
  if (!ownerId) {
    const repoOwners = db
      .select()
      .from(schema.games)
      .all()
      .filter(
        (game) =>
          game.githubOwner?.toLowerCase() === body.repo.owner.toLowerCase() &&
          game.githubRepo?.toLowerCase() === body.repo.name.toLowerCase(),
      );
    const owners = [...new Set(repoOwners.map((game) => game.ownerId))];
    if (owners.length !== 1) throw new HttpError(409, 'owner_ambiguous');
    ownerId = owners[0]!;
  }
  // The owner must be able to edit the game: an allow-list maker or admin who has signed up (core#2272: no families).
  const owner = db
    .select({ role: schema.allowedUsers.role })
    .from(schema.user)
    .innerJoin(schema.allowedUsers, sql`lower(${schema.user.email}) = ${schema.allowedUsers.email}`)
    .where(eq(schema.user.id, ownerId))
    .get();
  if (!owner || owner.role === 'player') throw new HttpError(409, 'owner_ambiguous');
  const instance = body.repo.name.toLowerCase();
  const daemon = {
    ...body.daemon,
    unit: body.daemon.unit ?? unitName(instance),
    envFile: body.daemon.envFile ?? daemonPaths(homedir(), instance).envFile,
  };
  if (existing) {
    const rows = db
      .select()
      .from(schema.gameDaemons)
      .where(eq(schema.gameDaemons.repo, `${body.repo.owner}/${body.repo.name}`.toLowerCase()))
      .all();
    if (rows.length !== 1) throw new HttpError(409, 'repo_daemon_ambiguous');
    const current = rows[0]!;
    const endpointChanged =
      current.port !== daemon.port ||
      current.checkoutPath !== daemon.checkoutPath ||
      current.unit !== daemon.unit ||
      current.envFile !== daemon.envFile;
    if (endpointChanged) {
      const repo = `${body.repo.owner}/${body.repo.name}`.toLowerCase();
      const activeDraft = db
        .select({ id: schema.gameDrafts.id })
        .from(schema.gameDrafts)
        .where(
          and(
            sql`lower(${schema.gameDrafts.ticketRepo}) = ${repo}`,
            inArray(schema.gameDrafts.status, ['open', 'agreed']),
          ),
        )
        .get();
      if (activeDraft) throw new HttpError(409, 'draft_daemon_in_use');
    }

    const portOwner = db.select().from(schema.gameDaemons).where(eq(schema.gameDaemons.port, daemon.port)).get();
    if (portOwner && portOwner.slug !== current.slug) throw new HttpError(409, 'daemon_port_taken');
    if (body.visibility === 'listed' && existing.visibility !== 'listed')
      assertGameListable(db, existing, daemon.checkoutPath);
    db.transaction((tx) => {
      tx.update(schema.gameDaemons)
        .set({ port: daemon.port, checkoutPath: daemon.checkoutPath, unit: daemon.unit, envFile: daemon.envFile })
        .where(eq(schema.gameDaemons.slug, current.slug))
        .run();
      tx.update(schema.games)
        .set({
          title: body.title,
          ownerId: ownerId,
          ...(body.visibility === undefined ? {} : { visibility: body.visibility }),
          repoVisibility: body.repoVisibility,
        })
        .where(eq(schema.games.id, existing.id))
        .run();
      if (existing.ownerId !== ownerId || (body.visibility !== undefined && body.visibility !== existing.visibility))
        invalidateArtifactGrants(tx, 'game', existing.id);
    });
    return { game: findGame(db, existing.id), created: false, descriptionCheck };
  }
  return {
    game: registerExistingGame(db, {
      ownerId: ownerId,
      title: body.title,
      slug: body.slug,
      repo: body.repo,
      daemon,
      ...(body.visibility === undefined ? {} : { visibility: body.visibility }),
      repoVisibility: body.repoVisibility,
      shareRepoDaemon: true,
    }),
    created: true,
    descriptionCheck,
  };
}
