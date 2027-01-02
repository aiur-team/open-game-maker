import { schema } from '@ogm/db';
import { and, eq, gt, isNull, like } from 'drizzle-orm';

import { HttpError } from '../app/errors.js';
import type { AppDeps } from '../app/types.js';
import { messageAttachments, readBlob } from '../build-chat/attachments.js';
import { getChatRuntime } from '../build-chat/routes.js';
import { insertChatRow, listSince, type ChatRow } from '../build-chat/store.js';
import { userHasOwnerRights } from '../games/review-admin.js';
import { findJobRow } from '../jobs/repo.js';
import { stopFor } from '../jobs/work-routes.js';
import { workTarget } from '../jobs/work-target.js';
import type { GameConversationAdapter, TurnImage } from './adapter.js';
import { APOLOGY } from './headless.js';
import { dailyRoomAt, hasNoLimitNow } from './limits.js';
import { beginTurn, claimAnswer, recentTurns, saveAnswer, threadKey, type Turn } from './store.js';
import { taskFacts } from './task-context.js';
import { inTurn } from './turn-order.js';

const turns = schema.gameConversationTurns;
const SCOPE = 'task:';
// The same limits as a game chat turn (#3429).
const TURN_TIMEOUT_MS = 60_000;
const RECENT_TURNS = 10;
const RESUME_MS = 10 * 60_000;
export const TASK_LIMIT_TEXT = "I can't answer any more today. Your message is saved with this task.";
export const STOP_FAILED_TEXT = "I couldn't stop this task just now.";
export const STOP_LATE_TEXT = "It's too late to stop this task: its change is merged and goes into the game.";

const jobOf = (turn: Turn) => turn.scope.slice(SCOPE.length);
const replyId = (turn: Turn) => `m_${turn.id}`;

/** As in the game's other chats, only its owner and administrators get an answer, and only while they still are. */
const ownsGame = (deps: AppDeps, { gameId, userId }: Pick<Turn, 'gameId' | 'userId'>) => {
  const game = deps.db
    .select({ id: schema.games.id, ownerId: schema.games.ownerId })
    .from(schema.games)
    .where(eq(schema.games.id, gameId))
    .get();
  return game !== undefined && userHasOwnerRights(deps.db, game, userId);
};

/** Whether this person's messages in the task's chat get an answer. */
export function getsTaskAnswer(deps: AppDeps, userId: string, jobId: string): boolean {
  if (!deps.config.gameConversationEnabled || !deps.gameConversation || jobId.startsWith('draft:')) return false;
  return ownsGame(deps, { gameId: findJobRow(deps.db, jobId).gameId, userId });
}

/**
 * Answers a message in a task's own chat (#3257) from the task's facts. The message still goes to the worker, which may
 * start hours later and reads its messages only between steps. A finished task's card opens the game chat instead, but
 * a message sent as the task ends still lands here. Returns the message id the reply will have in the same chat.
 */
export function answerTask(deps: AppDeps, userId: string, message: ChatRow, options?: { bugReport?: boolean }): string {
  const { id, jobId, text } = message;
  const { gameId } = findJobRow(deps.db, jobId);
  const turn = beginTurn(deps.db, { gameId, userId, scope: `${SCOPE}${jobId}` }, id, text ?? '');
  reply(deps, deps.gameConversation!, turn, options?.bugReport === true);
  return replyId(turn);
}

/** A restart drops the answers in progress: at boot, give the questions of the last minutes theirs. */
export function resumeTaskAnswers(deps: AppDeps): void {
  if (!deps.gameConversation) return;
  const since = new Date(Date.now() - RESUME_MS).toISOString();
  const waiting = deps.db
    .select()
    .from(turns)
    .where(and(like(turns.scope, `${SCOPE}%`), isNull(turns.reply), gt(turns.sentAt, since)))
    .orderBy(turns.seq)
    .all();
  for (const turn of waiting) {
    const jobId = jobOf(turn);
    const job = deps.db
      .select({ key: schema.jobs.idempotencyKey })
      .from(schema.jobs)
      .where(eq(schema.jobs.id, jobId))
      .get();
    const opening = listSince(deps.sqlite, jobId, 0, 1)[0];
    reply(
      deps,
      deps.gameConversation,
      turn,
      Boolean(job?.key?.startsWith('edit:bug-') && opening?.id === turn.requestId),
    );
  }
}

