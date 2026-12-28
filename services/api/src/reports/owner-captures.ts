import { randomUUID } from 'node:crypto';

import type { BlobHash } from '@ogm/blob-store';
import { schema } from '@ogm/db';
import { REPORT_CAPTURE_MAX_DIMENSION, REPORT_LOG_PREFIX, type JobPlan } from '@ogm/contracts';
import { and, eq } from 'drizzle-orm';
import sharp from 'sharp';

import { HttpError } from '../app/errors.js';
import type { AppDeps } from '../app/types.js';
import { putCreatorImage } from '../build-chat/media.js';
import { insertChatRow, getChatRow } from '../build-chat/store.js';
import { userHasOwnerRights } from '../games/review-admin.js';

/** The log a bug request carries beside the player's words. */
export const reportLog = (plan: JobPlan) =>
  plan.scope.included.find((value) => value.startsWith(REPORT_LOG_PREFIX))?.slice(REPORT_LOG_PREFIX.length);

type PreparedFile = { kind: 'image' | 'text'; mime: string; hash: BlobHash; bytes: number; name: string };

async function prepareFiles(deps: AppDeps, capturesJson: string | null, log?: string): Promise<PreparedFile[]> {
  const captures = JSON.parse(capturesJson ?? '[]') as { label: string; image: string }[];
  const prepared: PreparedFile[] = [];
  for (const [index, capture] of captures.entries()) {
    const bytes = Buffer.from(capture.image.slice(capture.image.indexOf(',') + 1), 'base64');
    const metadata = await sharp(bytes, { limitInputPixels: REPORT_CAPTURE_MAX_DIMENSION ** 2 })
      .metadata()
      .catch(() => {
        throw new HttpError(422, 'invalid_image');
      });
    if (
      metadata.format !== 'webp' ||
      !metadata.width ||
      !metadata.height ||
      metadata.width > REPORT_CAPTURE_MAX_DIMENSION ||
      metadata.height > REPORT_CAPTURE_MAX_DIMENSION ||
      (metadata.pages ?? 1) !== 1
    )
      throw new HttpError(422, 'invalid_image');
    const image = await putCreatorImage(deps.blobStore, bytes);
    const size = (await deps.blobStore.head(image.hash))?.bytes;
    if (size === undefined) throw new Error('report_capture_blob_missing');
    prepared.push({
      kind: 'image',
      mime: 'image/webp',
      hash: image.hash,
      bytes: size,
      name: `report-${index + 1}-${capture.label
        .replace(/[^a-z0-9]+/giu, '-')
        .replace(/^-|-$/gu, '')
        .toLowerCase()}.webp`,
    });
  }
  if (log) {
    const bytes = new TextEncoder().encode(log);
    const { hash } = await deps.blobStore.put(bytes, 'text/plain');
    prepared.push({ kind: 'text', mime: 'text/plain', hash, bytes: bytes.byteLength, name: 'bug-report-log.txt' });
  }
  return prepared;
}

// Prepare private blobs before admission, then bind them in the admission transaction before dispatch.
export async function prepareOwnerCaptures(deps: AppDeps, gameId: string, ownerId: string, key?: string, log?: string) {
  if (!key?.startsWith('edit:bug-')) return undefined;
  const game = deps.db.select().from(schema.games).where(eq(schema.games.id, gameId)).get();
  if (!game) return undefined;
  const report = deps.db
    .select()
    .from(schema.reports)
    .where(
      and(
        eq(schema.reports.gameId, gameId),
        eq(schema.reports.reporterId, ownerId),
        eq(schema.reports.requestKey, key.slice(5)),
      ),
    )
    .get();
  if (!report || report.approval !== null || (!report.capturesJson && !log)) return undefined;
  if (!userHasOwnerRights(deps.db, game, ownerId)) throw new HttpError(409, 'report_capture_conflict');
  const prepared = await prepareFiles(deps, report.capturesJson, log);
  const bind = (jobId: string, created: boolean, samePlan: boolean) => {
    const currentGame = deps.db.select().from(schema.games).where(eq(schema.games.id, gameId)).get();
    const current = deps.db.select().from(schema.reports).where(eq(schema.reports.id, report.id)).get();
    if (
      !samePlan ||
      !currentGame ||
      !userHasOwnerRights(deps.db, currentGame, ownerId) ||
      !current ||
      current.reporterId !== ownerId ||
      current.gameId !== gameId ||
      current.approval !== null ||
      current.capturesJson !== report.capturesJson ||
      (current.jobId !== null && current.jobId !== jobId)
    )
      throw new HttpError(409, 'report_capture_conflict');
    const id = `m_${report.id.slice(2)}`;
    const existing = getChatRow(deps.sqlite, id);
    if (!created) {
      if (existing) {
        if (existing.jobId !== jobId || current.jobId !== jobId) throw new HttpError(409, 'report_capture_conflict');
        return;
      }
      if (current.jobId !== null && current.jobId !== jobId) throw new HttpError(409, 'report_capture_conflict');
    }
    if (existing) throw new HttpError(409, 'report_capture_conflict');
    deps.db.update(schema.reports).set({ jobId }).where(eq(schema.reports.id, report.id)).run();
    // A new request's first message is the player's report: the pictures and the log hang on it. Under the report's own
    // id and still unsent, it is what brings the pictures to the ticket too.
    const opening = created
      ? deps.sqlite
          .prepare(
            `UPDATE build_chat_messages SET id = ?, mirror_state = ?
             WHERE seq = (SELECT MIN(seq) FROM build_chat_messages WHERE job_id = ? AND actor = 'creator')`,
          )
          .run(id, report.capturesJson ? 'pending' : 'sent', jobId).changes
      : 0;
    if (!opening)
      insertChatRow(deps.sqlite, {
        id,
        jobId,
        actor: 'creator',
        kind: 'text',
        text: 'Recent game screenshots',
        mirrorState: 'pending',
      });
    const insert = deps.sqlite.prepare(
      `INSERT INTO build_chat_attachments (id, job_id, creator_id, message_id, kind, name, mime, blob_hash, bytes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const file of prepared)
      insert.run(
        `a_${randomUUID()}`,
        jobId,
        ownerId,
        id,
        file.kind,
        file.name,
        file.mime,
        file.hash,
        file.bytes,
        new Date().toISOString(),
      );
  };
  return { bind, reportId: report.id };
}
