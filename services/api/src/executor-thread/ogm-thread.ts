import { and, asc, desc, eq, gt, gte, isNotNull, isNull, like, lt, sql } from 'drizzle-orm';

import { schema } from '@ogm/db';

import type { AppDeps } from '../app/types.js';
import { isStopped } from '../costs/stops.js';
import { PASSED_ON, type ExecutorAnswer } from './answer.js';
import { addInboxLine } from './inbox.js';
import { workNote } from './work-note.js';

// The Executor thread while aiur is off (#3431): the owner's messages live in `executor_messages`, each is answered
// at once through the app's tool-free model call, and what needs the Executor itself lands in its inbox file as
// `<UTC> chat <pos> <text>` and waits in the thread, inbox or not, until the Executor answers it (#3955).
// The Executor's own replies come back through the internal route into the same thread.
// The wire shape is aiur's thread API, so the web reads either source unchanged.

type Row = typeof schema.executorMessages.$inferSelect;
export type StoredMedia = { hash: `sha256:${string}`; kind: 'image' | 'audio' | 'video'; mime: string };
export type SendInput = {
  text: string;
  clientRequestId: string;
  /** The send's `context` as given, kept for the record. */
  context: unknown;
  /** The `[Sent from Open Game Maker: …]` note built from it, or null. */
  contextLine: string | null;
  pointed: boolean;
  attachments: StoredMedia[];
};

export const THREAD_INFO = {
  conversation_id: null,
  executor: { attached: true, live: true },
  can_send: true,
  source: 'ogm',
} as const;
export const SAVED = 'Your message is saved here for the Executor. The answer comes later in this chat.';
const ANSWER_DEADLINE_MS = 60_000;
const RECENT = 10;
const DAY_MS = 24 * 60 * 60 * 1000;

const now = () => new Date().toISOString();

export function present(row: Row) {
  const media = JSON.parse(row.attachmentsJson) as StoredMedia[];
  return {
    id: `ogm-${row.pos}`,
    pos: row.pos,
    request_id: row.role === 'operator' ? row.pos : null,
    role: row.role,
    text: row.text,
    attachments: media.map(({ hash, kind, mime }) => {
      const id = hash.slice('sha256:'.length);
      return { id, kind, mime, url: `/api/v1/me/executor/thread/attachments/${id}` };
    }),
    created_at: row.createdAt,
    delivery: 'delivered' as const,
  };
}

// Answers in flight, per app, so a repeated send waits on the first one's answer; and the tail of the per-app answer
// queue, so the owner's messages are answered in the order they were sent.
const inflight = new WeakMap<AppDeps, Map<number, Promise<void>>>();
const queues = new WeakMap<AppDeps, Promise<unknown>>();

export function listMessages(deps: AppDeps, userId: string, after: number, limit: number) {
  // A message still being answered is listed with its answer, never before it: until its send returns the web holds it
  // as a local message with no request id, so listing it earlier would show it twice.
  const held = [...(inflight.get(deps)?.keys() ?? [])].filter((pos) => pos > after);
  const rows = deps.db
    .select()
    .from(schema.executorMessages)
    .where(and(eq(schema.executorMessages.userId, userId), gt(schema.executorMessages.pos, after)))
    .orderBy(asc(schema.executorMessages.pos))
    .limit(limit)
    .all()
    .filter((row) => !held.some((pos) => row.pos >= pos));
  return {
    messages: rows.map(present),
    next_after: rows.at(-1)?.pos ?? after,
    queued: [],
    // Every message still waiting, not only this page's: the reader's cursor has usually passed it when its answer comes.
    waiting: waitingRows(deps, userId).map((row) => row.pos),
  };
}

function waitingRows(deps: AppDeps, userId: string): Row[] {
  return deps.db
    .select()
    .from(schema.executorMessages)
    .where(and(eq(schema.executorMessages.userId, userId), isNotNull(schema.executorMessages.waitingSince)))
    .orderBy(asc(schema.executorMessages.pos))
    .all();
}

const sentFrom = (row: Row) => (JSON.parse(row.contextJson ?? '{}') as { line?: string | null }).line ?? null;
const mediaHashes = (row: Row) => (JSON.parse(row.attachmentsJson) as StoredMedia[]).map((item) => item.hash);

