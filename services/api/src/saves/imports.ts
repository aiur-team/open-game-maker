import type { ResolveSaveImportRequest, SaveImport } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { and, desc, eq } from 'drizzle-orm';

import { HttpError } from '../app/errors.js';
import type { AppDeps } from '../app/types.js';
import { acquirePlayLease } from './lease.js';
import { MAX_SAVE_BYTES, putSaveRevision } from './store.js';

export function listSaveImports(db: AppDeps['db'], userId: string, gameId: string): SaveImport[] {
  const { saveImports, devices } = schema;
  return db
    .select({
      id: saveImports.id,
      deviceName: devices.name,
      savedAt: saveImports.createdAt,
      slotId: saveImports.slotId,
      schema: saveImports.saveSchemaVersion,
    })
    .from(saveImports)
    .leftJoin(devices, and(eq(devices.id, saveImports.deviceId), eq(devices.userId, saveImports.userId)))
    .where(and(eq(saveImports.userId, userId), eq(saveImports.gameId, gameId), eq(saveImports.status, 'pending')))
    .orderBy(desc(saveImports.createdAt), desc(saveImports.id))
    .all()
    .map((row) => ({ ...row, deviceName: row.deviceName ?? 'Handheld' }));
}

export function resolveSaveImport(
  deps: AppDeps,
  userId: string,
  gameId: string,
  request: ResolveSaveImportRequest,
): void {
  const { db, sqlite } = deps;
  const { builds, saveImports, saveSlots } = schema;
  sqlite
    .transaction(() => {
      const ownedImport = and(
        eq(saveImports.id, request.id),
        eq(saveImports.userId, userId),
        eq(saveImports.gameId, gameId),
      );
      const record = db.select().from(saveImports).where(ownedImport).get();
      if (!record) throw new HttpError(404, 'save_import_not_found');
      const status = request.action === 'use' ? 'applied' : 'dismissed';
      if (record.status === status) return;
      if (record.status !== 'pending') throw new HttpError(409, 'save_import_resolved');

      const now = new Date();
      if (request.action === 'use') {
        if (record.payload.byteLength > MAX_SAVE_BYTES) throw new HttpError(413, 'payload_too_large');
        const build = db
          .select({ branchId: builds.branchId })
          .from(builds)
          .where(and(eq(builds.id, record.buildId), eq(builds.gameId, gameId)))
          .get();
        if (!build) throw new HttpError(409, 'save_import_build_unavailable');

        const head = db
          .select({ revision: saveSlots.headRevision })
          .from(saveSlots)
          .where(and(eq(saveSlots.userId, userId), eq(saveSlots.gameId, gameId), eq(saveSlots.slotId, record.slotId)))
          .get();
        acquirePlayLease(sqlite, { userId, gameId, deviceId: request.deviceId, tabId: request.tabId }, { now });
        const result = putSaveRevision(sqlite, {
          userId,
          gameId,
          slotId: record.slotId,
          ifMatch: head?.revision ?? 0,
          payload: record.payload,
          branchId: build.branchId,
          buildId: record.buildId,
          releaseId: record.releaseId ?? undefined,
          saveSchemaVersion: record.saveSchemaVersion,
          deviceId: record.deviceId,
          leaseDeviceId: request.deviceId,
          clientSeq: record.clientSeq,
          reason: 'manual',
          now,
        });
        if (result.replayed) throw new HttpError(409, 'save_import_sequence_conflict');
      }

      db.update(saveImports).set({ status, resolvedAt: now.toISOString() }).where(ownedImport).run();
    })
    .immediate();
}
