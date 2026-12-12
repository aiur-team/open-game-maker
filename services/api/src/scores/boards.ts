import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { gameManifestSchema, ScoreboardsSchema, type ScoreboardDef } from '@ogm/contracts';
import { buildDir } from '@ogm/games-host/layout';

import type { AppDeps } from '../app/types.js';

export function scoreboardsForBuild(deps: AppDeps, gameId: string, buildId: string): ScoreboardDef[] {
  const cached = deps.sqlite
    .prepare<[string, string], { defs_json: string }>(
      'SELECT defs_json FROM scoreboard_defs WHERE game_id = ? AND build_id = ?',
    )
    .get(gameId, buildId);
  if (cached) return ScoreboardsSchema.parse(JSON.parse(cached.defs_json));

  let raw: string;
  try {
    raw = readFileSync(join(buildDir(deps.config.gamesRoot, gameId, buildId), 'manifest.json'), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  const manifest = gameManifestSchema.safeParse(parsed);
  if (!manifest.success) return [];
  const boards = manifest.data.scoreboards ?? [];
  deps.sqlite
    .prepare('INSERT OR IGNORE INTO scoreboard_defs (game_id, build_id, defs_json, registered_at) VALUES (?, ?, ?, ?)')
    .run(gameId, buildId, JSON.stringify(boards), new Date().toISOString());
  return boards;
}
