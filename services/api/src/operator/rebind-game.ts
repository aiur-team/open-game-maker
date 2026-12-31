import { overlayDirectory } from '@ogm/contracts/overlay-layout';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';

import { daemonPaths, isRegisteredDaemon, unitName } from '@ogm/builder';
import {
  gameManifestSchema,
  githubCheckoutRepository,
  type RepositoryRebindPlan,
  type RepositoryRebindRequestSchema,
} from '@ogm/contracts';
import { schema, type Db } from '@ogm/db';
import { and, eq, inArray, ne, notInArray, or, sql } from 'drizzle-orm';
import type { z } from 'zod';

import { HttpError } from '../app/errors.js';
import type { AppDeps } from '../app/types.js';
import { invalidateArtifactGrants } from '../artifacts/session-grants.js';
import { assertGameListable } from '../games/listing.js';
import { registrationSlug } from '../games/register.js';
import { validateRegistrationDescription } from '../games/registration-description.js';
import { daemonRowForGame } from '../jobs/daemons.js';
import { uploadKey } from '../uploads/store.js';
import { hasPendingOperatorRelease } from './publish.js';
import { checkRebindAccess } from './repo-access.js';
import { requireUnreleasedNamed } from './unreleased-work.js';

type Plan = RepositoryRebindPlan;
type Request = z.infer<typeof RepositoryRebindRequestSchema>;

const repositoryKey = ({ owner, name }: Plan['target']['repo']) => `${owner}/${name}`.toLowerCase();

function validateCheckout(target: Plan['target']): Plan['target'] {
  const { repo, daemon } = target;
  const { checkoutPath } = daemon;
  let root: string;
  try {
    if (!isAbsolute(checkoutPath)) throw new Error('Relative checkout path');
    root = realpathSync(checkoutPath);
    const git = (...args: string[]) =>
      execFileSync('git', ['-C', root, ...args], {
        encoding: 'utf8',
        timeout: 5000,
        stdio: ['ignore', 'pipe', 'pipe'],
      }).trim();
    const gameDirectory = join(root, repo.path);
    if (
      git('rev-parse', '--show-toplevel') !== root ||
      githubCheckoutRepository(git('remote', 'get-url', 'origin')) !== repositoryKey(repo) ||
      realpathSync(gameDirectory) !== gameDirectory
    )
      throw new Error('Checkout must match the repository at its root');
  } catch {
    throw new HttpError(422, 'rebind_checkout_mismatch');
  }
  if (validateRegistrationDescription(root, repo.path) === 'unchecked') throw new HttpError(422, 'manifest_invalid');
  const metadata = repo.path === '' ? (overlayDirectory(root) ?? root) : join(root, repo.path);
  const manifest = join(metadata, 'gm.manifest.json');
  if (existsSync(manifest)) {
    try {
      if (statSync(manifest).size > 1024 * 1024) throw new Error('Manifest too large');
      gameManifestSchema.parse(JSON.parse(readFileSync(manifest, 'utf8')));
    } catch {
      throw new HttpError(422, 'manifest_invalid');
    }
  }
  return { ...target, daemon: { ...daemon, checkoutPath: root } };
}

function matchesCheckout(path: string, root: string): boolean {
  try {
    return realpathSync(path) === root;
  } catch {
    return false;
  }
}

function sameDaemon(row: Plan['expected']['daemon'] | undefined, expected: Plan['expected']['daemon']): boolean {
  return (
    row !== undefined &&
    row.port === expected.port &&
    row.checkoutPath === expected.checkoutPath &&
    row.unit === expected.unit &&
    row.envFile === expected.envFile
  );
}

function requireQuiescent(db: Db, gameId: string): void {
  const activeJob = db
    .select({ id: schema.jobs.id })
    .from(schema.jobs)
    .where(and(eq(schema.jobs.gameId, gameId), notInArray(schema.jobs.state, ['done', 'failed', 'cancelled'])))
    .get();
  const draft = db
    .select({ id: schema.gameDrafts.id })
    .from(schema.gameDrafts)
    .where(and(eq(schema.gameDrafts.gameId, gameId), inArray(schema.gameDrafts.status, ['open', 'agreed'])))
    .get();
  const build = db
    .select({ id: schema.builds.id })
    .from(schema.builds)
    .where(and(eq(schema.builds.gameId, gameId), eq(schema.builds.status, 'building')))
    .all()
    /* An upload that waits for its release is on no branch; its commit is looked up again before it goes out. */
    .find(
      ({ id }) =>
        !db
          .select()
          .from(schema.appMeta)
          .where(eq(schema.appMeta.key, uploadKey(id)))
          .get(),
    );
  if (activeJob || draft || build || hasPendingOperatorRelease(db, eq(schema.games.id, gameId)))
    throw new HttpError(409, 'rebind_game_busy');
}

