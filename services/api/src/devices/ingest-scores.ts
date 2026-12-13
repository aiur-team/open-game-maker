import type { RecordOutcome, ScoreRecord } from '@ogm/contracts/scores';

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
  fromSeq: number;
  now: Date;
  recordJson: string;
  digest: string;
  burst: boolean;
};

export function ingestScore(deps: AppDeps, record: ScoreRecord, context: ScoreContext): RecordOutcome {
  const { accountUserId, publicKey, source, fromSeq, now, recordJson, digest, burst } = context;
  const { db, sqlite } = deps;
  const board = scoreboardsForBuild(deps, record.game, record.build).find(({ key }) => key === record.board);
  // A newer score can arrive by QR before the handheld's older records are imported.
  const previousBest = board && bestFor(sqlite, record.game, board, accountUserId, { beforeDeviceQr: record })?.value;
  const earlier = sqlite
    .prepare<[string, string, number], { record_json: string; client_seq: number; source: string }>(
      `SELECT record_json, client_seq, source FROM game_scores
     WHERE device_id = ? AND game_id = ? AND client_seq < ? AND record_json IS NOT NULL
     ORDER BY client_seq DESC LIMIT 1`,
    )
    .get(record.device, record.game, record.seq);
  // A sparse QR can establish the predecessor through adjacency or an ordered sync covering the gap.
  const predecessor =
    earlier &&
    (earlier.client_seq === record.seq - 1 ||
      (source !== 'qr' && (earlier.source !== 'qr' || earlier.client_seq >= fromSeq)))
      ? earlier.record_json
      : null;
  // An ordered sync can establish a genesis. A QR can arrive ahead of the rest of the chain.
  const hasEarlier =
    earlier !== undefined ||
    (record.prev === '' &&
      Boolean(
        sqlite
          .prepare<[string, string]>(
            "SELECT 1 FROM game_scores WHERE device_id = ? AND game_id = ? AND source <> 'qr' LIMIT 1",
          )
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
  return { id: record.id, status: flags.length ? 'flagged' : 'accepted', flags };
}
