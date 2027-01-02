import { eq } from 'drizzle-orm';
import { Notification as NotificationSchema, type Notification } from '@ogm/contracts';
import { schema } from '@ogm/db';

import type { AppDeps } from '../app/types.js';
import { ownerIds } from '../games/games.js';
import { insertNotification, toldNow } from '../notify/store.js';
import { lateBuildPrefix } from './newer-build.js';

// Scan completed planner children, rather than the planner or the starter build: only a tested, landed build counts.
// The first-playable child's build is the milestone; once that child failed, the plan's next tested build is (#5138).
// A child whose own build arrived late counts through the newer build that holds its work.
export function createFirstPlayableNotifier(deps: AppDeps, deliver: (notification: Notification) => Promise<void>) {
  let running = false;
  return async () => {
    if (running) return;
    running = true;
    try {
      deps.sqlite
        .transaction(() => {
          const candidates = deps.sqlite
            .prepare(
              `
          SELECT g.id AS gameId, g.owner_id AS ownerId, g.title AS title, b.id AS buildId, j.id AS jobId
          FROM (
            SELECT id AS build_id, job_id FROM builds
            UNION ALL SELECT value, substr(key, length(@late) + 1) FROM app_meta WHERE substr(key, 1, length(@late)) = @late
          ) made
          JOIN builds b ON b.id = made.build_id
          JOIN jobs j ON j.id = made.job_id AND j.game_id = b.game_id
          JOIN jobs parent ON parent.game_id = j.game_id AND parent.kind = 'new_game'
            AND substr(j.idempotency_key, 1, length(parent.id) + 9) = 'planner:' || parent.id || ':'
          JOIN games g ON g.id = b.game_id
          WHERE b.status = 'tested' AND b.artifact = 'present' AND j.state = 'done' AND g.owner_id IS NOT NULL
            AND json_valid(j.plan) AND (json_extract(j.plan, '$._firstPlayable') = 1 OR EXISTS (
              SELECT 1 FROM jobs first WHERE first.game_id = j.game_id AND first.state IN ('failed', 'cancelled')
                AND substr(first.idempotency_key, 1, length(parent.id) + 9) = 'planner:' || parent.id || ':'
                AND json_valid(first.plan) AND json_extract(first.plan, '$._firstPlayable') = 1
            ))
          ORDER BY b.created_at, b.rowid
        `,
            )
            .all({ late: lateBuildPrefix }) as {
            gameId: string;
            ownerId: string;
            title: string;
            buildId: string;
            jobId: string;
          }[];
          const exists = deps.sqlite.prepare(`
          SELECT 1 FROM notifications WHERE kind = 'build.done'
            AND json_valid(data_json) AND json_extract(data_json, '$.firstPlayableGameId') = ? LIMIT 1
        `);
          for (const candidate of candidates) {
            if (exists.get(candidate.gameId)) continue;
            for (const userId of ownerIds(deps.db, { id: candidate.gameId, ownerId: candidate.ownerId }))
              insertNotification(deps.sqlite, {
                userId,
                kind: 'build.done',
                title: 'Your game is playable',
                body: candidate.title,
                url: `/play/${candidate.gameId}`,
                data: {
                  firstPlayableGameId: candidate.gameId,
                  buildId: candidate.buildId,
                  jobId: candidate.jobId,
                  deliveryPending: 1,
                },
              });
          }
        })
        .immediate();

      const pending = deps.db
        .select()
        .from(schema.notifications)
        .where(eq(schema.notifications.kind, 'build.done'))
        .all();
      for (const row of pending) {
        try {
          const data = JSON.parse(row.dataJson ?? '{}') as Record<string, string | number>;
          if (typeof data.firstPlayableGameId !== 'string' || data.deliveryPending !== 1) continue;
          const notification = NotificationSchema.parse({
            id: row.id,
            userId: row.userId,
            kind: row.kind,
            title: row.title,
            body: row.body,
            ...(row.url === null ? {} : { url: row.url }),
            data,
            createdAt: row.createdAt,
            readAt: row.readAt,
          });
          await deliver(notification);
          deps.db
            .update(schema.notifications)
            .set({ dataJson: JSON.stringify({ ...data, ...toldNow() }) })
            .where(eq(schema.notifications.id, row.id))
            .run();
        } catch (error) {
          deps.log({ event: 'first_playable_notification_error', error: (error as Error).name });
        }
      }
    } finally {
      running = false;
    }
  };
}
