import { createHash } from 'node:crypto';

import type { BlobHash } from '@ogm/blob-store';
import { CommandOption, GameCommand, MAX_COMMAND_OPTIONS, type CommandAnswerBody } from '@ogm/contracts';
import { schema, type Db } from '@ogm/db';
import { and, eq, gt, lt } from 'drizzle-orm';
import { z } from 'zod';

import { HttpError } from '../app/errors.js';
import type { AppDeps } from '../app/types.js';
import { reviewMediaUrl } from '../blobs/review-url.js';
import { claimAttachments, getAttachment, readBlob } from '../build-chat/attachments.js';
import { dismissInbox, inboxDismissals, inboxHidden } from '../commands/dismissals.js';
import { dismissalDeadline } from '../review-rounds/dismissal-deadline.js';
import { reviewNumbers } from '../reviews/numbers.js';
import { reviewMessage, reviewProblem } from '../reviews/review-answer.js';
import { tryRecordReview } from '../reviews/store.js';
import { webpSize } from '../reports/approval.js';

// A decision that an agent from outside raised on a ticket (#4697). OGM keeps it, with no daemon behind it. The owner
// sees it as a Command like any other, and the agent fetches the answer.

const VERSION = 1;

export const RaiseBody = z
  .object({
    /** The same id again raises nothing new. */
    requestId: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/u),
    question: GameCommand.shape.question,
    /** `picture` is an upload to the ticket's conversation. All options have one, or none. */
    options: z
      .array(z.object({ label: CommandOption.shape.label, picture: z.string().min(1).max(100).optional() }).strict())
      .min(2)
      .max(MAX_COMMAND_OPTIONS),
    /** The number of the option the agent would take, from 1. */
    recommend: z.number().int().positive().optional(),
    pick: z.enum(['one', 'many']).default('one'),
    blocking: z.boolean().default(false),
  })
  .strict()
  .refine(({ recommend, options }) => recommend === undefined || recommend <= options.length);

type Picture = { hash: BlobHash; width: number; height: number };
type Raised = {
  id: string;
  ticket: string;
  question: string;
  options: { id: string; label: string; picture?: Picture }[];
  recommend?: string;
  pick: 'one' | 'many';
  blocking: boolean;
  at: string;
  answer?: { option: string; label: string; text: string; at: string };
  withdrawn?: true;
};

const prefix = (gameId: string) => `agent-review:${gameId}`;
const keyOf = (gameId: string, id: string) => `${prefix(gameId)}:${id}`;

function write(db: Pick<Db, 'insert'>, gameId: string, raised: Raised): void {
  const value = JSON.stringify(raised);
  db.insert(schema.appMeta)
    .values({ key: keyOf(gameId, raised.id), value })
    .onConflictDoUpdate({ target: schema.appMeta.key, set: { value } })
    .run();
}

export function findRaised(db: Db, gameId: string, id: string): Raised | undefined {
  const row = db
    .select()
    .from(schema.appMeta)
    .where(eq(schema.appMeta.key, keyOf(gameId, id)))
    .get();
  return row && (JSON.parse(row.value) as Raised);
}

/** The questions of a game that wait for an answer, oldest first. */
function waiting(db: Db, gameId: string): Raised[] {
  const { appMeta } = schema;
  /* ';' follows ':', so this reads the game's own keys by the index. */
  const own = and(gt(appMeta.key, `${prefix(gameId)}:`), lt(appMeta.key, `${prefix(gameId)};`));
  return db
    .select()
    .from(appMeta)
    .where(own)
    .all()
    .map((row) => JSON.parse(row.value) as Raised)
    .filter(({ answer, withdrawn }) => !answer && !withdrawn)
    .sort((left, right) => left.at.localeCompare(right.at));
}

export async function raise(
  deps: AppDeps,
  input: { gameId: string; ticket: string; key: string; creatorId: string; body: z.output<typeof RaiseBody> },
): Promise<{ id: string; fresh: boolean }> {
  const { gameId, ticket, key, creatorId, body } = input;
  const digest = createHash('sha256').update(JSON.stringify([gameId, ticket, creatorId, body.requestId]));
  /* The form that a Task's identity requires. */
  const id = `dec_${digest.digest('hex').slice(0, 16)}`;
  if (findRaised(deps.db, gameId, id)) return { id, fresh: false };
  const uploads = [...new Set(body.options.flatMap(({ picture }) => picture ?? []))];
  if (uploads.length && body.options.some(({ picture }) => picture === undefined))
    throw new HttpError(400, 'pictures_incomplete');
  const pictures = new Map<string, Picture>();
  for (const upload of uploads) {
    const row = getAttachment(deps.sqlite, upload);
    if (!row || row.jobId !== key || row.creatorId !== creatorId) throw new HttpError(422, 'attachment_not_found');
    const size = webpSize((await readBlob(deps.blobStore, row.blobHash)) ?? Buffer.alloc(0));
    if (!size) throw new HttpError(422, 'invalid_image');
    pictures.set(upload, { hash: row.blobHash, ...size });
  }
  return deps.db.transaction((tx) => {
    /* The same request may have come twice at once. */
    if (findRaised(tx as unknown as Db, gameId, id)) return { id, fresh: false };
    if (uploads.length) claimAttachments(deps.sqlite, { ids: uploads, jobId: key, creatorId, messageId: id });
    write(tx, gameId, {
      id,
      ticket,
      question: body.question,
      options: body.options.map(({ label, picture }, index) => ({
        id: String(index + 1),
        label,
        ...(picture ? { picture: pictures.get(picture)! } : {}),
      })),
      ...(body.recommend ? { recommend: String(body.recommend) } : {}),
      pick: body.pick,
      blocking: body.blocking,
      at: new Date().toISOString(),
    });
    return { id, fresh: true };
  });
}

