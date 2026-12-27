import { and, eq, isNotNull, isNull, or } from 'drizzle-orm';
import { schema } from '@ogm/db';
import { REPORT_CAPTURE_MAX_DIMENSION } from '@ogm/contracts';
import sharp, { type Metadata } from 'sharp';

import { HttpError } from '../app/errors.js';
import type { AppDeps } from '../app/types.js';
import {
  claimAttachments,
  messageAttachments,
  storeAttachment,
  writeAttachmentInbox,
  type AttachmentRow,
} from '../build-chat/attachments.js';
import { getChatRuntime } from '../build-chat/routes.js';
import { getChatRow, insertChatRow, markMirror } from '../build-chat/store.js';
import { userHasOwnerRights } from '../games/review-admin.js';
import { findReport } from './store.js';

// One message per report, even if approval or recovery is retried after a lost response.
function messageId(reportId: string): string {
  return `m_${reportId.slice(2)}`;
}

export async function deliverReportCaptures(deps: AppDeps, reportId: string): Promise<void> {
  const report = findReport(deps.db, reportId);
  if (!report.jobId || !report.capturesJson) return;
  const job = deps.db.select().from(schema.jobs).where(eq(schema.jobs.id, report.jobId)).get();
  if (!job) return;
  if (report.approval !== 'approved') {
    const game = deps.db.select().from(schema.games).where(eq(schema.games.id, report.gameId)).get();
    if (
      report.approval !== null ||
      !game ||
      !userHasOwnerRights(deps.db, game, report.reporterId) ||
      job.creatorId !== report.reporterId ||
      job.gameId !== game.id ||
      job.kind !== 'feature' ||
      job.branchId !== 'main' ||
      !report.requestKey?.startsWith('bug-') ||
      job.idempotencyKey !== `edit:${report.requestKey}`
    )
      return;
  }
  const jobId = report.jobId;
  const id = messageId(report.id);
  const existing = getChatRow(deps.sqlite, id);
  if (existing) {
    if (existing.jobId !== jobId) throw new Error('report_capture_message_conflict');
    await writeAttachmentInbox(deps, jobId, messageAttachments(deps.sqlite, id));
    if (existing.mirrorState === 'failed') markMirror(deps.sqlite, id, 'pending');
    await getChatRuntime(deps).mirror.mirror(id);
    if (getChatRow(deps.sqlite, id)?.mirrorState !== 'sent') throw new Error('report_capture_mirror_pending');
    return;
  }
  const captures = JSON.parse(report.capturesJson) as { label: string; image: string }[];
  const uploads: AttachmentRow[] = [];
  let unreadable = false;
  let row: ReturnType<typeof getChatRow>;
  try {
    for (const [index, { label, image }] of captures.entries()) {
      try {
        const bytes = Buffer.from(image.slice(image.indexOf(',') + 1), 'base64');
        let metadata: Metadata;
        try {
          metadata = await sharp(bytes, { limitInputPixels: REPORT_CAPTURE_MAX_DIMENSION ** 2 }).metadata();
        } catch {
          throw new HttpError(422, 'invalid_image');
        }
        if (
          metadata.format !== 'webp' ||
          !metadata.width ||
          !metadata.height ||
          metadata.width > REPORT_CAPTURE_MAX_DIMENSION ||
          metadata.height > REPORT_CAPTURE_MAX_DIMENSION ||
          (metadata.pages ?? 1) !== 1
        ) {
          throw new HttpError(422, 'invalid_image');
        }
        uploads.push(
          await storeAttachment(deps.sqlite, deps.blobStore, {
            jobId,
            creatorId: job.creatorId,
            type: 'image',
            name: `report-${index + 1}-${label
              .replace(/[^a-z0-9]+/giu, '-')
              .replace(/^-|-$/gu, '')
              .toLowerCase()}.webp`,
            bytes,
          }),
        );
      } catch (error) {
        if (!(error instanceof HttpError) || (error.code !== 'invalid_image' && error.code !== 'attachment_too_large'))
          throw error;
        unreadable = true;
      }
    }
    row = deps.sqlite.transaction(() => {
      const inserted = insertChatRow(deps.sqlite, {
        id,
        jobId,
        actor: 'creator',
        kind: 'text',
        text: unreadable ? 'Some recent game screenshots could not be read' : 'Recent game screenshots',
        mirrorState: 'pending',
      });
      if (inserted.inserted)
        claimAttachments(deps.sqlite, {
          ids: uploads.map((attachment) => attachment.id),
          jobId,
          creatorId: job.creatorId,
          messageId: id,
        });
      return inserted.row;
    })();
  } finally {
    const discard = deps.sqlite.prepare('DELETE FROM build_chat_attachments WHERE id = ? AND message_id IS NULL');
    for (const upload of uploads) discard.run(upload.id);
  }
  if (!row || row.jobId !== jobId) throw new Error('report_capture_message_conflict');
  const runtime = getChatRuntime(deps);
  runtime.hub.publish(jobId);
  try {
    await writeAttachmentInbox(deps, jobId, messageAttachments(deps.sqlite, id));
  } catch (error) {
    deps.log({ event: 'report-capture-inbox-error', jobId, error: (error as Error).name });
  }
  await runtime.mirror.mirror(id);
  if (getChatRow(deps.sqlite, id)?.mirrorState !== 'sent') throw new Error('report_capture_mirror_pending');
}

// Recovery finds reports whose process stopped after admission but before writing the pending message.
export function recoverReportCaptures(deps: AppDeps): void {
  const pending = deps.db
    .select({ id: schema.reports.id })
    .from(schema.reports)
    .where(
      and(
        or(eq(schema.reports.approval, 'approved'), isNull(schema.reports.approval)),
        isNotNull(schema.reports.jobId),
        isNotNull(schema.reports.capturesJson),
      ),
    )
    .all();
  for (const report of pending) scheduleReportCaptures(deps, report.id);
}

const running = new WeakMap<AppDeps, Set<string>>();
export function scheduleReportCaptures(deps: AppDeps, reportId: string, attempt = 0): void {
  const active = running.get(deps) ?? new Set<string>();
  running.set(deps, active);
  if (active.has(reportId)) return;
  active.add(reportId);
  void deliverReportCaptures(deps, reportId).then(
    () => active.delete(reportId),
    (error: unknown) => {
      active.delete(reportId);
      if (error instanceof HttpError && error.status === 404) return;
      deps.log({ event: 'report-capture-delivery-failed', reportId, error: (error as Error).name });
      const delay = 30_000 * 2 ** Math.min(attempt, 4);
      const retry = setTimeout(() => scheduleReportCaptures(deps, reportId, attempt + 1), delay);
      retry.unref();
    },
  );
}
