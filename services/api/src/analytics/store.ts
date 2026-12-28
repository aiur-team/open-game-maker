import { randomUUID } from 'node:crypto';

import type { ActivityEvent } from '@ogm/contracts';
import { schema, type Db } from '@ogm/db';

export function storeActivity(
  db: Db,
  events: readonly ActivityEvent[],
  principal: { kind: 'job'; jobId: string } | { kind: 'user'; userId: string },
  now: Date,
): void {
  db.transaction((tx) => {
    tx.insert(schema.activityEvents)
      .values(
        events.map((event) => ({
          id: `i_${randomUUID()}`,
          ts: event.ts,
          receivedAt: now.toISOString(),
          gameId: event.gameId,
          jobId: event.jobId,
          aiurRunId: event.aiurRunId,
          attemptId: event.attemptId,
          actor: event.actor,
          activity: event.activity,
          boundary: event.boundary,
          source: event.source,
          metaJson: JSON.stringify(event.meta),
          principalKind: principal.kind,
          principalId: principal.kind === 'job' ? principal.jobId : principal.userId,
        })),
      )
      .run();
  });
}
