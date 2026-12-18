import {
  createGitHubWorkRunner,
  createWorkEventLog,
  githubRequest,
  workRunnerIntake,
  type Fleet,
  type IntakeDeps,
  type IssuesClient,
} from '@ogm/builder';
import { ConfigError, loadEnv } from '@ogm/config';

import type { AppDeps } from '../app/types.js';
import { markRunning, markTerminal, type LifecycleDeps } from './spend-cap.js';
import { startWorkPoller } from './work-poller.js';

// `github` (default): app-filed work waits in GitHub labels for the NUC fleet tick; `aiur`: per-game daemons dispatch.
const workEnvSpec = { OGM_WORK_RUNNER: { kind: 'string', default: 'github' } } as const;

type DispatchDeps = {
  issues: IssuesClient;
  fleet: Pick<Fleet, 'ensureDaemon' | 'daemonFor'>;
  lifecycle: LifecycleDeps;
  log: (entry: Record<string, unknown>) => void;
};

/**
 * Who works app-filed tickets: the GitHub label queue the NUC fleet tick launches from (`github`, #3428), or the
 * per-game aiur daemons (`aiur`). Returns intake's daemon/spend-cap/queue seams and the progress poller to start.
 */
export function createWorkDispatch(
  deps: AppDeps,
  env: { OGM_INTAKE_GITHUB_TOKEN: string },
  input: DispatchDeps,
): { intake: Pick<IntakeDeps, 'fleet' | 'aiurForGame' | 'issues'>; start: () => () => void } {
  const { OGM_WORK_RUNNER: mode } = loadEnv('api', workEnvSpec);
  if (mode !== 'github' && mode !== 'aiur')
    throw new ConfigError('api', [], [{ name: 'OGM_WORK_RUNNER', reason: 'must be github or aiur' }]);
  if (mode === 'aiur') {
    return {
      intake: {
        fleet: input.fleet,
        issues: input.issues,
        async aiurForGame(daemonSlug) {
          const running = await input.fleet.daemonFor(daemonSlug);
          if (!running) throw new Error(`Aiur daemon ${daemonSlug} is unavailable`);
          return running.client;
        },
      },
      start: () => () => undefined,
    };
  }
  const request = githubRequest(env.OGM_INTAKE_GITHUB_TOKEN);
  const runner = createGitHubWorkRunner({ issues: input.issues, request, events: createWorkEventLog(deps.db) });
  deps.registry.workRunner = runner;
  return {
    intake: workRunnerIntake(
      runner,
      input.issues,
      request,
      `${deps.config.instanceRepo.owner}/${deps.config.instanceRepo.name}`,
    ),
    start: () =>
      startWorkPoller({
        db: deps.db,
        runner,
        markRunning: (jobId) => void markRunning(input.lifecycle, jobId),
        // No aiur usage arrives to settle a deferred release, so the reservation is released at the terminal.
        markTerminal: (jobId, state) => void markTerminal(input.lifecycle, jobId, state),
        log: input.log,
      }),
  };
}
