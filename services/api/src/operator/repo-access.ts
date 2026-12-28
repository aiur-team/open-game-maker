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
 * Whether the API's GitHub identity can read a game's tickets (#4549): `denied` only when GitHub refuses it the
 * repository. The operator gets one line for each repository; the log never names one, since it may be private.
 */
export async function checkRepoAccess(deps: AppDeps, repo: Repository): Promise<{ repoAccess?: 'denied' }> {
  const readable = await deps.registry.reviewRepoReadable?.(`${repo.owner}/${repo.name}`).catch(() => undefined);
  if (readable) repoAnswered(deps, repo);
  if (readable !== false) return {};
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
  return { repoAccess: 'denied' };
}
