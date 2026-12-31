import { eq } from 'drizzle-orm';
import type { Notification } from '@ogm/contracts';
import { schema, type Db, type Sqlite } from '@ogm/db';
import { reviewRecipients } from '../games/review-admin.js';
import { insertNotification } from '../notify/store.js';
import { markReminded } from './store.js';
import { reviewStalls } from './stalls.js';
import { isTaskRetired } from './task-links.js';

// Commit the reminder and its acknowledgement together, so retries cannot create a second inbox item.
export function queueReviewReminders(
  db: Db,
  sqlite: Sqlite,
  now: number,
  permitted: (gameId: string, ticket: string) => boolean = () => true,
  instanceOwnerId?: string,
): Notification[] {
  const notifications: Notification[] = [];
  for (const round of reviewStalls(db, now).creator) {
    if (!permitted(round.gameId, round.ticket) || isTaskRetired(db, round.gameId, 'round', round.id)) continue;
    const game = db.select().from(schema.games).where(eq(schema.games.id, round.gameId)).get();
    if (!game?.ownerId || !game.slug) continue;
    const sent = db.transaction((tx) => {
      if (!markReminded(tx, round.id, new Date(now).toISOString())) return [];
      return reviewRecipients(tx, game, instanceOwnerId).map((userId) =>
        insertNotification(
          sqlite,
          {
            userId,
            kind: 'review.reminder',
            title: 'A review is waiting',
            body: game.title,
            url: `/${encodeURIComponent(game.slug!)}/review`,
            data: { gameId: game.id, roundId: round.id },
          },
          { now: new Date(now) },
        ),
      );
    });
    notifications.push(...sent);
  }
  return notifications;
}
