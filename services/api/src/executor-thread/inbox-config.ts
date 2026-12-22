import { aiurOff } from '../app/aiur-switch.js';
import { loadRoleEnv } from '../app/role-env.js';
import type { AppDeps } from '../app/types.js';
import { recoverUnanswered } from './ogm-thread.js';

export const executorThreadEnvSpec = {
  OGM_EXECUTOR_INBOX: { kind: 'string', required: false },
  OGM_EXECUTOR_STATUS: { kind: 'string', required: false },
} as const;

/**
 * The Executor's inbox file, which its watcher reads; unset, nothing is handed to the Executor. While aiur is off,
 * messages a restart left unanswered are handed over at startup.
 */
export function configureExecutorThread(deps: AppDeps, source?: Record<string, string | undefined>): void {
  const env = loadRoleEnv(executorThreadEnvSpec, source);
  if (env.OGM_EXECUTOR_INBOX) deps.config.executorInbox ??= env.OGM_EXECUTOR_INBOX;
  if (env.OGM_EXECUTOR_STATUS) deps.config.executorStatus ??= env.OGM_EXECUTOR_STATUS;
  if (aiurOff(deps))
    void recoverUnanswered(deps).catch((error: unknown) =>
      deps.log({ event: 'executor_recover_failed', error: (error as Error).name }),
    );
}
