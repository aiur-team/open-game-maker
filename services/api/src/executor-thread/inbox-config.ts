import { loadRoleEnv } from '../app/role-env.js';
import type { AppDeps } from '../app/types.js';

export const executorThreadEnvSpec = {
  OGM_EXECUTOR_INBOX: { kind: 'string', required: false },
} as const;

/** The Executor's inbox file, which its watcher reads. Unset, nothing is handed to the Executor. */
export function configureExecutorThread(deps: AppDeps, source?: Record<string, string | undefined>): void {
  const value = loadRoleEnv(executorThreadEnvSpec, source).OGM_EXECUTOR_INBOX;
  if (value) deps.config.executorInbox ??= value;
}
