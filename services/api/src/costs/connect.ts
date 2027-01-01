import { githubRequest } from '@ogm/builder';

import type { StudioEnv } from '../app/studio-clients.js';
import type { AppDeps } from '../app/types.js';
import type { LifecycleDeps } from '../jobs/spend-cap.js';
import { createActionsSwitch } from './actions-switch.js';
import { syncStops } from './sync.js';

type Env = Pick<StudioEnv, 'OGM_COST_STOPS_FILE' | 'OGM_INTAKE_GITHUB_TOKEN'>;

/** Gives the emergency stops their reach on this host, and takes up at once what was stopped before a restart. */
export function connectCostStops(deps: AppDeps, env: Env, lifecycle: LifecycleDeps): void {
  const { instanceRepo, coreRepo } = deps.config;
  const repos = [instanceRepo, coreRepo].flatMap((repo) => (repo ? [`${repo.owner}/${repo.name}`] : []));
  deps.registry.costStops = {
    file: env.OGM_COST_STOPS_FILE,
    actions: createActionsSwitch(deps.db, githubRequest(env.OGM_INTAKE_GITHUB_TOKEN), [...new Set(repos)]),
    lifecycle,
  };
  void syncStops(deps);
}