function targetDaemon(db: Db, slug: string, target: Plan['target']) {
  const repo = repositoryKey(target.repo);
  const currentPort = db.select().from(schema.gameDaemons).where(eq(schema.gameDaemons.port, target.daemon.port)).get();
  if (currentPort) {
    if (
      currentPort.repo.toLowerCase() !== repo ||
      !matchesCheckout(currentPort.checkoutPath, target.daemon.checkoutPath)
    )
      throw new HttpError(409, 'daemon_port_taken');
    return { daemon: currentPort, exists: true };
  }
  const repoDaemon = db
    .select({ slug: schema.gameDaemons.slug })
    .from(schema.gameDaemons)
    .where(sql`lower(${schema.gameDaemons.repo}) = ${repo}`)
    .get();
  if (repoDaemon) throw new HttpError(409, 'repo_daemon_ambiguous');

  // A game may have previously owned its source daemon, which other games can still share.
  const owned = db
    .select({ slug: schema.gameDaemons.slug })
    .from(schema.gameDaemons)
    .where(eq(schema.gameDaemons.slug, slug))
    .get();
  const key = owned ? `repo-${createHash('sha256').update(repo).digest('hex').slice(0, 24)}` : slug;
  if (
    owned &&
    db.select({ slug: schema.gameDaemons.slug }).from(schema.gameDaemons).where(eq(schema.gameDaemons.slug, key)).get()
  )
    throw new HttpError(409, 'repo_daemon_ambiguous');
  const instance = target.repo.name.toLowerCase();
  const unit = unitName(instance);
  const envFile = daemonPaths(homedir(), instance).envFile;
  if (
    db
      .select({ slug: schema.gameDaemons.slug })
      .from(schema.gameDaemons)
      .where(or(eq(schema.gameDaemons.unit, unit), eq(schema.gameDaemons.envFile, envFile)))
      .get()
  )
    throw new HttpError(409, 'daemon_identity_taken');
  return {
    exists: false,
    daemon: {
      slug: key,
      repo,
      port: target.daemon.port,
      checkoutPath: target.daemon.checkoutPath,
      unit,
      envFile,
      status: 'running' as const,
      createdAt: new Date().toISOString(),
    },
  };
}

function rebindOperatorGame({ db, config }: AppDeps, slug: string, request: Request) {
  const { apply, expectedTarget, target: requestedTarget, gameId, expected } = request;
  registrationSlug(requestedTarget.repo.path, slug);
  const target = validateCheckout(requestedTarget);
  const plan = { gameId, expected, target };
  return db.transaction(
    (tx) => {
      const game = tx.select().from(schema.games).where(eq(schema.games.slug, slug)).get();
      if (!game) throw new HttpError(404, 'game_not_found');
      const currentRepo =
        game.githubOwner && game.githubRepo ? `${game.githubOwner}/${game.githubRepo}`.toLowerCase() : null;
      const currentDaemon = daemonRowForGame(tx, game.id);
      if (
        game.id !== gameId ||
        currentRepo !== repositoryKey(expected.repo) ||
        game.githubPath !== expected.repo.path ||
        game.repoVisibility !== expected.repoVisibility ||
        !sameDaemon(currentDaemon, expected.daemon)
      )
        throw new HttpError(409, 'rebind_source_changed');
      if (!currentDaemon || !isRegisteredDaemon(homedir(), currentDaemon))
        throw new HttpError(409, 'rebind_source_not_registered');

      requireQuiescent(tx, game.id);
      const repo = repositoryKey(target.repo);
      const neighbours = tx
        .select({ path: schema.games.githubPath })
        .from(schema.games)
        .where(
          and(
            sql`lower(${schema.games.githubOwner} || '/' || ${schema.games.githubRepo}) = ${repo}`,
            ne(schema.games.id, gameId),
          ),
        )
        .all();
      if (neighbours.some(({ path }) => path === '' || target.repo.path === '' || path === target.repo.path))
        throw new HttpError(409, 'game_repo_already_registered');
      /* `gm games register` is where the owners' answer goes in. */
      if (target.repoVisibility === 'public' && game.repoVisibility === 'private')
        requireUnreleasedNamed(tx, target.repo);
      const { daemon, exists } = targetDaemon(tx, slug, target);
      if (currentRepo !== repo && currentDaemon.port === daemon.port) throw new HttpError(409, 'daemon_port_taken');
      if (exists && daemonRowForGame(tx, gameId, repo)?.slug !== daemon.slug)
        throw new HttpError(409, 'repo_daemon_ambiguous');
      if (!isRegisteredDaemon(homedir(), daemon)) throw new HttpError(409, 'rebind_target_not_registered');
      if (
        apply &&
        (!expectedTarget || expectedTarget.daemonKey !== daemon.slug || !sameDaemon(daemon, expectedTarget.daemon))
      )
        throw new HttpError(409, 'rebind_target_changed');
      if (game.visibility === 'listed') {
        assertGameListable({ db: tx, config }, { ...game, githubPath: target.repo.path }, daemon.checkoutPath);
      }

      if (apply) {
        if (!exists) tx.insert(schema.gameDaemons).values(daemon).run();
        tx.update(schema.games)
          .set({
            githubOwner: target.repo.owner,
            githubRepo: target.repo.name,
            githubPath: target.repo.path,
            repoUrl: `https://github.com/${repo}`,
            repoVisibility: target.repoVisibility,
          })
          .where(eq(schema.games.id, gameId))
          .run();
        if (daemonRowForGame(tx, gameId)?.slug !== daemon.slug) throw new HttpError(409, 'repo_daemon_ambiguous');
        if (game.repoVisibility !== target.repoVisibility) invalidateArtifactGrants(tx, 'game', gameId);
      }

      return {
        slug,
        plan,
        daemonKey: daemon.slug,
        daemon: { checkoutPath: daemon.checkoutPath, port: daemon.port, unit: daemon.unit, envFile: daemon.envFile },
        applied: apply,
      };
    },
    { behavior: apply ? 'immediate' : 'deferred' },
  );
}

/** Checks the move, then the platform's access to its target, and only then applies it. */
export async function rebindWithAccess(deps: AppDeps, slug: string, request: Request) {
  const preview = rebindOperatorGame(deps, slug, { ...request, apply: false });
  const access = await checkRebindAccess(deps, request.target.repo);
  if (!request.apply) return { ...preview, access };
  if (!request.allowMissingAccess && Object.values(access).includes('missing'))
    throw new HttpError(409, 'rebind_access_missing', undefined, { access });
  return { ...rebindOperatorGame(deps, slug, request), access };
}
