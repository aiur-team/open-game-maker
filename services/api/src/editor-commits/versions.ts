import { schema } from '@ogm/db';
import { buildSwitchFrom } from '@ogm/design-log';
import { and, asc, eq, getTableColumns, gt, isNotNull, isNull, ne, or } from 'drizzle-orm';

import type { AppDeps } from '../app/types.js';
import { mergedVersions, takenOffer } from '../branches/merged-versions.js';
import { noteAttention } from '../builds/attention.js';
import { FsBaseDocSource, type BaseDocSource } from '../design/base-doc.js';
import { snapshotAt } from '../design/snapshot.js';
import { readTransactions } from '../design/store.js';
import { pauses, reasonOf, TOO_LONG_MS, type CommitOptions } from './retry.js';

const { branches, builds, designTransactions, games } = schema;
type Version = typeof branches.$inferSelect;
type Deps = Pick<AppDeps, 'db' | 'sqlite' | 'config' | 'log'>;

/** The commit whose files the version plays with: where it started, or where a build that it moved to is from. */
function sourceCommit({ db, sqlite }: Deps, version: Version): string | null {
  const parent = db.select().from(branches).where(eq(branches.id, version.forkParentBranchId!)).get();
  const moved = readTransactions(sqlite, version.id, 0, Number.MAX_SAFE_INTEGER).some((tx) => buildSwitchFrom(tx));
  if (version.forkGitSha && parent?.name === 'main' && !moved) return version.forkGitSha;
  const build = db.select().from(builds).where(eq(builds.id, version.latestBuildId!)).get();
  return build?.gitSha ?? version.forkGitSha;
}

/**
 * Commits what was changed in a version to a branch of its own (#4912), named by the version's id: its name and who
 * made it stay in the studio. A version that nobody changed has no branch.
 */
export function versionCommitter(deps: Deps, options: CommitOptions & { source?: BaseDocSource }) {
  const { db, sqlite } = deps;
  const { commit, now = Date.now, tell = (text) => noteAttention(deps, text) } = options;
  const { source = new FsBaseDocSource(deps.config.gamesRoot) } = options;
  const paused = pauses(now);
  const update = (id: string, values: Partial<Version>) =>
    db.update(branches).set(values).where(eq(branches.id, id)).run();
  const time = () => new Date(now()).toISOString();

  /** Why it couldn't be committed; undefined when it was. */
  async function commitVersion(version: Version, unreleased: { unreleased?: true }): Promise<string | undefined> {
    const from = sourceCommit(deps, version);
    if (!from) return 'the commit it started from is not known';
    const { rev, doc } = await snapshotAt(sqlite, source, version.id);
    const result = await commit.execute({
      kind: 'save_version',
      ...{ gameId: version.gameId, branch: version.gitRef, from, design: JSON.stringify(doc) },
      ...(version.gitSha ? { head: version.gitSha } : {}),
      ...unreleased,
      ...mergedVersions(sqlite, version.id, version.gitRev, rev),
      ...takenOffer(sqlite, version.id, version.gitRev, rev),
    });
    if (result.ok) {
      update(version.id, { gitSha: result.sha, gitRev: rev, changedOutsideAt: null, gitToldAt: null });
      return undefined;
    }
    if (result.outside && version.changedOutsideAt === null) {
      update(version.id, { changedOutsideAt: time(), gitToldAt: null });
      Object.assign(version, { changedOutsideAt: time(), gitToldAt: null });
    }
    return reasonOf(result);
  }

  async function tellOnce(version: Version, reason: string): Promise<void> {
    if (version.gitToldAt !== null) return;
    const waits = and(eq(designTransactions.branchId, version.id), gt(designTransactions.rev, version.gitRev));
    const first = db.select().from(designTransactions).where(waits).orderBy(asc(designTransactions.rev)).get();
    const late = first !== undefined && now() - Date.parse(first.createdAt) >= TOO_LONG_MS;
    if (version.changedOutsideAt === null && !late) return;
    const what =
      version.changedOutsideAt === null ? 'has waited over an hour for its commit' : 'is no longer committed';
    if (await tell(`version ${version.id} of game ${version.gameId} ${what}: ${reason.slice(0, 300)}`))
      update(version.id, { gitToldAt: time() });
  }

  return async function commitVersions(only?: string): Promise<void> {
    const waiting = db
      .select({ version: getTableColumns(branches), letIn: games.unreleasedInGit })
      .from(branches)
      .innerJoin(games, eq(games.id, branches.gameId))
      .where(
        and(
          ...[isNotNull(games.githubRepo), isNotNull(games.githubPath)],
          ...[ne(branches.name, 'main'), isNotNull(branches.forkParentBranchId), isNotNull(branches.latestBuildId)],
          only === undefined ? undefined : eq(branches.id, only),
          gt(branches.headRev, branches.gitRev),
          /* In a repository that everyone can read a version stays in the studio: a release holds what is in Main. */
          or(eq(games.repoVisibility, 'private'), games.unreleasedInGit),
          /* Nobody goes on with an archived one, so what came from outside stays there. */
          or(isNull(branches.changedOutsideAt), eq(branches.status, 'active')),
        ),
      )
      .all();
    for (const { version, letIn } of waiting) {
      if (paused.holds(version.id)) continue;
      const reason = await commitVersion(version, letIn ? {} : { unreleased: true }).catch(
        (error: unknown) => (error as Error).message,
      );
      if (reason === undefined) {
        paused.worked(version.id);
        continue;
      }
      paused.failed(version.id);
      deps.log({ event: 'version_commit_failed', gameId: version.gameId, branchId: version.id, reason });
      await tellOnce(version, reason);
    }
  };
}