async function command(deps: AppDeps, gameId: string, raised: Raised, origin?: string): Promise<GameCommand> {
  const { id, ticket, question, recommend, blocking, pick, at } = raised;
  const options = await Promise.all(
    raised.options.map(async ({ id: option, label, picture }) => {
      if (!picture) return { id: option, label };
      const { hash, width, height } = picture;
      const url = await reviewMediaUrl(deps, `game:${gameId}`, hash, origin);
      return { id: option, label, media: { url, width, height, kind: 'image' as const } };
    }),
  );
  return {
    job_id: null,
    ticket,
    title: question.slice(0, 200).trim(),
    command_id: id,
    decision_id: id,
    version: VERSION,
    question,
    options,
    ...(recommend ? { recommend } : {}),
    blocking,
    pick,
    opened_at: at,
    ...(raised.options.some(({ picture }) => picture) ? {} : { text_only: true }),
  };
}

/** The Commands of a game that agents from outside raised and the owner has not answered or dismissed. */
export async function raisedCommands(deps: AppDeps, gameId: string, origin?: string): Promise<GameCommand[]> {
  const shown = waiting(deps.db, gameId).filter(({ id }) => !inboxHidden(deps.db, `game:${gameId}`, id, VERSION));
  const numbers = reviewNumbers(
    deps.db,
    gameId,
    shown.map(({ id }) => id),
  );
  return Promise.all(
    shown.map(async (raised) => ({
      ...(await command(deps, gameId, raised, origin)),
      review_number: numbers.get(raised.id)!,
    })),
  );
}

type Answer = Pick<CommandAnswerBody, 'option_id' | 'review' | 'advance'> & { version: number };

export async function answerRaised(deps: AppDeps, gameId: string, raised: Raised, body: Answer) {
  if (body.version !== VERSION) throw new HttpError(409, 'command_changed');
  if (inboxHidden(deps.db, `game:${gameId}`, raised.id, VERSION)) throw new HttpError(409, 'command_dismissed');
  const option = raised.options.find(({ id }) => id === body.option_id);
  if (!option) throw new HttpError(400, 'command_option_invalid');
  if (body.advance) throw new HttpError(400, 'command_advance_invalid');
  const { review } = body;
  const problem = review && reviewProblem(raised.options, review);
  if (problem) throw new HttpError(400, 'command_review_invalid', problem);
  const shown = await command(deps, gameId, raised);
  const current = findRaised(deps.db, gameId, raised.id)!;
  if (current.answer || current.withdrawn) return { status: 'conflict' as const, by: 'other' as const };
  const text = (review && reviewMessage(raised.options, review)) || `Picked ${option.label}`;
  write(deps.db, gameId, {
    ...current,
    answer: { option: option.id, label: option.label, text, at: new Date().toISOString() },
  });
  if (review) tryRecordReview(deps.db, { gameId, command: shown, optionId: option.id, review }, deps.log);
  return { status: 'answered' as const, decision_id: raised.id, option_id: option.id };
}

export function dismissRaised(deps: AppDeps, gameId: string, raised: Raised, version: number) {
  if (version !== VERSION || raised.answer || raised.withdrawn) throw new HttpError(409, 'command_changed');
  return dismissInbox(deps.db, `game:${gameId}`, [{ id: raised.id, version, ticket: raised.ticket }]);
}

/** What the agent may know. A question the owner dismissed stays open until they can no longer undo it. */
export function raisedState(db: Db, gameId: string, { id, answer, withdrawn }: Raised) {
  if (answer) return { id, status: 'answered' as const, answer };
  if (withdrawn) return { id, status: 'withdrawn' as const };
  const dismissed = inboxDismissals(db).some(
    ({ source, dismissedAt, commands }) =>
      source === `game:${gameId}` &&
      Date.now() >= dismissalDeadline(dismissedAt) &&
      commands.some((item) => item.id === id),
  );
  return { id, status: dismissed ? ('dismissed' as const) : ('open' as const) };
}

/** A finished ticket asks nothing more. */
export function withdrawRaised(db: Db, gameId: string, ticket: string): void {
  for (const raised of waiting(db, gameId))
    if (raised.ticket === ticket) write(db, gameId, { ...raised, withdrawn: true });
}
