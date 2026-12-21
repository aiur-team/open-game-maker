import type { AppDeps } from '../app/types.js';
import { reconcileReviewDeliveries } from '../commands/review-delivery.js';

export function startReviewDeliveryTimer(deps: AppDeps, interval: number): () => void {
  let running = false;
  const timer = setInterval(() => {
    if (running) return;
    running = true;
    void reconcileReviewDeliveries(deps)
      .catch((error: unknown) => deps.log({ event: 'command_review_reconcile_failed', error: (error as Error).name }))
      .finally(() => {
        running = false;
      });
  }, interval);
  return () => clearInterval(timer);
}
