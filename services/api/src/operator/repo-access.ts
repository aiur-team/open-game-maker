import type { RepositoryAccess } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';

import type { AppDeps } from '../app/types.js';
import { noteAttention } from '../builds/attention.js';

type Repository = { owner: string; name: string };

const reportedKey = ({ owner, name }: Repository) => `repo-unreadable:${owner}/${name}`.toLowerCase();

/** The repository answers: when its access is lost later, the operator hears it again. */
export function repoAnswered(deps: AppDeps, repo: Repository): void {
  deps.db
    .delete(schema.appMeta)
    .where(eq(schema.appMeta.key, reportedKey(repo)))
    .run();
}

/**
 * Whether the API's GitHub identity can read a game's tickets (#4549): `missing` only when GitHub refuses it the
 * repository. The operator gets one line for each repository; the log never names one, since it may be private.
 */
async function checkIssues(deps: AppDeps, repo: Repository): Promise<RepositoryAccess['issues']> {
  const readable = await deps.registry.reviewRepoReadable?.(`${repo.owner}/${repo.name}`).catch(() => undefined);
  if (readable) repoAnswered(deps, repo);
  if (readable !== false) return readable ? 'ok' : 'unknown';
  const reported = deps.db
    .insert(schema.appMeta)
    .values({ key: reportedKey(repo), value: new Date().toISOString() })
    .onConflictDoNothing()
    .run();
  if (reported.changes) {
    deps.log({ event: 'game_repository_unreadable' });
    const told = await noteAttention(
      deps,
      `github: the API's GitHub identity cannot read the issues of ${repo.owner}/${repo.name}; review rounds of its games wait until it can (runbook, "Register an existing game as an operator")`,
    );
    if (!told) repoAnswered(deps, repo);
  }
  return 'missing';
}

export async function checkRepoAccess(deps: AppDeps, repo: Repository): Promise<{ repoAccess?: 'denied' }> {
  return (await checkIssues(deps, repo)) === 'missing' ? { repoAccess: 'denied' } : {};
}

const stateOf = async (asked: Promise<boolean> | undefined) => {
  const answer = await asked?.catch(() => undefined);
  return answer === undefined ? 'unknown' : answer ? 'ok' : 'missing';
};

/** Everything a moved game's repository must give the platform (#4569). */
export async function checkRebindAccess(deps: AppDeps, repo: Repository): Promise<RepositoryAccess> {
  const { botCanWrite, githubInstallations } = deps.registry;
  const [issues, botWrite, app] = await Promise.all([
    checkIssues(deps, repo),
    stateOf(botCanWrite?.(`${repo.owner}/${repo.name}`)),
    stateOf(githubInstallations?.installedOn?.(repo.owner, repo.name)),
  ]);
  return { issues, botWrite, app };
}
