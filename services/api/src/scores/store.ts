import type { ScoreboardDef, ScoreListResponse } from '@ogm/contracts';
import { schema, type Db } from '@ogm/db';
import { eq } from 'drizzle-orm';

import type { AppDeps } from '../app/types.js';

type Sqlite = AppDeps['sqlite'];
type Score = typeof schema.gameScores.$inferSelect;
type BoardKey = Pick<ScoreboardDef, 'key' | 'order'>;

type StoredBest = {
  id: string;
  value: number;
};

type ScoredRow = StoredBest & {
  account_user_id: string;
  player_name: string;
  achieved_at: string;
  source: Score['source'];
  device_name: string | null;
  flagged: 0 | 1;
  rank: number;
};

const clean = "(s.flags = '' OR s.review = 'approved')";

function ranking(order: BoardKey['order']): string {
  const direction = order === 'asc' ? 'ASC' : 'DESC';
  return `s.value ${direction}, s.achieved_at ASC, s.id ASC`;
}

export function findScore(db: Db, id: string): Score | undefined {
  return db.select().from(schema.gameScores).where(eq(schema.gameScores.id, id)).get();
}

export function insertScore(db: Db, row: typeof schema.gameScores.$inferInsert): boolean {
  return (
    db.insert(schema.gameScores).values(row).onConflictDoNothing({ target: schema.gameScores.id }).run().changes === 1
  );
}

export function bestFor(
  sqlite: Sqlite,
  gameId: string,
  board: BoardKey,
  accountUserId: string,
  {
    includeFlagged = false,
    beforeDeviceQr,
  }: {
    includeFlagged?: boolean;
    beforeDeviceQr?: { device: string; seq: number };
  } = {},
): StoredBest | undefined {
  return sqlite
    .prepare<
      { gameId: string; boardKey: string; accountUserId: string; device: string | null; seq: number | null },
      StoredBest
    >(
      `SELECT s.id, s.value FROM game_scores s
       WHERE s.game_id = @gameId AND s.board_key = @boardKey AND s.account_user_id = @accountUserId AND s.review <> 'hidden'
       ${includeFlagged ? '' : `AND ${clean}`}
       AND (@device IS NULL OR s.source <> 'qr' OR s.device_id IS NOT @device OR s.client_seq < @seq)
       ORDER BY ${ranking(board.order)} LIMIT 1`,
    )
    .get({
      gameId,
      boardKey: board.key,
      accountUserId,
      device: beforeDeviceQr?.device ?? null,
      seq: beforeDeviceQr?.seq ?? null,
    });
}

export function scoredGames(sqlite: Sqlite, accountUserId: string): Set<string> {
  const rows = sqlite
    .prepare<[string], { game_id: string }>(
      `SELECT DISTINCT game_id FROM game_scores WHERE account_user_id = ? AND review <> 'hidden'`,
    )
    .all(accountUserId);
  return new Set(rows.map(({ game_id }) => game_id));
}

export function boardBests(sqlite: Sqlite, gameId: string, board: BoardKey, accountUserId: string) {
  const personal = bestFor(sqlite, gameId, board, accountUserId, { includeFlagged: true });
  const household = sqlite
    .prepare<[string, string], StoredBest>(
      `SELECT s.id, s.value FROM game_scores s
       WHERE s.game_id = ? AND s.board_key = ? AND s.review <> 'hidden' AND ${clean}
       ORDER BY ${ranking(board.order)} LIMIT 1`,
    )
    .get(gameId, board.key);
  return { personal, household };
}

export function deviceProfileBests(
  sqlite: Sqlite,
  gameId: string,
  board: BoardKey,
  device: { id: string; userId: string },
): { profileId: string; player: string; value: number }[] {
  return sqlite
    .prepare<[string, string, string, string], { profileId: string; player: string; value: number }>(
      `SELECT profileId, player, value FROM (
       SELECT s.profile_id AS profileId, s.player_name AS player, s.value,
         ROW_NUMBER() OVER (PARTITION BY s.profile_id ORDER BY ${ranking(board.order)}) AS position
       FROM game_scores s
       JOIN device_profiles p ON p.device_id = s.device_id AND p.profile_id = s.profile_id
       WHERE s.game_id = ? AND s.board_key = ? AND s.device_id = ?
         AND s.account_user_id = coalesce(p.user_id, ?) AND s.review <> 'hidden' AND ${clean}
     ) WHERE position = 1 ORDER BY profileId`,
    )
    .all(gameId, board.key, device.id, device.userId);
}

export function householdRank(sqlite: Sqlite, gameId: string, board: BoardKey, id: string): number | undefined {
  return sqlite
    .prepare<[string, string, string], { rank: number }>(
      `SELECT rank FROM (
        SELECT s.id, ROW_NUMBER() OVER (ORDER BY ${ranking(board.order)}) AS rank
        FROM game_scores s WHERE s.game_id = ? AND s.board_key = ? AND s.review <> 'hidden' AND ${clean}
      ) AS ranked WHERE id = ?`,
    )
    .get(gameId, board.key, id)?.rank;
}

export function listScores(
  sqlite: Sqlite,
  gameId: string,
  board: ScoreboardDef,
  accountUserId: string,
  scope: 'mine' | 'household',
  limit: number,
): ScoreListResponse {
  const query = sqlite.prepare<
    {
      gameId: string;
      board: string;
      accountUserId: string;
      scope: 'mine' | 'household';
      limit: number;
    },
    ScoredRow
  >(
    `SELECT s.id, s.account_user_id, s.player_name, s.value, s.achieved_at, s.source, d.name AS device_name,
      (s.flags <> '') AS flagged, ROW_NUMBER() OVER (ORDER BY ${ranking(board.order)}) AS rank
     FROM game_scores s LEFT JOIN devices d ON d.id = s.device_id
     WHERE s.game_id = @gameId AND s.board_key = @board AND s.review <> 'hidden'
       AND ((@scope = 'mine' AND s.account_user_id = @accountUserId) OR (@scope = 'household' AND ${clean}))
     ORDER BY ${ranking(board.order)} LIMIT @limit`,
  );
  const entries = query.all({
    gameId,
    board: board.key,
    accountUserId,
    scope,
    limit,
  });
  const mine = bestFor(sqlite, gameId, board, accountUserId, { includeFlagged: true });
  const rank = mine && householdRank(sqlite, gameId, board, mine.id);
  return {
    board,
    entries: entries.map((row) => ({
      player: row.player_name,
      value: row.value,
      at: row.achieved_at,
      source: row.source === 'web' ? 'web' : 'device',
      mine: row.account_user_id === accountUserId,
      ...(row.flagged ? { flagged: true } : {}),
      ...(row.device_name ? { deviceName: row.device_name } : {}),
      rank: row.rank,
    })),
    mine: mine ? { value: mine.value, ...(rank === undefined ? {} : { rank }) } : null,
  };
}
