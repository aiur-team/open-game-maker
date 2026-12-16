import type { Build } from '@ogm/contracts';
import type { schema } from '@ogm/db';

export function buildResponse(row: typeof schema.builds.$inferSelect): Build {
  return {
    id: row.id,
    gameId: row.gameId,
    branchId: row.branchId,
    gitSha: row.gitSha,
    ...(row.jobId ? { jobId: row.jobId } : {}),
    sdkVersion: row.sdkVersion,
    saveSchemaVersion: row.saveSchemaVersion,
    ...(row.migratesFromSchema === null ? {} : { migratesFromSchema: row.migratesFromSchema }),
    achievementCatalogHash: row.achievementCatalogHash,
    status: row.status,
    artifact: row.artifact,
    createdAt: row.createdAt,
  };
}