/** Runs on after the request. Every failure ends here: one that nobody catches would stop the API. */
function reply(deps: AppDeps, adapter: GameConversationAdapter, turn: Turn, bugReport = false): void {
  const jobId = jobOf(turn);
  const failed = (error: unknown) => deps.log({ event: 'task-answer-failed', jobId, error: (error as Error).name });
  inTurn(deps, threadKey(turn), async () => {
    if (!ownsGame(deps, turn)) return;
    const text = await answer(deps, adapter, turn, bugReport).catch((error: unknown) => {
      failed(error);
      return APOLOGY;
    });
    // Together: a question marked as answered whose reply is not in the chat would never get one.
    deps.sqlite.transaction(() => {
      saveAnswer(deps.db, turn, turn.id, { reply: text }, false);
      insertChatRow(deps.sqlite, { id: replyId(turn), jobId, actor: 'agent', kind: 'text', text });
    })();
    getChatRuntime(deps).hub.publish(jobId);
  }).catch(failed);
}

function setBugReportTitle(deps: AppDeps, jobId: string, originalTitle: string, nextTitle: string | undefined): void {
  const clean = nextTitle?.trim().slice(0, 120);
  if (!clean || clean === originalTitle) return;
  const job = deps.db.select().from(schema.jobs).where(eq(schema.jobs.id, jobId)).get();
  if (!job?.idempotencyKey?.startsWith('edit:bug-')) return;
  const plan = JSON.parse(job.plan) as { title: string };
  if (plan.title !== originalTitle) return;
  deps.db
    .update(schema.jobs)
    .set({ plan: JSON.stringify({ ...plan, title: clean }) })
    .where(eq(schema.jobs.id, jobId))
    .run();
}

async function answer(deps: AppDeps, adapter: GameConversationAdapter, turn: Turn, bugReport = false): Promise<string> {
  if (dailyRoomAt(deps, turn, hasNoLimitNow(deps, turn.userId))) return TASK_LIMIT_TEXT;
  // Counts the turn toward the cap. One process at a time serves task chats, so an older claim is a crash's leftover.
  claimAnswer(deps.db, turn, turn.id, 0);
  const images: TurnImage[] = [];
  const files = messageAttachments(deps.sqlite, turn.requestId);
  for (const { kind, name, mime, blobHash } of files) {
    const bytes = kind === 'image' ? await readBlob(deps.blobStore, blobHash) : null;
    if (bytes) images.push({ name, mime, bytes });
  }
  const job = findJobRow(deps.db, jobOf(turn));
  const facts = taskFacts(deps, job, await runHistory(deps, job));
  const stop = () => (ownsGame(deps, turn) ? stopFor(deps, findJobRow(deps.db, job.id)) : undefined);
  const result = await adapter.answer({
    threadKey: threadKey(turn),
    turnId: turn.id,
    gameId: turn.gameId,
    scope: { kind: 'edit', branch: job.branchId },
    message: [turn.message, files.length > images.length && '(sent a file you cannot see)'].filter(Boolean).join('\n'),
    sentAt: turn.sentAt,
    recent: recentTurns(deps.db, turn, turn.seq, RECENT_TURNS),
    task: facts,
    replyOnly: true,
    ...(bugReport ? { bugReport: true } : {}),
    ...(images.length ? { images } : {}),
    ...(stop() ? { running: facts.title } : {}),
    signal: AbortSignal.timeout(TURN_TIMEOUT_MS),
  });
  if (bugReport) setBugReportTitle(deps, job.id, facts.title, result.title);
  if (!result.stop) return result.reply;
  // The reply says the task is being stopped, so it is kept only when that came true. The task may have been filed
  // while the model answered, and a second "stop" finds it already stopped.
  let late = false;
  await stop()?.().catch((error: unknown) => {
    late = error instanceof HttpError && error.code === 'job_merged';
    if (!late) deps.log({ event: 'task-stop-failed', jobId: job.id, error: (error as Error).name });
  });
  if (late) return STOP_LATE_TEXT;
  return findJobRow(deps.db, job.id).state === 'cancelled' ? result.reply : STOP_FAILED_TEXT;
}

/** The worker's last steps. Only the owner may see them (#3518), and everyone who may edit the game reads this chat. */
async function runHistory(deps: AppDeps, job: ReturnType<typeof findJobRow>) {
  const { gameId, access } = schema.gameAccess;
  const editor = deps.db
    .select({ gameId })
    .from(schema.gameAccess)
    .where(and(eq(gameId, job.gameId), eq(access, 'edit')))
    .get();
  const work = editor ? undefined : workTarget(deps, job.aiurRepo, job.aiurIssueNumber);
  return work?.runner.history?.(work.ref).catch(() => undefined);
}
