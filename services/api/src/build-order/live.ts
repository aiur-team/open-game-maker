import type { WorkFacts, WorkRunner } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';

import type { AppDeps } from '../app/types.js';
import { gameMediaBuilds } from '../games/media.js';
import { withTimeout } from '../worker-progress/work-view.js';

type Landed = NonNullable<WorkFacts['landed']>;

/**
 * Which of these commits the version that Play serves contains; undefined when that is not known. The default branch
 * only grows, so a version with one of them has every earlier one: halving the list takes a few comparisons, not one
 * for each step.
 */
export async function liveCommits(
  deps: AppDeps,
  runner: Pick<WorkRunner, 'contains'>,
  repository: string,
  gameId: string,
  landed: Landed[],
): Promise<Set<string> | undefined> {
  const buildId = landed.length ? gameMediaBuilds(deps, [gameId])[0]?.buildId : undefined;
  const build = buildId ? deps.db.select().from(schema.builds).where(eq(schema.builds.id, buildId)).get() : undefined;
  if (build?.status !== 'tested' || !runner.contains) return undefined;
  const oldestFirst = [...landed].sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).map(({ commit }) => commit);
  const count = async () => {
    let [low, high] = [0, oldestFirst.length];
    while (low < high) {
      const middle = (low + high) >> 1;
      if (await runner.contains!(repository, oldestFirst[middle]!, build.gitSha)) low = middle + 1;
      else high = middle;
    }
    return low;
  };
  try {
    return new Set(oldestFirst.slice(0, await withTimeout(count())));
  } catch {
    return undefined;
  }
}
