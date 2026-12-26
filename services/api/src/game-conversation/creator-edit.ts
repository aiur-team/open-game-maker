import { and, eq } from 'drizzle-orm';
import { schema, type Db } from '@ogm/db';
import { z } from 'zod';

import type { AppDeps } from '../app/types.js';
import type { GameRow } from '../games/games.js';
import { isReviewStill } from '../review-rounds/still.js';
import { latestRoundForTicket } from '../review-rounds/store.js';
import type { Turn } from './store.js';

export const PREFIX = 'creator-edit:turn:';
export const LABELS = ['lane:creator-edit', 'phase:mock', 'model:low'] as const;
const CLAIM_STALE_MS = 5 * 60_000;

/** What the creator had in view when asking: an editor scene, a category and a still blob of what they saw. */
export const EditorView = z
  .object({
    scene: z
      .string()
      .regex(/^[^\r\n<>]{1,120}$/u)
      .optional(),
    category: z.enum(['art', 'gameplay', 'sound']).optional(),
    /** The editor panel beside the scene: the game's own category and chip ids. */
    panel: z
      .string()
      .regex(/^[a-z][a-z0-9_-]{0,63}(?:\/[a-z][a-z0-9_-]{0,63})?$/u)
      .optional(),
    still: z
      .string()
      .regex(/^sha256:[0-9a-f]{64}$/u)
      .optional(),
  })
  .strict();
export type EditorView = z.output<typeof EditorView>;

export type CreatorEditRecord =
  | { state: 'filing'; gameId: string; at: string }
  | {
      state: 'filed';
      gameId: string;
      repo: string;
      ticket: string;
      url: string;
      category?: EditorView['category'];
      version?: string;
      roundId?: string;
    };

export function readRecord(db: Db, turnId: string): CreatorEditRecord | undefined {
  const row = db
    .select()
    .from(schema.appMeta)
    .where(eq(schema.appMeta.key, PREFIX + turnId))
    .get();
  return row ? (JSON.parse(row.value) as CreatorEditRecord) : undefined;
}

export function writeRecord(db: Db, turnId: string, record: CreatorEditRecord): void {
  const value = JSON.stringify(record);
  db.insert(schema.appMeta)
    .values({ key: PREFIX + turnId, value })
    .onConflictDoUpdate({ target: schema.appMeta.key, set: { value } })
    .run();
}

// One filing per turn: a retry or a concurrent request finds the claim; a claim left by a crash expires.
function claim(db: Db, turnId: string, gameId: string): boolean {
  const key = PREFIX + turnId;
  const value = JSON.stringify({ state: 'filing', gameId, at: new Date().toISOString() });
  if (db.insert(schema.appMeta).values({ key, value }).onConflictDoNothing().run().changes === 1) return true;
  const existing = db.select().from(schema.appMeta).where(eq(schema.appMeta.key, key)).get();
  const record = existing && (JSON.parse(existing.value) as CreatorEditRecord);
  if (!record || record.state !== 'filing' || Date.now() - Date.parse(record.at) < CLAIM_STALE_MS) return false;
  return (
    db
      .update(schema.appMeta)
      .set({ value })
      .where(and(eq(schema.appMeta.key, key), eq(schema.appMeta.value, existing.value)))
      .run().changes === 1
  );
}

function issueBody(turn: Turn, view: EditorView | undefined, origin: string): string {
  const words = turn.message
    .replace(/&/gu, '&amp;')
    .replace(/</gu, '&lt;')
    .split('\n')
    .map((line) => `> ${line}`)
    .join('\n');
  const inView = [
    view?.scene ? `scene \`${view.scene.replace(/`/gu, "'")}\`` : null,
    view?.category ? `category \`${view.category}\`` : null,
    view?.panel ? `panel \`${view.panel}\`` : null,
  ].filter(Boolean);
  return [
    words,
    ...(inView.length ? [`In view: ${inView.join(', ')}`] : []),
    ...(view?.still
      ? [`Still: ${origin.replace(/\/$/u, '')}/blobs/sha256/${view.still.slice('sha256:'.length)} (${view.still})`]
      : []),
    `<!-- gm-creator-edit:${turn.id} -->`,
  ].join('\n\n');
}

/**
 * The owner's change request on their own game files one ticket in the game's repository, without a confirm step.
 * Returns false when this game or host cannot file one, so the turn keeps the confirm flow.
 */
export async function fileCreatorEdit(
  deps: AppDeps,
  game: GameRow,
  turn: Turn,
  title: string,
  view: EditorView | undefined,
  origin: string,
): Promise<boolean> {
  const issues = deps.registry.issueStateWriter;
  const runner = deps.registry.workRunner;
  if ((!runner && !issues?.create) || !game.slug || !game.githubOwner || !game.githubRepo) return false;
  if (readRecord(deps.db, turn.id)?.state === 'filed' || !claim(deps.db, turn.id, game.id)) return true;
  if (view?.still && !(await isReviewStill(deps.blobStore, view.still).catch(() => false)))
    view = { ...view, still: undefined };
  const repo = `${game.githubOwner}/${game.githubRepo}`;
  let issue: { number: number; url: string };
  try {
    const filing = {
      title: title.slice(0, 200),
      body: issueBody(turn, view, origin),
      labels: [`game:${game.slug}`, ...LABELS],
    };
    // The runner files once per turn: a create whose acknowledgment was lost is found by its marker on the retry,
    // never posted twice (#3432).
    issue = runner
      ? await runner
          .file({ repo, ...filing, key: `creator-edit-${turn.id}` })
          .then((ref) => ({ number: ref.issue, url: `https://github.com/${repo}/issues/${ref.issue}` }))
      : await issues!.create!(repo, filing);
    writeRecord(deps.db, turn.id, {
      state: 'filed',
      gameId: game.id,
      repo,
      ticket: String(issue.number),
      url: issue.url,
      ...(view?.category ? { category: view.category } : {}),
    });
  } catch (error) {
    deps.db
      .delete(schema.appMeta)
      .where(eq(schema.appMeta.key, PREFIX + turn.id))
      .run();
    deps.log({ event: 'creator_edit_file_error', gameId: game.id, error: (error as Error).name });
    return true;
  }
  // Queue it for a worker (#3428). A failure leaves the filed ticket for the Executor rather than filing it twice.
  await runner?.start({ repo, issue: issue.number }, `creator-edit-${turn.id}`).catch((error: unknown) => {
    deps.log({ event: 'creator_edit_start_error', gameId: game.id, error: (error as Error).name });
  });
  return true;
}

/** The ticket's progress as the turn shows it. */
export function creatorEditStatus(db: Db, turnId: string) {
  const record = readRecord(db, turnId);
  if (!record) return null;
  if (record.state === 'filing') return { state: 'filing' as const, number: null, url: null };
  const round = latestRoundForTicket(db, record.gameId, record.ticket);
  const state = !round
    ? 'working'
    : round.verdict === null
      ? 'review'
      : round.verdict === 'needs_work'
        ? 'working'
        : round.verdict;
  return { state, number: Number(record.ticket), url: record.url };
}
