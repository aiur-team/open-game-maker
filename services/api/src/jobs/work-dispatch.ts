import {
  createGitHubWorkRunner,
  createRunLogHistory,
  createWorkerBusy,
  createWorkerActiveAt,
  createStillReader,
  createWorkerStartedAt,
  createWorkerStop,
  createWorkerWake,
  createWorkEventLog,
  githubRequest,
  workRunnerIntake,
  type Fleet,
  type IntakeDeps,
  type IssuesClient,
} from '@ogm/builder';
import { ConfigError, loadEnv } from '@ogm/config';
import type { WorkRunner } from '@ogm/contracts';

import type { AppDeps } from '../app/types.js';
import { deliverCardDismissals } from '../card-reviews/dismissal.js';
import { markRunning, type LifecycleDeps } from './spend-cap.js';
import { markJobTerminal } from './terminal.js';
import { dispatchWorkVerdicts } from '../review-rounds/work-verdicts.js';
import { startWorkPoller } from './work-poller.js';

// `github` (default): app-filed work waits in GitHub labels for the NUC fleet tick; `aiur`: per-game daemons dispatch.
// `OGM_RUN_LOGS_DIR`: the launcher's per-ticket state. The runner reads its run logs back as each task's history
// (#3518), its workers' stills (#2955), its unit names to stop a cancelled ticket's worker (#3667) and its run times for
// the turnaround clock, and leaves a wake file there so new work starts before the next tick (#3313).
const workEnvSpec = {
  OGM_WORK_RUNNER: { kind: 'string', default: 'github' },
  OGM_RUN_LOGS_DIR: { kind: 'path', required: false },
} as const;

type Loop = { start(): void; stop(): void };

type DispatchDeps = {
  issues: IssuesClient;
  fleet: Pick<Fleet, 'ensureDaemon' | 'daemonFor'>;
  lifecycle: LifecycleDeps;
  log: (entry: Record<string, unknown>) => void;
};

/**
 * Who works app-filed tickets: the GitHub label queue the NUC fleet tick launches from (`github`, #3428), or the
 * per-game aiur daemons (`aiur`). Returns intake's daemon/spend-cap/queue seams, and a start for intake and the
 * progress poller.
 */
export function createWorkDispatch(
  deps: AppDeps,
  env: { OGM_INTAKE_GITHUB_TOKEN: string },
  input: DispatchDeps,
): {
  intake: Pick<IntakeDeps, 'backend' | 'fleet' | 'aiurForGame' | 'issues'>;
  start: (intake: Loop, aiurOn: boolean) => () => void;
} {
  const { OGM_WORK_RUNNER: mode, OGM_RUN_LOGS_DIR: runLogs } = loadEnv('api', workEnvSpec);
  if (mode !== 'github' && mode !== 'aiur')
    throw new ConfigError('api', [], [{ name: 'OGM_WORK_RUNNER', reason: 'must be github or aiur' }]);
  if (mode === 'aiur') {
    return {
      intake: {
        backend: 'aiur',
        fleet: input.fleet,
        issues: input.issues,
        async aiurForGame(daemonSlug) {
          const running = await input.fleet.daemonFor(daemonSlug);
          if (!running) throw new Error(`Aiur daemon ${daemonSlug} is unavailable`);
          return running.client;
        },
      },
      // aiur dispatch files through the daemons, so intake runs only while aiur is on (#3427).
      start: (intake, aiurOn) => (aiurOn ? (intake.start(), () => intake.stop()) : () => undefined),
    };
  }
  const request = githubRequest(env.OGM_INTAKE_GITHUB_TOKEN);
  const wakeWorker = runLogs ? createWorkerWake(runLogs, input.log) : undefined;
  const github = createGitHubWorkRunner({
    issues: input.issues,
    request,
    events: createWorkEventLog(deps.db),
    ...(runLogs
      ? {
          history: createRunLogHistory(runLogs),
          stopWorker: createWorkerStop(runLogs, input.log),
          wakeWorker,
          workerStartedAt: createWorkerStartedAt(runLogs),
        }
      : {}),
  });
  const runner: WorkRunner = { ...github, ...(runLogs ? createStillReader(runLogs) : {}) };
  deps.registry.workRunner = runner;
  deps.registry.workerBusy = runLogs ? createWorkerBusy(runLogs) : null;
  deps.registry.workerActiveAt = runLogs ? createWorkerActiveAt(runLogs) : null;
  return {
    intake: workRunnerIntake(
      runner,
      input.issues,
      request,
      `${deps.config.instanceRepo.owner}/${deps.config.instanceRepo.name}`,
      wakeWorker,
    ),
    // The label queue needs no daemon: intake files app jobs even with aiur off, or they are accepted but never filed.
    start: (intake, aiurOn) => {
      intake.start();
      const stopPoller = startWorkPoller({
        db: deps.db,
        runner,
        aiurOn,
        markRunning: (jobId) => void markRunning(input.lifecycle, jobId),
        // A runner job releases its reservation here; an aiur job keeps it until aiur reports the cost.
        markTerminal: (jobId, state) => markJobTerminal(input.lifecycle, jobId, state),
        log: input.log,
      });
      // Review verdicts on app-filed tickets: the aiur review sync runs only while aiur is on (#3432).
      let delivering = false;
      const verdicts = setInterval(() => {
        if (delivering) return;
        delivering = true;
        void dispatchWorkVerdicts({ db: deps.db, runner, log: input.log }).finally(() => (delivering = false));
      }, 60_000);
      verdicts.unref();
      let dismissing = false;
      const dismissals = setInterval(() => {
        if (dismissing) return;
        dismissing = true;
        void deliverCardDismissals({ db: deps.db, runner, log: input.log }).finally(() => (dismissing = false));
      }, 10_000);
      dismissals.unref();
      return () => (intake.stop(), stopPoller(), clearInterval(verdicts), clearInterval(dismissals));
    },
  };
}