/** The owner's messages the Executor still has to answer, oldest first, as `gm executor waiting` prints them. */
export function listWaiting(deps: AppDeps, userId: string) {
  return waitingRows(deps, userId).map((row) => ({
    pos: row.pos,
    created_at: row.createdAt,
    text: row.text,
    context: sentFrom(row),
    attachments: mediaHashes(row),
  }));
}

/** Whether the owner's thread holds this blob, so only media sent in the thread are served from it. */
export function holdsMedia(deps: AppDeps, userId: string, hash: string): boolean {
  return (
    deps.db
      .select({ pos: schema.executorMessages.pos })
      .from(schema.executorMessages)
      .where(
        and(eq(schema.executorMessages.userId, userId), like(schema.executorMessages.attachmentsJson, `%"${hash}"%`)),
      )
      .get() !== undefined
  );
}

function oneLine(text: string): string {
  return text.replace(/\s+/gu, ' ').trim();
}

function wait(deps: AppDeps, row: Row): void {
  deps.db
    .update(schema.executorMessages)
    .set({ waitingSince: now() })
    .where(eq(schema.executorMessages.pos, row.pos))
    .run();
}

/** Leaves the message waiting for the Executor and tells its inbox. False when no inbox took it; it waits all the same. */
function handOver(deps: AppDeps, row: Row, contextLine: string | null): boolean {
  wait(deps, row);
  const media = mediaHashes(row);
  const line = [
    `chat ${row.pos} ${oneLine(row.text)}`,
    ...(contextLine ? [oneLine(contextLine)] : []),
    ...(media.length ? [`[attachments: ${media.join(' ')}]`] : []),
  ].join(' ');
  if (!addInboxLine(deps, line)) return false;
  deps.db
    .update(schema.executorMessages)
    .set({ deliveredAt: now() })
    .where(eq(schema.executorMessages.pos, row.pos))
    .run();
  return true;
}

function answeredToday(deps: AppDeps, userId: string): number {
  return deps.db
    .select({ pos: schema.executorMessages.pos })
    .from(schema.executorMessages)
    .where(
      and(
        eq(schema.executorMessages.userId, userId),
        eq(schema.executorMessages.role, 'executor'),
        isNotNull(schema.executorMessages.usageMicroUsd),
        gte(schema.executorMessages.createdAt, new Date(Date.now() - DAY_MS).toISOString()),
      ),
    )
    .all().length;
}

async function modelAnswer(deps: AppDeps, row: Row, contextLine: string | null) {
  const conversation = deps.executorConversation;
  const cap = deps.config.gameConversationDailyTurns;
  let usage: number | null = null;
  const stopped = isStopped(deps.db, 'agents');
  if (!conversation || stopped || (cap !== undefined && answeredToday(deps, row.userId) >= cap))
    return { answer: { reply: PASSED_ON, handoff: true }, usage };
  const recent = deps.db
    .select({ role: schema.executorMessages.role, text: schema.executorMessages.text })
    .from(schema.executorMessages)
    .where(and(eq(schema.executorMessages.userId, row.userId), lt(schema.executorMessages.pos, row.pos)))
    .orderBy(desc(schema.executorMessages.pos))
    .limit(RECENT)
    .all()
    .reverse();
  const games = deps.db
    .select({ title: schema.games.title })
    .from(schema.games)
    .where(isNull(schema.games.delistedAt))
    .orderBy(asc(schema.games.title))
    .limit(30)
    .all()
    .map((game) => game.title);
  try {
    const answer: ExecutorAnswer = await conversation.answer(
      {
        message: row.text,
        context: contextLine,
        games,
        work: workNote(deps),
        recent,
        signal: AbortSignal.timeout(ANSWER_DEADLINE_MS),
      },
      (microUsd) => {
        usage = (usage ?? 0) + Math.round(microUsd);
      },
    );
    return { answer, usage };
  } catch (error) {
    deps.log({ event: 'executor_answer_failed', error: (error as Error).name });
    return { answer: { reply: PASSED_ON, handoff: true }, usage: usage ?? 0 };
  }
}

