import type { Notification } from '@ogm/contracts';
import type { Sqlite } from '@ogm/db';

import type { GameRow } from '../games/games.js';
import { insertNotification, stableNoticeId } from '../notify/store.js';
import type { NewRevision } from './commit-client.js';

const KIND = 'upstream.update';
/** What a notification's title holds at most. */
const TITLE = 120;

type Answer = 'later' | 'integrate';

/** One notice for each account, game and revision. It is also the record of what that account answered. */
const noticeId = (userId: string, gameId: string, revision: string) => stableNoticeId([KIND, userId, gameId, revision]);

function answerOf(sqlite: Sqlite, id: string): { answer: string | null } | undefined {
  return sqlite
    .prepare("SELECT json_extract(data_json, '$.answer') AS answer FROM notifications WHERE id = ?")
    .get(id) as { answer: string | null } | undefined;
}

export function isDeferred(sqlite: Sqlite, userId: string, gameId: string, revision: string): boolean {
  return answerOf(sqlite, noticeId(userId, gameId, revision))?.answer === 'later';
}

/** Notices about other revisions of this game are over: a newer one replaces them, or the game has caught up. */
export function endOlderNotices(sqlite: Sqlite, userId: string, game: GameRow, revision = ''): void {
  sqlite
    .prepare(
      `UPDATE notifications SET read_at = ?
       WHERE user_id = ? AND kind = ? AND read_at IS NULL
         AND json_extract(data_json, '$.gameId') = ? AND json_extract(data_json, '$.revision') <> ?`,
    )
    .run(new Date().toISOString(), userId, KIND, game.id, revision);
}

const screenOf = (gameId: string) => `/all/game/${encodeURIComponent(gameId)}/source`;

/** Tells an owner of the game about a revision, unless they were told or have answered already. */
export function tellOwner(
  sqlite: Sqlite,
  userId: string,
  game: GameRow,
  update: NewRevision,
): Notification | undefined {
  const { currentRevision, upstreamRevision: revision, commits, latest } = update;
  const id = noticeId(userId, game.id, revision);
  if (answerOf(sqlite, id)) return undefined;
  const start = 'Original updated: ';
  const count = commits === 1 ? '1 new commit' : `${commits || 'Some'} new commits`;
  return insertNotification(
    sqlite,
    {
      userId,
      kind: KIND,
      title: `${start}${game.title.slice(0, TITLE - start.length)}`,
      body: `${count}, ${currentRevision.slice(0, 7)} → ${revision.slice(0, 7)}.${latest ? ` Latest: ${latest}` : ''}`,
      url: screenOf(game.id),
      data: { gameId: game.id, revision },
    },
    { id },
  );
}

/** An answer on the screen may come before the daily check found the revision. Then no notice follows. */
export function recordAnswer(sqlite: Sqlite, userId: string, game: GameRow, revision: string, answer: Answer): void {
  const id = noticeId(userId, game.id, revision);
  const readAt = new Date().toISOString();
  if (answerOf(sqlite, id)) {
    sqlite
      .prepare("UPDATE notifications SET read_at = ?, data_json = json_set(data_json, '$.answer', ?) WHERE id = ?")
      .run(readAt, answer, id);
    return;
  }
  insertNotification(
    sqlite,
    {
      userId,
      kind: KIND,
      title: 'Original updated',
      body: '',
      url: screenOf(game.id),
      data: { gameId: game.id, revision, answer },
      readAt,
    },
    { id },
  );
}
