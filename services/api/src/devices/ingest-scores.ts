import type { RecordOutcome, ScoreboardDef, ScoreRecord } from '@ogm/contracts/scores';

import type { AppDeps } from '../app/types.js';
import { scoreboardsForBuild } from '../scores/boards.js';
import { scorePlausibility } from '../scores/plausibility.js';
import { bestFor, insertScore } from '../scores/store.js';
import type { IngestSource } from './ingest.js';
import { scoreIntegrity } from './verify.js';

type ScoreContext = {
  accountUserId: string;
  publicKey: string | null;
  source: IngestSource;
  now: Date;
  recordJson: string;
  digest: string;
  burst: boolean;
  onNewBest?: (record: ScoreRecord, board: ScoreboardDef) => void;
};

export function ingestScore(deps: AppDeps, record: ScoreRecord, context: ScoreContext): RecordOutcome {
  const { accountUserId, publicKey, source, now, recordJson, digest, burst } = context;
  const { db, sqlite } = deps;
  const board = scoreboardsForBuild(deps, record.game, record.build).find(({ key }) => key === record.board);
  const previousBest = board && bestFor(sqlite, record.game, board, accountUserId)?.value;
  const predecessor =
    sqlite
      .prepare<[string, string, number], { record_json: string }>(
        `SELECT record_json FROM game_scores
     WHERE device_id = ? AND game_id = ? AND client_seq < ? AND record_json IS NOT NULL
     ORDER BY client_seq DESC LIMIT 1`,
      )
      .get(record.device, record.game, record.seq)?.record_json ?? null;
  // Even without a lower sequence, earlier arrivals make a new genesis an unexpected reorder.
  const hasEarlier =
    predecessor !== null ||
    (record.prev === '' &&
      Boolean(
        sqlite
          .prepare<[string, string]>('SELECT 1 FROM game_scores WHERE device_id = ? AND game_id = ? LIMIT 1')
          .get(record.device, record.game),
      ));
  const integrity = scoreIntegrity(record, {
    publicKey,
    predecessor,
    hasEarlier,
    boardKnown: board !== undefined,
    burst,
    now,
  });
  const flags = [...integrity.flags, ...scorePlausibility(record, board, previousBest)];

  const applied = insertScore(db, {
    id: record.id,
    gameId: record.game,
    boardKey: record.board,
    accountUserId,
    profileId: record.profile,
    playerName: record.player,
    value: record.value,
    releaseId: record.release,
    buildId: record.build,
    deviceId: record.device,
    clientSeq: record.seq,
    contentSha256: digest,
    recordJson,
    source,
    signature: integrity.signature,
    flags: flags.length ? JSON.stringify(flags) : '',
    achievedAt: record.at,
    clockTrusted: record.clock === 'trusted',
    receivedAt: now.toISOString(),
    runJson: record.run ? JSON.stringify(record.run) : null,
  });
  if (!applied) throw new Error('Device score identity was already occupied without a matching receipt');
  if (
    flags.length === 0 &&
    board &&
    (previousBest === undefined || (board.order === 'asc' ? record.value < previousBest : record.value > previousBest))
  ) {
    context.onNewBest?.(record, board);
  }
  return { id: record.id, status: flags.length ? 'flagged' : 'accepted', flags };
}
