import type { Notification } from '@ogm/contracts';
import { AiurHttpError } from '@ogm/aiur-client';

import type { AppDeps } from '../app/types.js';
import { createExecutorNotifier } from './notify.js';
import { getNotifyRuntime } from '../notify/routes.js';

// The 30-second pass the API runs while aiur is on; a failed pass is logged and the next one tries again.
export function executorNotifyTick(
  deps: AppDeps,
  deliver: (notification: Notification) => Promise<void> = (notification) =>
    getNotifyRuntime(deps).deliverStored(notification),
): () => void {
  const notify = createExecutorNotifier(deps, { deliver });
  return () =>
    void notify().catch((error: unknown) =>
      deps.log({
        event: 'executor_notify_error',
        error: (error as Error).name,
        ...(error instanceof AiurHttpError ? { status: error.status, code: error.code } : {}),
      }),
    );
}
