import type { CreateJobRequest } from '@ogm/contracts';
import { REPORT_LOG_PREFIX } from '@ogm/contracts/browser';

import { BUG_STILLS, type BugCapture, type BugReplay } from './bug-capture';
import { editJobRequest } from '../build-chat/edit';
import { uploadChatAttachment } from '../build-chat/attachments';
import { api } from '../../lib/api/client';

type Admit = (
  request: CreateJobRequest,
) => Promise<{ kind: 'accepted'; jobId: string } | { kind: 'refused' } | { kind: string }>;
type Report = (input: {
  text: string;
  skipRepair?: boolean;
  omitScreenshot?: boolean;
  requestKey?: string;
  captures?: BugCapture[];
}) => Promise<unknown>;

/** The report route caps a report's text; the description comes first so the log is what gets cut. */
export const REPORT_TEXT_MAX = 2000;

const BUG_TITLE_WORDS = 6;
const BUG_TITLE_MAX = 60;

/** A short (~6-word) title straight from the player's words, before any model or worker answers. */
export function bugReportTitle(text: string): string {
  const clean = text
    .replace(/^\s*(?:bug|issue)\s*:\s*/iu, '')
    .replace(/\s+/gu, ' ')
    .trim();
  if (!clean) return 'Bug report';
  const first = clean.split(/[.!?\n]/u)[0]?.trim() || clean;
  const picked = first
    .split(' ')
    .filter(Boolean)
    .slice(0, BUG_TITLE_WORDS)
    .join(' ')
    .replace(/[,;:\-–—]+$/u, '')
    .trim();
  if (!picked) return 'Bug report';
  return picked.length <= BUG_TITLE_MAX ? picked : `${picked.slice(0, BUG_TITLE_MAX - 1).trimEnd()}…`;
}

/** Keep generated diagnostics recognizable when a long description fills the report. */
export function boundedReportText(text: string, log: string, snapshotLink?: string): string {
  const snapshot = snapshotLink ? `Snapshot: ${snapshotLink}` : '';
  if (snapshot.length > REPORT_TEXT_MAX - 2) throw new Error('snapshot_link_too_long');
  const description = snapshot ? text.slice(0, REPORT_TEXT_MAX - snapshot.length - 2) : text;
  const room = REPORT_TEXT_MAX - description.length - 2;
  const lines = log.split('\n');
  const count = lines[0]?.startsWith('time ') ? 4 : lines[0]?.startsWith('game ') ? 3 : 0;
  const header = count && lines.length >= count ? lines.slice(0, count).join('\n') : '';
  const minimum = `${snapshot ? `${snapshot}\n` : ''}${header}`;
  const reportLog = room < minimum.length ? snapshot : snapshot ? `${snapshot}\n${log}` : log;
  return (reportLog ? `${description}\n\n${reportLog}` : description).slice(0, REPORT_TEXT_MAX);
}

/**
 * Files a bug from the play menu (#1326). From somebody who may edit the game (#1802) it becomes a fix request with an
 * agent they can keep talking to: its `edit:` key makes the bug the conversation's first message, and one key per bug
 * lets a retry after a lost response land on the same job. Anyone else's goes to the report route and waits for the
 * owner's approval, so it offers no conversation. Production keeps every report and has no agents, so nobody gets a
 * conversation there (#3723).
 */
export async function fileBug(
  deps: { admit: Admit; report: Report },
  target: { gameId: string; branchId: string; owner: boolean },
  bug: {
    text: string;
    log: string;
    attempt: string;
    captures?: BugCapture[];
    replay?: BugReplay;
    omitScreenshot?: boolean;
    signal?: AbortSignal;
    snapshotLink?: string;
  },
): Promise<{ jobId?: string }> {
  bug.signal?.throwIfAborted();
  const snapshot = bug.snapshotLink ? `Snapshot: ${bug.snapshotLink}` : '';
  const log = snapshot ? `${snapshot}\n${bug.log}` : bug.log;
  const report = await deps.report({
    text: boundedReportText(bug.text, bug.log, bug.snapshotLink),
    skipRepair: true,
    ...(bug.omitScreenshot ? { omitScreenshot: true } : {}),
    requestKey: `bug-${bug.attempt}`,
    ...(bug.captures?.length ? { captures: bug.captures.slice(0, BUG_STILLS.length) } : {}),
  });
  bug.signal?.throwIfAborted();
  await attachReportReplay(report, bug.replay);
  bug.signal?.throwIfAborted();
  if (target.owner && !(report && typeof report === 'object' && 'storedOnly' in report)) {
    const request = editJobRequest(target, bug.text, 'now', `edit:bug-${bug.attempt}`);
    const result = await deps.admit({
      ...request,
      plan: {
        ...request.plan,
        title: bugReportTitle(bug.text),
        // Two parts: the chat's first message is the player's words alone, and the log goes to it as a file.
        scope: { included: [bug.text, `${REPORT_LOG_PREFIX}${log}`.slice(0, 4000)], excluded: [] },
      },
    });
    if (result.kind !== 'accepted' || !('jobId' in result)) throw new Error('bug_not_admitted');
    if (bug.replay && !bug.signal?.aborted) {
      try {
        await attachReplay(result.jobId, bug.replay, bug.signal);
      } catch {
        // Keep the admitted bug conversation available when attachment storage is temporarily unavailable.
      }
    }
    return { jobId: result.jobId };
  }
  return {};
}

async function attachReportReplay(report: unknown, replay: BugReplay | undefined): Promise<void> {
  if (!replay || !report || typeof report !== 'object' || !('reportId' in report)) return;
  if (!replay.meta.replayable || new TextEncoder().encode(JSON.stringify(replay)).byteLength > 64 * 1024) {
    console.warn('Game replay was not attached because it is not replayable or exceeds the report attachment limit.');
    return;
  }
  const reportId = report.reportId;
  if (typeof reportId !== 'string') return;
  try {
    // These reports were filed with skipRepair: the API changes game_repair to stored, and
    // claimTriage only serves game_repair/editor_hint rows to the RepairBundle parser. The
    // private report bundle route therefore stores this versioned replay without repair parsing.
    await api(`/reports/${encodeURIComponent(reportId)}/bundle`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(replay),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    console.warn('Game replay attachment could not be stored with the report.');
  }
}

async function attachReplay(jobId: string, replay: BugReplay, signal?: AbortSignal): Promise<void> {
  const file = new File([JSON.stringify(replay)], 'game-session.replay.json', { type: 'application/json' });
  if (!replay.meta.replayable || file.size > 64 * 1024) {
    console.warn('Game replay was not attached because it is not replayable or exceeds the report attachment limit.');
    return;
  }

  const timeout = AbortSignal.timeout(10_000);
  const requestDeadline = signal ? AbortSignal.any([timeout, signal]) : timeout;
  const uploadDeadline = AbortSignal.any([requestDeadline, AbortSignal.timeout(7_000)]);
  const attachment = await uploadChatAttachment(jobId, file, file.type, uploadDeadline);
  requestDeadline.throwIfAborted();
  await api(`/jobs/${encodeURIComponent(jobId)}/chat`, {
    method: 'POST',
    json: { text: 'Game session replay', attachments: [attachment.id] },
    signal: requestDeadline,
  });
}
