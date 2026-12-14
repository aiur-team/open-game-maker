import { randomUUID } from 'node:crypto';

import type { CreatePlaySnapshot, DesignDoc, PlaySnapshot, PlaySnapshotWithSave } from '@ogm/contracts';
import type { Sqlite } from '@ogm/db';

type SnapshotRow = {
  id: string;
  game_id: string;
  build_id: string;
  save_schema_version: number;
  payload: string;
  name: string;
  author_id: string;
  thumbnail: string | null;
  created_at: string;
  playable_design: string | null;
  playable_release_id: string | null;
  playable_public: number;
};

export class SnapshotNotFound extends Error {
  constructor() {
    super('snapshot not found');
    this.name = 'SnapshotNotFound';
  }
}

/** Stores one named snapshot (#2330). It never touches `save_slots`: a snapshot is not a player save. */
export function createPlaySnapshot(
  sqlite: Sqlite,
  input: CreatePlaySnapshot & {
    gameId: string;
    authorId: string;
    now?: Date;
    playableDesign?: { rev: number; buildId: string; doc: DesignDoc; private?: boolean };
    playableReleaseId?: string;
  },
): PlaySnapshot {
  const row: SnapshotRow = {
    id: `snap_${randomUUID()}`,
    game_id: input.gameId,
    build_id: input.buildId,
    save_schema_version: input.save.saveSchemaVersion,
    payload: JSON.stringify(input.save.data ?? null),
    name: input.name,
    author_id: input.authorId,
    thumbnail: input.save.thumbnail ?? null,
    created_at: (input.now ?? new Date()).toISOString(),
    playable_design: input.playableDesign ? JSON.stringify(input.playableDesign) : null,
    playable_release_id: input.playableReleaseId ?? null,
    playable_public: input.playableDesign && !input.playableDesign.private ? 1 : 0,
  };
  sqlite
    .prepare(
      `INSERT INTO play_snapshots
         (id, game_id, build_id, save_schema_version, payload, name, author_id, thumbnail, created_at,
          playable_design, playable_release_id, playable_public)
       VALUES (@id, @game_id, @build_id, @save_schema_version, @payload, @name, @author_id, @thumbnail, @created_at,
          @playable_design, @playable_release_id, @playable_public)`,
    )
    .run(row);
  return summaryFromRow(row);
}

export function getPlaySnapshot(sqlite: Sqlite, gameId: string, snapshotId: string): PlaySnapshotWithSave {
  const row = sqlite
    .prepare<[string, string], SnapshotRow>('SELECT * FROM play_snapshots WHERE game_id = ? AND id = ?')
    .get(gameId, snapshotId);
  if (!row) throw new SnapshotNotFound();
  return snapshotFromRow(row);
}

function summaryFromRow(row: SnapshotRow): PlaySnapshot {
  return {
    id: row.id,
    gameId: row.game_id,
    buildId: row.build_id,
    saveSchemaVersion: row.save_schema_version,
    name: row.name,
    authorId: row.author_id,
    createdAt: row.created_at,
    ...(row.thumbnail ? { thumbnail: row.thumbnail } : {}),
  };
}

function snapshotFromRow(row: SnapshotRow): PlaySnapshotWithSave {
  return {
    ...summaryFromRow(row),
    save: {
      saveSchemaVersion: row.save_schema_version,
      data: JSON.parse(row.payload) as unknown,
      ...(row.thumbnail ? { thumbnail: row.thumbnail } : {}),
    },
  };
}
