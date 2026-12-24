import { CreateReport, IsoTime } from '@ogm/contracts';
import { z } from 'zod';

import type { AppDeps } from '../app/types.js';
import { filePlatformIssue, StoredIssueWriter } from './issue-writer.js';
import { reportCaptures } from './stills.js';
import { recordReport, type ReportRow } from './store.js';

const ProdReport = z.object({
  reporterId: z.string().min(1),
  reporterType: z.enum(['player', 'creator']).nullable(),
  createdAt: IsoTime,
  body: CreateReport,
});

/** Prod: a stored report as its sender filed it, with its pictures. Its replay stays on prod. */
export function reportForStudio(row: ReportRow): z.input<typeof ProdReport> {
  const { gameId, buildHash, reporterId, reporterType, createdAt } = row;
  return {
    reporterId,
    reporterType,
    createdAt,
    body: {
      gameId,
      buildHash,
      releaseId: row.releaseId ?? undefined,
      text: row.text ?? undefined,
      error: row.errorJson ? JSON.parse(row.errorJson) : undefined,
      screenshot: row.screenshot ?? undefined,
      captures: row.capturesJson ? reportCaptures(row) : undefined,
    },
  };
}

/** The request key of prod's report `id` in the studio, so that a second pull never stores it again. */
export const prodReportKey = (id: string) => `prod:${id}`;

/**
 * Studio: records a report that somebody filed on prod (#3723). The game's owner gets a card, for an own report too:
 * nothing on prod started a repair.
 */
export async function recordProdReport(deps: AppDeps, id: string, value: unknown): Promise<void> {
  const { body, reporterId, reporterType, createdAt } = ProdReport.parse(value);
  const intake = recordReport(deps, {
    body: { ...body, skipRepair: true, requestKey: prodReportKey(id) },
    reporterId,
    now: new Date(createdAt),
    approval: { reporterType: reporterType ?? 'creator' },
  });
  if (intake.report.route === 'platform' && body.error)
    await filePlatformIssue(deps, new StoredIssueWriter(deps.db), intake, body.error);
}
