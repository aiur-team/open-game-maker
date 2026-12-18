import {
  createGitHubWorkRunner,
  createWorkEventLog,
  githubRequest,
  workRunnerIntake,
  type Fleet,
  type IntakeDeps,
  type IssuesClient,
} from '@ogm/builder';

import type { AppDeps } from '../app/types.js';
import { markRunning, markTerminal, type LifecycleDeps } from './spend-cap.js';
import { startWorkPoller } from './work-poller.js';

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
  env: { OGM_WORK_RUNNER: string; OGM_INTAKE_GITHUB_TOKEN: string },
  input: DispatchDeps,
): { intake: Pick<IntakeDeps, 'fleet' | 'aiurForGame' | 'issues'>; start: () => () => void } {
  if (env.OGM_WORK_RUNNER !== 'github') {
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
  const runner = createGitHubWorkRunner({
    issues: input.issues,
    request: githubRequest(env.OGM_INTAKE_GITHUB_TOKEN),
    events: createWorkEventLog(deps.db),
  });
  deps.registry.workRunner = runner;
  return {
    intake: workRunnerIntake(runner, input.issues),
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
