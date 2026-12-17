import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

import { ImportRunView, projectImportRunView, type ImportRequest, type ImportRunReceiptUpdate } from '@ogm/contracts';
import { schema, type Db } from '@ogm/db';
import { and, eq } from 'drizzle-orm';

import { HttpError } from '../app/errors.js';
import { checkProgress } from './progress.js';

const { gameImports } = schema;
const leaseMs = 15 * 60 * 1000;
type ImportRow = typeof gameImports.$inferSelect;
type Lease = Pick<ImportRow, 'leaseTokenDigest' | 'leaseExpiresAt'>;
const released: Lease = { leaseTokenDigest: null, leaseExpiresAt: null };

function digest(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function loadImport(db: Db, id: string) {
  const row = db.select().from(gameImports).where(eq(gameImports.id, id)).get();
  if (!row) throw new HttpError(404, 'import_not_found');
  return { row, run: projectImportRunView(row.view) };
}

function writeRun(db: Db, row: ImportRow, run: ImportRunView, lease: Lease): ImportRunView {
  const result = db
    .update(gameImports)
    .set({
      leaseTokenDigest: lease.leaseTokenDigest,
      leaseExpiresAt: lease.leaseExpiresAt,
      view: run,
      revision: run.revision,
    })
    .where(and(eq(gameImports.id, row.id), eq(gameImports.revision, row.revision)))
    .run();
  if (result.changes !== 1) throw new HttpError(409, 'import_run_conflict');
  return run;
}

function revise(run: ImportRunView, delta: Partial<ImportRunView>, now: number): ImportRunView {
  return ImportRunView.parse({ ...run, ...delta, revision: run.revision + 1, updatedAt: new Date(now).toISOString() });
}

function activeLease(row: ImportRow, now: number): boolean {
  return row.leaseExpiresAt !== null && Date.parse(row.leaseExpiresAt) > now;
}

export function admitImport(
  db: Db,
  requestedBy: string,
  idempotencyKey: string,
  request: ImportRequest,
): ImportRunView {
  const view = ImportRunView.parse({
    schemaVersion: 1,
    id: `imp_${randomUUID()}`,
    revision: 0,
    attempt: 0,
    status: 'planned',
    currentStage: 'inspect',
    source: { repository: new URL(request.upstreamUrl).pathname.split('/').slice(1, 3).join('/') },
    target: { repository: `its-everdred/${request.slug}`, visibility: 'private' },
    blockers: [],
    receipts: [],
    cancelRequested: false,
    updatedAt: new Date().toISOString(),
  });
  const inserted = db
    .insert(gameImports)
    .values({ id: view.id, requestedBy, idempotencyKey, request, revision: view.revision, view })
    .onConflictDoNothing({ target: [gameImports.requestedBy, gameImports.idempotencyKey] })
    .run();
  if (inserted.changes === 1) return view;
  const existing = db
    .select()
    .from(gameImports)
    .where(and(eq(gameImports.requestedBy, requestedBy), eq(gameImports.idempotencyKey, idempotencyKey)))
    .get()!;
  if (!isDeepStrictEqual(request, existing.request)) throw new HttpError(409, 'import_request_conflict');
  return projectImportRunView(existing.view);
}

export function importWork(db: Db, id: string) {
  const { row, run } = loadImport(db, id);
  const expiredCancellation = run.status === 'running' && run.cancelRequested && !activeLease(row, Date.now());
  return { request: row.request, run: expiredCancellation ? cancelImport(db, id) : run };
}

export function cancelImport(db: Db, id: string): ImportRunView {
  return db.transaction(
    (tx) => {
      const { row, run } = loadImport(tx, id);
      if (run.status === 'complete') throw new HttpError(409, 'import_already_complete');
      if (run.status === 'cancelled') return run;
      const now = Date.now();
      if (activeLease(row, now)) {
        return run.cancelRequested ? run : writeRun(tx, row, revise(run, { cancelRequested: true }, now), row);
      }
      return writeRun(
        tx,
        row,
        revise(run, { status: 'cancelled', cancelRequested: true, blockers: [] }, now),
        released,
      );
    },
    { behavior: 'immediate' },
  );
}

export function claimImport(db: Db, id: string, revision: number) {
  return db.transaction(
    (tx) => {
      const { row, run } = loadImport(tx, id);
      const now = Date.now();
      if (row.revision !== revision || run.status === 'complete' || run.cancelRequested || activeLease(row, now))
        throw new HttpError(409, 'import_run_conflict');
      const token = randomUUID();
      const expiresAt = new Date(now + leaseMs).toISOString();
      const claimed = revise(run, { status: 'running', attempt: run.attempt + 1, blockers: [] }, now);
      writeRun(tx, row, claimed, { leaseTokenDigest: digest(token), leaseExpiresAt: expiresAt });
      return { run: claimed, request: row.request, lease: { token, expiresAt } };
    },
    { behavior: 'immediate' },
  );
}

export function updateImport(db: Db, id: string, update: ImportRunReceiptUpdate): ImportRunView {
  // Acquire the writer lock before sampling expiry, including time spent waiting on another connection.
  return db.transaction(
    (tx) => {
      const { row, run } = loadImport(tx, id);
      const { revision, leaseToken, progress } = update;
      const now = Date.now();
      if (
        row.revision !== revision ||
        !activeLease(row, now) ||
        row.leaseTokenDigest !== digest(leaseToken) ||
        run.cancelRequested !== (progress.status === 'cancelled')
      )
        throw new HttpError(409, 'import_run_conflict');
      checkProgress(run, row.request, progress);
      const next = revise(run, progress, now);
      const lease =
        progress.status === 'running'
          ? { leaseTokenDigest: row.leaseTokenDigest, leaseExpiresAt: new Date(now + leaseMs).toISOString() }
          : released;
      return writeRun(tx, row, next, lease);
    },
    { behavior: 'immediate' },
  );
}
