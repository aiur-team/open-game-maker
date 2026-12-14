import type { Notification } from '@ogm/contracts';
import { AiurHttpError } from '@ogm/aiur-client';

import type { AppDeps } from '../app/types.js';
import { insertNotification } from '../notify/store.js';
import { hasRecentReviewNotification } from '../review-rounds/notification-cooldown.js';

// "Your review is ready", "X is live" and "stalled: cause, action, ETA" reach the owner's phone as one push each
// (#854 Notify). aiur publishes them on the core daemon as `operator.notify.<kind>` (aiur-team/aiur#8034); this reads
// that feed and sends each once. In the app they stay out of the toasts: the thread's badge is the only sign (#878).
export const EXECUTOR_NOTIFY_TOPIC = 'operator.notify.*';
const KINDS = new Set(['review_ready', 'live', 'stalled', 'info']);
const PAGE = 100;
// A notice older than this is history, not news: a restart or a first deploy does not replay it.
const MAX_AGE_MS = 60 * 60 * 1000;
// How far back a fresh process looks, so a notice published while it restarted still arrives.
const LOOKBACK = 200;
const RETRY_UNAVAILABLE_MS = 10 * 60 * 1000;
// A read slower than this means the daemon is struggling; the next pass waits this long instead of 30 s.
const SLOW_READ_MS = 5_000;
const SLOW_BACKOFF_MS = 5 * 60 * 1000;

function text(value: unknown, max: number): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : undefined;
}

function sent(deps: AppDeps, key: string): boolean {
  return (
    deps.sqlite
      .prepare(
        "SELECT 1 FROM notifications WHERE kind = 'executor.notify' AND json_extract(data_json, '$.eventKey') = ? LIMIT 1",
      )
      .get(key) !== undefined
  );
}

export function createExecutorNotifier(
  deps: AppDeps,
  options: { deliver(notification: Notification): Promise<void>; now?: () => Date },
) {
  let after: number | undefined;
  let running = false;
  let retryAt = 0;
  let unavailableCode: string | undefined;
  return async () => {
    const client = deps.registry.coreAiurClient;
    const owner = deps.config.instanceOwnerId;
    if (!client || !owner || running || (options.now?.() ?? new Date()).getTime() < retryAt) return;
    running = true;
    try {
      const clock = () => (options.now?.() ?? new Date()).getTime();
      let readMs = 0;
      const read = async (from: number | undefined, limit: number) => {
        const started = clock();
        try {
          return await client.events(from, limit, [EXECUTOR_NOTIFY_TOPIC]);
        } finally {
          readMs += clock() - started;
        }
      };
      if (after === undefined) {
        // No `after` reads at the head; `after: 0` would make the daemon replay its whole journal.
        const head = await read(undefined, 1);
        after = Math.max(0, head.head_seq - LOOKBACK);
      }
      const now = options.now?.() ?? new Date();
      for (;;) {
        const from: number = after;
        const page = await read(from, PAGE);
        for (const record of page.records) {
          if (record.type === 'reset') {
            after = record.head_seq;
            continue;
          }
          if (record.type !== 'event' && record.type !== 'gap') continue;
          after = Math.max(after, record.seq);
          if (record.type !== 'event') continue;
          const kind = record.topic.slice('operator.notify.'.length);
          if (!record.topic.startsWith('operator.notify.') || !KINDS.has(kind)) continue;
          const at = Date.parse(text(record.payload.created_at, 40) ?? record.occurred_at ?? record.observed_at);
          if (!Number.isFinite(at) || now.getTime() - at > MAX_AGE_MS) continue;
          const key = `${page.instance}:${record.id}`;
          if (sent(deps, key)) continue;
          const ticket = record.payload.ticket;
          const reviewTicketKey =
            kind === 'review_ready' && (typeof ticket === 'string' || typeof ticket === 'number')
              ? `core:${String(ticket)}`
              : undefined;
          if (reviewTicketKey && hasRecentReviewNotification(deps.db, owner, reviewTicketKey, now)) continue;
          const notification = insertNotification(
            deps.sqlite,
            {
              userId: owner,
              kind: 'executor.notify',
              title: text(record.payload.title, 120) ?? kind.replace('_', ' '),
              body: text(record.payload.body, 400) ?? '',
              // The app, not the link aiur names: everything the owner needs is in the app.
              url: '/all',
              data: {
                eventKey: key,
                notice: kind,
                ...(typeof ticket === 'string' || typeof ticket === 'number' ? { ticket: String(ticket) } : {}),
                ...(reviewTicketKey ? { reviewTicketKey } : {}),
              },
            },
            { now },
          );
          try {
            await options.deliver(notification);
          } catch (error) {
            deps.log({ event: 'executor_notify_delivery_error', error: (error as Error).name });
          }
        }
        if (page.records.length < PAGE) {
          // A short page scanned the journal through head_seq: start there next time, not at the last notice, or a
          // rare topic makes every pass rescan everything since it last fired.
          if (!page.records.some((record) => record.type === 'reset')) after = Math.max(after, page.head_seq);
          break;
        }
        if (after <= from) break;
      }
      unavailableCode = undefined;
      retryAt = readMs > SLOW_READ_MS ? clock() + SLOW_BACKOFF_MS : 0;
    } catch (error) {
      if (error instanceof AiurHttpError && ['topic_not_exported', 'feature_disabled'].includes(error.code)) {
        if (unavailableCode !== error.code) {
          deps.log({ event: 'executor_notify_error', error: error.name, status: error.status, code: error.code });
        }
        unavailableCode = error.code;
        retryAt = (options.now?.() ?? new Date()).getTime() + RETRY_UNAVAILABLE_MS;
        return;
      }
      throw error;
    } finally {
      running = false;
    }
  };
}
