import type { AppDeps } from '../app/types.js';
import { switchBranchBuild } from '../design/reapply.js';
import type { getDesignRuntime } from '../design/routes.js';
import { resolveBranch, StaleBaseRev } from '../design/store.js';

// A creator's edit can move the head while the switch computes, so recompute against the new head.
export async function switchToBuild(
  deps: AppDeps,
  design: ReturnType<typeof getDesignRuntime>,
  gameId: string,
  branchId: string,
  buildId: string,
) {
  for (let attempt = 1; ; attempt += 1) {
    const branch = resolveBranch(deps.sqlite, gameId, branchId);
    try {
      return await switchBranchBuild(deps.sqlite, design.source, branch, buildId, {
        actor: 'system:builder',
        token: 0,
      });
    } catch (error) {
      if (!(error instanceof StaleBaseRev) || attempt === 3) throw error;
    }
  }
}
