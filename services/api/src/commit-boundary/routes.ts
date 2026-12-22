import { Hono } from 'hono';
import type { Context } from 'hono';

import { boundaryProfileTerms, gameFolder, ROOT_GAME_PATH } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { asc, eq, isNotNull, sql } from 'drizzle-orm';

import { HttpError } from '../app/errors.js';
import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings } from '../app/types.js';
import { hadFileGrants, noteFileGrants } from '../games/file-grants.js';

export const prefix = '/internal';

function requireCommitService(c: Context<ApiBindings>): void {
  const principal = requirePrincipal(c, ['service']);
  if (principal.service !== 'commit') throw new HttpError(403, 'forbidden');
}

const repositoryColumns = {
  gameId: schema.games.id,
  owner: schema.games.githubOwner,
  name: schema.games.githubRepo,
  visibility: schema.games.repoVisibility,
  path: schema.games.githubPath,
  slug: schema.games.slug,
};

type RepositoryRow = {
  gameId: string;
  owner: string | null;
  name: string | null;
  visibility: 'private' | 'public';
  path: string | null;
  slug: string | null;
};

// The registry stores an assigned repository when present; older rows fall back to the instance repository.
function registeredRepository(
  row: (RepositoryRow & { test: boolean; repoUrl: string | null }) | undefined,
  instanceRepo: { owner: string; name: string },
): {
  gameId: string;
  owner: string;
  name: string;
  visibility: 'private' | 'public';
  path: string;
  slug: string;
} {
  if (row === undefined) throw new HttpError(404, 'game_not_found');
  const slug = row.slug;
  if (slug === null) throw new HttpError(404, 'game_repository_not_registered');
  // Test games are provisioned in the instance, including unfinished creates with a previously assigned repository.
  const unprovisionedTest = row.test && row.repoUrl === null;
  return {
    gameId: row.gameId,
    owner: unprovisionedTest ? instanceRepo.owner : (row.owner ?? instanceRepo.owner),
    name: unprovisionedTest ? instanceRepo.name : (row.name ?? instanceRepo.name),
    visibility: row.visibility,
    path: row.path ?? gameFolder(slug),
    slug,
  };
}

const routes = new Hono<ApiBindings>()
  .get('/games/active-repos', (c) => {
    requireCommitService(c);
    const { db } = c.get('deps');
    const repositories = db
      .select(repositoryColumns)
      .from(schema.games)
      .where(isNotNull(schema.games.githubOwner))
      .orderBy(asc(schema.games.id))
      .all()
      .filter(
        (repo): repo is RepositoryRow & { owner: string; name: string; path: string; slug: string } =>
          repo.owner !== null && repo.name !== null && repo.path !== null && repo.slug !== null,
      );
    for (const repo of repositories) if (repo.path === ROOT_GAME_PATH) noteFileGrants(db, repo);
    return c.json({ repositories });
  })
  .get('/games/:id/repo', (c) => {
    requireCommitService(c);
    const { db, config } = c.get('deps');
    const row = db
      .select({ ...repositoryColumns, test: schema.games.test, repoUrl: schema.games.repoUrl })
      .from(schema.games)
      .where(eq(schema.games.id, c.req.param('id')))
      .get();
    const repository = registeredRepository(row, config.instanceRepo);
    return c.json({ ...repository, ...(hadFileGrants(db, repository.gameId) ? { hadFileGrants: true } : {}) });
  })
  .get('/games/:id/pii-terms', (c) => {
    requireCommitService(c);
    const deps = c.get('deps');
    const game = deps.db
      .select({ id: schema.games.id })
      .from(schema.games)
      .where(eq(schema.games.id, c.req.param('id')))
      .get();
    if (game === undefined) throw new HttpError(404, 'game_not_found');

    // Accounts are not grouped (core#2272), so any account may touch any game's history. Read QA provenance with the profile.
    const normalizedEmail = sql`lower(trim(${schema.user.email}))`;
    const profiles = deps.db
      .select({
        name: schema.user.name,
        email: schema.user.email,
        addedBy: schema.allowedUsers.addedBy,
        qaEmail: schema.qaUsers.email,
      })
      .from(schema.user)
      .leftJoin(schema.allowedUsers, eq(schema.allowedUsers.email, normalizedEmail))
      .leftJoin(schema.qaUsers, eq(schema.qaUsers.email, normalizedEmail))
      .orderBy(asc(schema.user.name))
      .all();
    return c.json({ terms: boundaryProfileTerms(profiles) });
  });

export default routes;
