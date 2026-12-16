import type { CommandAnswerBody, GameCommand } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { and, asc, eq, inArray, or } from 'drizzle-orm';

import { HttpError } from '../app/errors.js';
import type { AppDeps } from '../app/types.js';
import type { GameRow } from '../games/games.js';
import { reviewNumbers } from '../reviews/numbers.js';
import { routeRepair } from './routes.js';
import { scheduleReportCaptures } from './capture-delivery.js';
import { hiddenReporters } from './qa-reporters.js';
import { findReport, setReportRoute, signatureRow } from './store.js';
import { reportDescription, reportDevice } from './report-display.js';
import { insertNotification } from '../notify/store.js';
import { getNotifyRuntime } from '../notify/routes.js';
import { sessionDisplayName } from '../auth/principal.js';

// A report from someone without Edit on its game reaches no agent until the game's owner approves it (#1530). The
// owner sees it as a Command in the review deck; its decision id names the report, and answering it never calls aiur.
const PREFIX = 'report:';
const VERDICTS = { approve: 'approved', decline: 'declined', needs_info: 'needs_info' } as const;
type Verdict = keyof typeof VERDICTS;

export function isReportDecision(decisionId: string): boolean {
  return decisionId.startsWith(PREFIX);
}

// Width and height from a WebP header (VP8, VP8L or VP8X), so the card can lay the screenshot out before it loads.
export function webpSize(bytes: Buffer): { width: number; height: number } | undefined {
  if (bytes.length < 30 || bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WEBP')
    return undefined;
  const chunk = bytes.toString('ascii', 12, 16);
  if (chunk === 'VP8X') return { width: bytes.readUIntLE(24, 3) + 1, height: bytes.readUIntLE(27, 3) + 1 };
  if (chunk === 'VP8 ') return { width: bytes.readUInt16LE(26) & 0x3fff, height: bytes.readUInt16LE(28) & 0x3fff };
  if (chunk === 'VP8L') {
    const bits = bytes.readUInt32LE(21);
    return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
  }
  return undefined;
}

function screenshotMedia(origin: string, report: { id: string; screenshot: string | null }) {
  if (!report.screenshot) return undefined;
  const size = webpSize(Buffer.from(report.screenshot.split(',')[1]!, 'base64'));
  if (!size || size.width === 0 || size.height === 0) return undefined;
  const url = new URL(`/api/v1/reports/${encodeURIComponent(report.id)}/screenshot`, origin);
  return { url: url.href, kind: 'image' as const, ...size };
}

/** The owner's approval cards for a game's pending reports, oldest first, numbered like every review card. */
export function reportApprovalCommands(deps: AppDeps, game: GameRow, userId: string, origin?: string): GameCommand[] {
  if (game.ownerId !== userId) return [];
  const hidden = hiddenReporters(deps.db, game.ownerId);
  const rows = deps.db
    .select()
    .from(schema.reports)
    .where(and(eq(schema.reports.gameId, game.id), eq(schema.reports.approval, 'pending')))
    .orderBy(asc(schema.reports.createdAt))
    .limit(50)
    .all()
    .filter((report) => !hidden.has(report.reporterId));
  if (!rows.length) return [];
  const latest = deps.db
    .select({ id: schema.branches.latestBuildId, sha: schema.builds.gitSha })
    .from(schema.branches)
    .leftJoin(schema.builds, eq(schema.branches.latestBuildId, schema.builds.id))
    .where(and(eq(schema.branches.gameId, game.id), eq(schema.branches.name, 'main')))
    .get();
  const hashes = rows.map((report) => report.buildHash);
  const known = deps.db
    .select({ id: schema.builds.id, sha: schema.builds.gitSha })
    .from(schema.builds)
    .where(
      and(
        eq(schema.builds.gameId, game.id),
        or(inArray(schema.builds.id, hashes), inArray(schema.builds.gitSha, hashes)),
      ),
    )
    .all();
  const users = deps.db
    .select({ id: schema.user.id, name: schema.user.name, email: schema.user.email })
    .from(schema.user)
    .where(
      inArray(
        schema.user.id,
        rows.map((report) => report.reporterId),
      ),
    )
    .all();
  const reports = rows.map((report): GameCommand => {
    const media = screenshotMedia(origin ?? deps.config.publicApiOrigin ?? deps.config.appOrigin, report);
    const description = reportDescription(report.text);
    const mode = description.diagnostics.find(({ key }) => key === 'mode')?.value;
    const device = reportDevice(description.diagnostics.find(({ key }) => key === 'agent')?.value);
    const user = users.find((candidate) => candidate.id === report.reporterId);
    const userName = user ? sessionDisplayName(user.name, user.email) : undefined;
    const name = userName === report.reporterId || userName === 'Player' ? undefined : userName;
    const build = known.find(({ id, sha }) => id === report.buildHash || sha === report.buildHash);
    const buildLabel =
      latest?.id && build
        ? (build.id === report.buildHash ? build.id === latest.id : report.buildHash === latest.sha)
          ? ('Latest build' as const)
          : ('Older build' as const)
        : ('Build unknown' as const);
    return {
      job_id: null,
      ticket: null,
      title: 'Bug report',
      command_id: `${PREFIX}${report.id}`,
      decision_id: `${PREFIX}${report.id}`,
      version: 1,
      question: description.text.trim() || 'Bug report',
      report: {
        reporter: {
          role: report.reporterType === 'creator' ? ('creator' as const) : ('player' as const),
          ...(name ? { name } : {}),
        },
        created_at: report.createdAt,
        text: description.text,
        build_label: buildLabel,
        ...(mode === 'play' || mode === 'edit' ? { mode } : {}),
        ...(device ? { device } : {}),
        ...(media ? { screenshot: media } : {}),
        diagnostics: [
          { key: 'build', value: report.buildHash },
          ...description.diagnostics.filter(({ key }) => key !== 'build'),
        ],
      },
      options: (Object.keys(VERDICTS) as Verdict[]).map((id) => ({
        id,
        label: { approve: 'Approve', decline: 'Decline', needs_info: 'Needs info' }[id],
        ...(media ? { media } : {}),
      })),
      // A report with no screenshot is a text card; it stays out of voice-question batching (list.ts).
      ...(media ? {} : { text_only: true as const }),
      blocking: false,
      pick: 'one' as const,
      opened_at: report.createdAt,
    };
  });
  const numbers = reviewNumbers(
    deps.db,
    game.id,
    reports.map((card) => card.decision_id),
  );
  return reports.map((card) => ({ ...card, review_number: numbers.get(card.decision_id)! }));
}

function isVerdict(id: string): id is Verdict {
  return Object.hasOwn(VERDICTS, id);
}

// The deck sends its likes as the answer; a deck with nothing liked falls back to an option id the owner never chose,
// so it is read as "needs info", which keeps the report away from agents.
function verdictOf(body: CommandAnswerBody): Verdict {
  if (!body.review) {
    if (isVerdict(body.option_id)) return body.option_id;
    throw new HttpError(400, 'command_option_invalid');
  }
  const liked = body.review.likes.filter(isVerdict);
  if (liked.length > 1) throw new HttpError(400, 'command_review_invalid', 'pick one');
  return liked[0] ?? 'needs_info';
}

/** Records the owner's verdict. Only Approve starts an agent: the repair job investigates, writes up and fixes. */
export async function answerReportApproval(
  deps: AppDeps,
  game: GameRow,
  userId: string,
  decisionId: string,
  body: CommandAnswerBody,
) {
  if (game.ownerId !== userId) throw new HttpError(403, 'owner_required');
  const report = findReport(deps.db, decisionId.slice(PREFIX.length));
  if (report.gameId !== game.id) throw new HttpError(404, 'command_not_found');
  const verdict = verdictOf(body);
  const excerpt = reportDescription(report.text).text.replace(/\s+/gu, ' ').trim().slice(0, 120);
  const { claimed, notice } = deps.db.transaction(() => {
    const claimed = deps.db
      .update(schema.reports)
      .set({ approval: VERDICTS[verdict] })
      .where(and(eq(schema.reports.id, report.id), eq(schema.reports.approval, 'pending')))
      .run().changes;
    const notice =
      claimed && verdict === 'needs_info'
        ? insertNotification(deps.sqlite, {
            userId: report.reporterId,
            kind: 'report.needs_info',
            title: 'More details needed',
            body: 'Please file another bug report with more details.',
            url: '/all',
            data: { reportId: report.id, ...(excerpt ? { excerpt } : {}) },
          })
        : undefined;
    return { claimed, notice };
  });
  if (!claimed) throw new HttpError(409, 'conflict');
  if (notice) {
    try {
      void getNotifyRuntime(deps)
        .deliverStored(notice)
        .catch(() => undefined);
    } catch {
      // The durable inbox item remains available if the live notification service is unavailable.
    }
  }
  let jobId: string | undefined;
  if (verdict === 'approve') {
    const reopen = () =>
      deps.db
        .update(schema.reports)
        .set({ approval: 'pending', route: report.route, jobId: report.jobId })
        .where(eq(schema.reports.id, report.id))
        .run();
    let outcome: Awaited<ReturnType<typeof routeRepair>>;
    try {
      setReportRoute(deps.db, report.id, 'game_repair');
      const approved = findReport(deps.db, report.id);
      outcome = await routeRepair(
        deps,
        { report: approved, signature: signatureRow(deps.db, report.signature)! },
        game,
      );
    } catch (error) {
      reopen();
      throw error;
    }
    // No job (out of budget, or the signature's last repair failed): the card stays so approval is never lost.
    if (!outcome.jobId) {
      reopen();
      throw new HttpError(409, 'repair_not_admitted', undefined, {
        ...(outcome.pendingBudget ? { pendingBudget: true, resetsAt: outcome.resetsAt } : {}),
      });
    }
    jobId = outcome.jobId;
    scheduleReportCaptures(deps, report.id);
  }
  return {
    status: 'answered' as const,
    decision_id: decisionId,
    option_id: verdict,
    ...(jobId ? { job_id: jobId } : {}),
  };
}
