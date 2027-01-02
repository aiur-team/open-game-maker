import { ROOT_GAME_PATH, type Notification } from '@ogm/contracts';
import { schema, type Db } from '@ogm/db';
import { and, eq, isNotNull, sql } from 'drizzle-orm';

import type { AppDeps } from '../app/types.js';
import { invalidateArtifactGrants } from '../artifacts/session-grants.js';
import { readRepositoryVisibility } from '../game-source/commit-reads.js';
import { getNotifyRuntime } from '../notify/routes.js';
import { insertNotification } from '../notify/store.js';
import { unreleasedInRepository } from '../operator/unreleased-work.js';
import { ownerIds } from './games.js';

const { games } = schema;
/** Who can read the shared repository of an instance is its operator's choice, not news to a game's owner. */
const known = and(eq(games.repoVisibility, 'private'), eq(games.githubPath, ROOT_GAME_PATH));
const EVERY_MS = 5 * 60_000;
/** What a notification holds at most. */
const TITLE = 120;
const BODY = 400;
const repository = sql<string>`lower(${games.githubOwner} || '/' || ${games.githubRepo})`;

function readable(names: string[]): string {
  if (!names.length) return 'Everyone can read its files.';
  const text = (shown: number) => {
    const rest = names.length - shown;
    return `Everyone can read its unreleased work: ${names.slice(0, shown).join(', ')}${rest ? ` and ${rest} more` : ''}.`;
  };
  let shown = names.length;
  while (text(shown).length > BODY) shown -= 1;
  return text(shown);
}

function unreleasedNames(db: Pick<Db, 'select'>, gameId: string): string[] {
  const { versions, draftScenes, offers } = unreleasedInRepository(db, eq(games.id, gameId));
  return [
    ...versions.filter(({ status }) => status !== 'merged').map(({ version }) => version),
    ...draftScenes.map(({ name, scene }) => name || scene),
    ...offers.map(({ offer }) => offer),
  ];
}

/** The record and the notices change together, so each owner is told once, also after a restart. */
function recordPublic({ db, sqlite }: AppDeps, key: string): Notification[] {
  return db.transaction(
    (tx) => {
      const turned = tx
        .select()
        .from(games)
        .where(and(sql`${repository} = ${key}`, known))
        .all();
      return turned.flatMap((game) => {
        tx.update(games).set({ repoVisibility: 'public' }).where(eq(games.id, game.id)).run();
        invalidateArtifactGrants(tx, 'game', game.id);
        const end = ' is public on GitHub now';
        const notice = {
          kind: 'review.reminder' as const,
          title: `${game.title.slice(0, TITLE - end.length)}${end}`,
          body: readable(unreleasedNames(tx, game.id)),
          ...(game.slug ? { url: `/${encodeURIComponent(game.slug)}` } : {}),
          data: { gameId: game.id },
        };
        return ownerIds(tx, game).map((userId) => insertNotification(sqlite, { userId, ...notice }));
      });
    },
    { behavior: 'immediate' },
  );
}

/** Notices when a repository that the studio knows as private was made public on GitHub itself (#4963). */
export function repositoryWatcher(deps: AppDeps) {
  return async function look(): Promise<void> {
    const places = deps.db
      .select({ key: repository, owner: games.githubOwner, name: games.githubRepo })
      .from(games)
      .where(and(known, isNotNull(games.githubOwner), isNotNull(games.githubRepo)))
      .groupBy(repository)
      .all();
    let unknown = 0;
    for (const { key, owner, name } of places) {
      const visibility = await readRepositoryVisibility(deps, owner!, name!);
      if (visibility === 'unknown') unknown += 1;
      if (visibility !== 'public') continue;
      try {
        for (const notice of recordPublic(deps, key)) await getNotifyRuntime(deps).deliverStored(notice);
      } catch (error) {
        deps.log({ event: 'repository_watch_error', reason: (error as Error).message });
      }
    }
    if (unknown) deps.log({ event: 'repository_visibility_unknown', repositories: unknown });
  };
}

export function startRepositoryWatch(deps: AppDeps): () => void {
  const look = repositoryWatcher(deps);
  let busy = false;
  const timer = setInterval(() => {
    if (busy) return;
    busy = true;
    void look()
      .catch((error: unknown) => deps.log({ event: 'repository_watch_error', reason: (error as Error).message }))
      .finally(() => (busy = false));
  }, EVERY_MS);
  timer.unref();
  return () => clearInterval(timer);
}