async function answerMessage(deps: AppDeps, row: Row, input: SendInput): Promise<void> {
  // A pointed element is always a comment for the Executor: it goes to the inbox before any model runs.
  let delivered = input.pointed ? handOver(deps, row, input.contextLine) : false;
  const { answer, usage } = await modelAnswer(deps, row, input.contextLine);
  if (answer.handoff && !input.pointed) delivered = handOver(deps, row, input.contextLine);
  let reply = answer.reply;
  // Only the app knows what became of a handed-over message, so it says so after the model's own words, if any.
  if (input.pointed || answer.handoff)
    reply = `${reply.replaceAll(PASSED_ON, '').trim()} ${delivered ? PASSED_ON : SAVED}`.trim();
  addExecutorMessage(deps, row.userId, reply, row.pos, usage);
}

export function addExecutorMessage(
  deps: AppDeps,
  userId: string,
  text: string,
  replyTo: number | null,
  usage: number | null = null,
): Row {
  return deps.db
    .insert(schema.executorMessages)
    .values({ userId, role: 'executor', text, replyTo, usageMicroUsd: usage, createdAt: now() })
    .returning()
    .get();
}

/** The Executor's own answer: it joins the thread and its message no longer waits. Null when there is no such message. */
export function answerWaiting(deps: AppDeps, userId: string, text: string, replyTo: number): Row | null {
  return deps.db.transaction(() => {
    const answered = deps.db
      .update(schema.executorMessages)
      .set({ waitingSince: null })
      .where(
        and(
          eq(schema.executorMessages.userId, userId),
          eq(schema.executorMessages.role, 'operator'),
          eq(schema.executorMessages.pos, replyTo),
        ),
      )
      .run();
    return answered.changes ? addExecutorMessage(deps, userId, text, replyTo) : null;
  });
}

/**
 * Stores the owner's message once per client request id and answers it. Resolves with the stored message when the
 * answer is in or after `waitMs`, whichever is first, so the web's pull right after the send usually shows the reply.
 */
export async function sendMessage(deps: AppDeps, userId: string, input: SendInput, waitMs: number) {
  const inserted = deps.db
    .insert(schema.executorMessages)
    .values({
      userId,
      role: 'operator',
      text: input.text,
      attachmentsJson: JSON.stringify(input.attachments),
      contextJson: JSON.stringify({ context: input.context ?? null, line: input.contextLine }),
      clientRequestId: input.clientRequestId,
      createdAt: now(),
    })
    .onConflictDoNothing()
    .returning()
    .get();
  const row =
    inserted ??
    deps.db
      .select()
      .from(schema.executorMessages)
      .where(
        and(
          eq(schema.executorMessages.userId, userId),
          eq(schema.executorMessages.clientRequestId, input.clientRequestId),
        ),
      )
      .get()!;
  let answering = inflight.get(deps);
  if (!answering) inflight.set(deps, (answering = new Map()));
  let pending = answering.get(row.pos);
  if (inserted) {
    const map = answering;
    const before = queues.get(deps) ?? Promise.resolve();
    pending = before
      .then(() => answerMessage(deps, row, input))
      .catch((error: unknown) => {
        deps.log({ event: 'executor_answer_failed', error: (error as Error).name });
        try {
          wait(deps, row);
          addExecutorMessage(deps, row.userId, SAVED, row.pos);
        } catch {
          // The next startup's recoverUnanswered answers it.
        }
      });
    queues.set(deps, pending);
    map.set(row.pos, pending);
    void pending.finally(() => map.delete(row.pos));
  }
  if (pending) {
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([pending, new Promise((resolve) => (timer = setTimeout(resolve, waitMs)))]);
    clearTimeout(timer);
  }
  return present(row);
}

/**
 * At startup, an owner message whose answer a restart cut off goes to the Executor's inbox with a reply saying so, so
 * none is left with no answer. Its model call is not repeated: the earlier one may already have spent.
 */
export async function recoverUnanswered(deps: AppDeps): Promise<void> {
  const rows = deps.db
    .select()
    .from(schema.executorMessages)
    .where(
      and(
        eq(schema.executorMessages.role, 'operator'),
        sql`NOT EXISTS (SELECT 1 FROM executor_messages AS reply WHERE reply.reply_to = ${schema.executorMessages.pos})`,
      ),
    )
    .orderBy(asc(schema.executorMessages.pos))
    .all();
  const answering = inflight.get(deps);
  for (const row of rows) {
    if (answering?.has(row.pos)) continue;
    const delivered = row.deliveredAt !== null || handOver(deps, row, sentFrom(row));
    addExecutorMessage(deps, row.userId, delivered ? PASSED_ON : SAVED, row.pos);
  }
}
