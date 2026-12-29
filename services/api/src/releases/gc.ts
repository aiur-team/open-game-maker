import { lstat, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';

import { schema } from '@ogm/db';
import { buildDir, gcBlobs } from '@ogm/games-host/layout';
import { eq } from 'drizzle-orm';

import type { AppDeps } from '../app/types.js';
import { withArtifactMutation } from '../builds/artifact-lock.js';
import { buildResponse, ReleaseError } from './service.js';

/**
 * Every build something still points at (#2331), with why. A build listed here is never collected. Kevin, 2026-11-29:
 * "a build referenced by an open review card or a QA record is never collected". Wider than that on purpose: a row that
 * may open or read a build keeps it. Not listed, because nothing reopens the build through them: telemetry, preview
 * dismissals, design transactions' base builds, reapply reports whose base is no longer the branch head (an answer
 * needs the head), and cards that are answered and consumed. A card matches by the build id anywhere in its media, as
 * a `ref` or inside a link. An open room keeps its build for its first day, and until a day (`ROOM_BUILD_HOLD_MS`) after
 * a newer build of its branch, because a room's end may never be reported (#4206); a released build stays referenced by
 * its release.
 */
const REFERENCES = `
  SELECT build_id AS id, 'release' AS reason FROM releases
  UNION ALL SELECT build_id, 'release' FROM override_snapshots
  UNION ALL SELECT build_id, 'release' FROM game_health_release_events
  UNION ALL SELECT latest_build_id, 'branch head' FROM branches WHERE latest_build_id IS NOT NULL
  UNION ALL SELECT source_build_id, 'fork offer' FROM fork_offers o
    WHERE o.status = 'offered' OR (o.status = 'taken' AND EXISTS
      (SELECT 1 FROM merge_plans m WHERE m.id = o.merge_plan_id AND m.status NOT IN ('landed', 'abandoned')))
  UNION ALL SELECT source_base_build_id, 'fork offer' FROM fork_offers o
    WHERE o.status = 'offered' OR (o.status = 'taken' AND EXISTS
      (SELECT 1 FROM merge_plans m WHERE m.id = o.merge_plan_id AND m.status NOT IN ('landed', 'abandoned')))
  UNION ALL SELECT build_id, 'snapshot' FROM play_snapshots
  UNION ALL SELECT b.id, 'open review card' FROM builds b JOIN review_rounds r ON instr(r.media, b.id) > 0
    WHERE r.verdict IS NULL OR r.consumed_at IS NULL
  UNION ALL SELECT build_id, 'qa record' FROM publish_checks WHERE build_id IS NOT NULL
  UNION ALL SELECT b.id, 'qa record' FROM builds b
    JOIN app_meta m ON m.key IN ('play-check:' || b.id, 'review:play-wait:' || b.id)
  UNION ALL SELECT build_hash, 'bug report' FROM reports
  UNION ALL SELECT p.to_build_id, 'pending design reapply' FROM reapply_reports p
    JOIN branches br ON br.id = p.branch_id AND br.latest_build_id = p.from_build_id
  UNION ALL SELECT r.build_id, 'open room' FROM rooms r
    JOIN builds b ON b.id = r.build_id AND b.game_id = r.game_id
    WHERE r.ended_at IS NULL AND (r.created_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-1 day')
      OR NOT EXISTS (SELECT 1 FROM builds n WHERE n.game_id = b.game_id
      AND n.branch_id = b.branch_id AND n.created_at > b.created_at AND n.status = 'tested' AND n.artifact = 'present'
      AND n.created_at < strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-1 day')))
  UNION ALL SELECT build_id, 'save' FROM save_revisions`;

export function buildReferences(deps: AppDeps, buildId: string): string[] {
  const rows = deps.sqlite
    .prepare(`SELECT DISTINCT reason FROM (${REFERENCES}) WHERE id = ? ORDER BY reason`)
    .all(buildId) as { reason: string }[];
  return rows.map((row) => row.reason);
}

export async function collectBuildArtifact(deps: AppDeps, buildId: string) {
  return withArtifactMutation(async () => {
    const existing = deps.db.select().from(schema.builds).where(eq(schema.builds.id, buildId)).get();
    if (!existing) throw new ReleaseError('build_not_found', 404);

    if (existing.artifact === 'present') {
      deps.sqlite
        .transaction(() => {
          if (buildReferences(deps, buildId).length) throw new ReleaseError('build_referenced', 409);
          deps.sqlite.prepare("UPDATE builds SET artifact = 'gc' WHERE id = ? AND artifact = 'present'").run(buildId);
        })
        .immediate();
    }

    await rm(buildDir(deps.config.gamesRoot, existing.gameId, existing.id), { recursive: true, force: true });
    const liveBuilds = deps.db
      .select({ id: schema.builds.id, gameId: schema.builds.gameId })
      .from(schema.builds)
      .where(eq(schema.builds.artifact, 'present'))
      .all()
      .map(({ gameId, id }) => buildDir(deps.config.gamesRoot, gameId, id));
    await gcBlobs(deps.config.gamesRoot, liveBuilds);

    return buildResponse({ ...existing, artifact: 'gc' });
  });
}

// ponytail: counts build folders only; blobs under _a that a collection frees via gcBlobs are not in the budget.
async function folderBytes(path: string): Promise<number> {
  const entries = await readdir(path, { withFileTypes: true }).catch(() => []);
  let total = 0;
  for (const entry of entries) {
    const child = join(path, entry.name);
    total += entry.isDirectory() ? await folderBytes(child) : (await lstat(child)).size;
  }
  return total;
}

export interface RetentionLine {
  buildId: string;
  gameId: string;
  createdAt: string;
  bytes: number;
  /** `collect` is a dry-run selection; `kept` is a selection the locked re-check refused. */
  action: 'keep' | 'collect' | 'collected' | 'kept';
  why: string;
}

/**
 * Collect stored builds oldest first until the present build folders fit `budgetBytes`; never by count (#2331). A dry
 * run unless `apply`. Referenced and still-building builds are kept, and each collection re-checks references.
 */
export async function buildRetention(deps: AppDeps, input: { budgetBytes: number; apply?: boolean }) {
  const builds = deps.sqlite
    .prepare(
      `SELECT b.id, b.game_id AS gameId, b.created_at AS createdAt, b.status,
              (SELECT group_concat(DISTINCT reason) FROM (${REFERENCES}) r WHERE r.id = b.id) AS reasons
         FROM builds b WHERE b.artifact = 'present' ORDER BY b.created_at, b.id`,
    )
    .all() as { id: string; gameId: string; createdAt: string; status: string; reasons: string | null }[];

  const lines: RetentionLine[] = [];
  for (const build of builds) {
    const bytes = await folderBytes(buildDir(deps.config.gamesRoot, build.gameId, build.id));
    const why = build.reasons ?? (build.status === 'building' ? 'still building' : '');
    lines.push({ buildId: build.id, gameId: build.gameId, createdAt: build.createdAt, bytes, action: 'keep', why });
  }
  const totalBytes = lines.reduce((sum, line) => sum + line.bytes, 0);
  let remainingBytes = totalBytes;
  for (const line of lines) {
    if (remainingBytes <= input.budgetBytes) break;
    if (line.why) continue;
    line.action = 'collect';
    line.why = 'unreferenced, oldest over budget';
    remainingBytes -= line.bytes;
  }

  if (input.apply) {
    for (const line of lines.filter((candidate) => candidate.action === 'collect')) {
      try {
        await collectBuildArtifact(deps, line.buildId);
        line.action = 'collected';
      } catch (error) {
        if (!(error instanceof ReleaseError)) throw error;
        line.action = 'kept';
        line.why = error.code;
        remainingBytes += line.bytes;
      }
    }
  }
  return { apply: input.apply === true, budgetBytes: input.budgetBytes, totalBytes, remainingBytes, lines };
}
