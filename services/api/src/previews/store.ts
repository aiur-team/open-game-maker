import { randomUUID } from 'node:crypto';
import { access as fileAccess, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { and, eq, isNull, sql } from 'drizzle-orm';
import {
  builtGameManifestSchema,
  creditsDocumentSchema,
  DesignDocSchema,
  UI_LIBRARY_PREVIEW_LOCK_FILE,
  type ReviewSubmission,
} from '@ogm/contracts';
import { schema } from '@ogm/db';
import { buildDir, markComplete } from '@ogm/games-host/layout';
import type { AppDeps } from '../app/types.js';
import { withArtifactMutation } from '../builds/artifact-lock.js';
import { completeBuildCache } from '../builds/cache-plan.js';
import { BadArchive, untarGz } from '../builds/untar.js';
import { hasDeclaredUiLibrary, verifyUiLibraryContents } from '../builds/ui-library.js';
import { scanBuild } from '../gameplay/paid-integrations.js';
import { paidApisDuringGameplay } from '../gameplay/policy.js';
import { dismissalDeadline } from '../review-rounds/dismissal-deadline.js';
import { answerRound, getRound, latestRoundForTicket, roundForBuild, submitRound } from '../review-rounds/store.js';
import { markReviewAnswered } from '../review-rounds/answer-guard.js';
import { bindRoundBuild } from '../review-rounds/round-build.js';
import { recordTaskSource, setLatestPreview } from '../review-rounds/task-provenance.js';
import { queueReviewDelivery, deliverReview, type ReviewDelivery } from '../commands/review-delivery.js';

export type Preview = {
  gameId: string;
  ticket: string;
  branchId: string;
  buildId: string;
  sha: string;
  createdAt: string;
  answered: boolean;
  accessId: string;
  accessExpiresAt: string;
  pendingMessage?: string;
};

/** A newer review round supersedes an older standalone preview of the same ticket. */
export function currentPreview(deps: AppDeps, preview: Preview): boolean {
  const latest = latestRoundForTicket(deps.db, preview.gameId, preview.ticket);
  const round = roundForBuild(deps.db, preview.gameId, preview.ticket, preview.buildId);
  if (round) return round.verdict === null && latest?.id === round.id;
  return !latest || Date.parse(latest.postedAt) < Date.parse(preview.createdAt);
}

const ticketPattern = /^[1-9]\d{0,15}$/u;
const root = (deps: AppDeps, gameId: string) => join(deps.config.gamesRoot, '.previews', gameId);
const ACCESS_TTL = 60 * 60 * 1000;

function access() {
  return { accessId: `pv-${randomUUID()}`, accessExpiresAt: new Date(Date.now() + ACCESS_TTL).toISOString() };
}

function checkKey(deps: AppDeps, gameId: string, ticket: string) {
  buildDir(deps.config.gamesRoot, gameId, 'preview-check');
  if (!ticketPattern.test(ticket)) throw new BadArchive('invalid_ticket');
}

async function readPreview(file: string): Promise<Preview | null> {
  try {
    return JSON.parse(await readFile(file, 'utf8')) as Preview;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

async function writePreview(file: string, value: Preview): Promise<void> {
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, JSON.stringify(value), { flag: 'wx' });
    await rename(temporary, file);
  } finally {
    await rm(temporary, { force: true });
  }
}

async function json(file: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(file, 'utf8')) as unknown;
  } catch {
    return null;
  }
}

/** An upload becomes visible only after its complete immutable build is on disk. `files` is its archive, or writes it. */
export async function createPreview(
  deps: AppDeps,
  gameId: string,
  ticket: string,
  sha: string,
  files: Buffer | ((target: string) => Promise<unknown>),
  branchId = 'main',
) {
  checkKey(deps, gameId, ticket);
  const game = deps.db.select().from(schema.games).where(eq(schema.games.id, gameId)).get();
  if (!game?.githubOwner || !game.githubRepo || !deps.registry.reviewHold)
    throw new BadArchive('review_hold_unavailable');
  let targetBranch = branchId;
  if (game.githubPath === '') {
    const repo = `${game.githubOwner}/${game.githubRepo}`.toLowerCase();
    const issue = Number(ticket);
    if (!Number.isSafeInteger(issue)) throw new BadArchive('invalid_ticket');
    const linked = deps.db
      .select({ branchId: schema.jobs.branchId })
      .from(schema.jobTickets)
      .innerJoin(schema.jobs, eq(schema.jobs.id, schema.jobTickets.jobId))
      .where(
        and(
          sql`lower(${schema.jobTickets.repo}) = ${repo}`,
          eq(schema.jobTickets.issueNumber, issue),
          eq(schema.jobs.gameId, gameId),
        ),
      )
      .get();
    const direct =
      linked ??
      deps.db
        .select({ branchId: schema.jobs.branchId })
        .from(schema.jobs)
        .where(
          and(
            sql`lower(${schema.jobs.aiurRepo}) = ${repo}`,
            eq(schema.jobs.aiurIssueNumber, issue),
            eq(schema.jobs.gameId, gameId),
          ),
        )
        .get();
    if (direct) targetBranch = direct.branchId;
  }
  const assertAllowed = async () => {
    try {
      if (await deps.registry.reviewHold!(`${game.githubOwner}/${game.githubRepo}`, ticket))
        throw new BadArchive('review_ticket_held');
    } catch (error) {
      if (error instanceof BadArchive) throw error;
      throw new BadArchive('review_hold_unavailable');
    }
  };
  return withArtifactMutation(async () => {
    await assertAllowed();
    const buildId = `preview-${randomUUID()}`;
    const directory = root(deps, gameId);
    const temporary = join(directory, `.${buildId}`);
    const target = join(directory, '.builds', buildId);
    const previous = await readPreview(join(directory, `${ticket}.json`));
    if (previous) {
      const round = roundForBuild(deps.db, gameId, ticket, previous.buildId);
      const dismissal = round
        ? deps.db.select().from(schema.reviewDismissals).where(eq(schema.reviewDismissals.roundId, round.id)).get()
        : undefined;
      if (
        round &&
        round.verdict === null &&
        !dismissal?.deliveredAt &&
        latestRoundForTicket(deps.db, gameId, ticket)?.id === round.id
      )
        throw new BadArchive('review_round_open');
    }
    let installed = false;
    try {
      await mkdir(temporary, { recursive: true });
      await (typeof files === 'function' ? files(temporary) : untarGz(files, temporary));
      const index = await readFile(join(temporary, 'index.html'), 'utf8').catch(() => null);
      if (index === null || index.includes('="/assets/')) throw new BadArchive('index_invalid');
      const manifest = builtGameManifestSchema.safeParse(await json(join(temporary, 'manifest.json')));
      if (!manifest.success || !(await hasDeclaredUiLibrary(temporary, manifest.data.uiLibrary)))
        throw new BadArchive('manifest_invalid');
      if (!DesignDocSchema.safeParse(await json(join(temporary, 'design', 'design.json'))).success)
        throw new BadArchive('design_invalid');
      if (!creditsDocumentSchema.safeParse(await json(join(temporary, 'credits.json'))).success)
        throw new BadArchive('credits_invalid');
      const previewLock = join(temporary, UI_LIBRARY_PREVIEW_LOCK_FILE);
      if (!(await verifyUiLibraryContents(temporary, manifest.data.uiLibrary, previewLock)))
        throw new BadArchive('manifest_invalid');
      if (manifest.data.uiLibrary !== undefined) await rm(previewLock, { force: true });
      const integrations = await scanBuild(temporary);
      if (integrations.credentials.length) throw new BadArchive('provider_credential');
      if (integrations.paid.length && !paidApisDuringGameplay(deps.db)) throw new BadArchive('paid_integration');
      await completeBuildCache({
        root: deps.config.gamesRoot,
        files: temporary,
        gameId,
        buildId,
        previousBuildId: null,
        sdkVersion: manifest.data.sdk,
        privateAssets: true,
        uiLibrary: manifest.data.uiLibrary,
      });
      await mkdir(join(directory, '.builds'), { recursive: true });
      await rename(temporary, target);
      installed = true;
      await markComplete(target);
      const preview: Preview = {
        gameId,
        ticket,
        branchId: targetBranch,
        buildId,
        sha,
        createdAt: new Date().toISOString(),
        answered: false,
        ...access(),
      };
      await assertAllowed();
      if (previous && /^preview-[0-9a-f-]{36}$/u.test(previous.buildId)) {
        const history = join(directory, '.history');
        await mkdir(history, { recursive: true });
        await writePreview(join(history, `${previous.buildId}.json`), { ...previous, ...access() });
      }
      recordTaskSource(deps.db, gameId, 'preview', buildId, ticket, `${game.githubOwner}/${game.githubRepo}`);
      await writePreview(join(directory, `${ticket}.json`), preview);
      setLatestPreview(deps.db, gameId, ticket, buildId);
      return preview;
    } catch (error) {
      if (installed) await rm(target, { recursive: true, force: true });
      throw error;
    } finally {
      await rm(temporary, { recursive: true, force: true });
    }
  });
}

// Serialize posting against preview replacement and recheck the exact current build under the same lock.
export async function assertReviewMayPost(deps: AppDeps, gameId: string, submission: ReviewSubmission): Promise<void> {
  if (getRound(deps.db, gameId, submission.id)) return;
  const game = deps.db.select().from(schema.games).where(eq(schema.games.id, gameId)).get();
  if (!game?.githubOwner || !game.githubRepo || !deps.registry.reviewHold) throw new Error('review_hold_unavailable');
  let held: boolean;
  try {
    held = await deps.registry.reviewHold(`${game.githubOwner}/${game.githubRepo}`, submission.ticket);
  } catch {
    throw new Error('review_hold_unavailable');
  }
  if (held) throw new Error('review_ticket_held');
  await bindRoundBuild(deps, gameId, submission);
}

export async function submitReviewRound(
  deps: AppDeps,
  gameId: string,
  submission: ReviewSubmission,
  effort?: import('../review-rounds/store.js').NewReviewRound['effort'],
  audioVerified = false,
) {
  return withArtifactMutation(async () => {
    if (getRound(deps.db, gameId, submission.id))
      return submitRound(deps.db, gameId, submission, effort, audioVerified);
    if (submission.category === 'gameplay' && submission.media.some((item) => item.kind === 'build')) {
      const preview = await readPreview(join(root(deps, gameId), `${submission.ticket}.json`));
      if (
        !preview ||
        preview.answered ||
        preview.sha !== submission.sha ||
        !submission.media.some((item) => item.kind === 'build' && item.ref === preview.buildId)
      )
        throw new Error('preview_not_found');
    }
    await assertReviewMayPost(deps, gameId, submission);
    return submitRound(deps.db, gameId, submission, effort, audioVerified);
  });
}

// History is separate from the current queue so an old round can be inspected without reopening it.
export async function listPreviewHistory(
  deps: AppDeps,
  gameId: string,
  buildIds?: readonly string[],
): Promise<Preview[]> {
  checkKey(deps, gameId, '1');
  return withArtifactMutation(async () => {
    const directory = join(root(deps, gameId), '.history');
    const names = buildIds
      ? [...new Set(buildIds)].map((id) => `${id}.json`)
      : await readdir(directory).catch((error: unknown) => {
          if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [] as string[];
          throw error;
        });
    const history: Preview[] = [];
    for (const name of names.filter((entry) => /^preview-[0-9a-f-]{36}\.json$/u.test(entry))) {
      const preview = await readPreview(join(directory, name));
      if (!preview || preview.gameId !== gameId || `${preview.buildId}.json` !== name) continue;
      try {
        await fileAccess(join(previewDirectory(deps, gameId, preview.buildId), 'index.html'));
      } catch {
        continue;
      }
      const refreshed =
        Date.parse(preview.accessExpiresAt) > Date.now() + 5 * 60_000 ? preview : { ...preview, ...access() };
      if (refreshed !== preview) await writePreview(join(directory, name), refreshed);
      history.push(refreshed);
    }
    return history.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  });
}

export async function listPreviews(deps: AppDeps, gameId: string): Promise<Preview[]> {
  checkKey(deps, gameId, '1');
  return withArtifactMutation(() => listPreviewsUnlocked(deps, gameId, false));
}

/** Serialize dismissal with preview answers and build replacement. */
export async function dismissStandalonePreview(
  deps: AppDeps,
  gameId: string,
  ticket: string,
  buildId: string,
): Promise<string | null> {
  checkKey(deps, gameId, ticket);
  return withArtifactMutation(async () => {
    const preview = await readPreview(join(root(deps, gameId), `${ticket}.json`));
    if (
      !preview ||
      preview.answered ||
      preview.pendingMessage !== undefined ||
      deps.db
        .select()
        .from(schema.appMeta)
        .where(eq(schema.appMeta.key, `review:preview-verdict:${buildId}`))
        .get() ||
      preview.buildId !== buildId ||
      !currentPreview(deps, preview) ||
      roundForBuild(deps.db, gameId, ticket, buildId)
    )
      return null;
    deps.db
      .insert(schema.previewDismissals)
      .values({ buildId, gameId, ticket, dismissedAt: new Date().toISOString() })
      .onConflictDoNothing()
      .run();
    const dismissal = deps.db
      .select()
      .from(schema.previewDismissals)
      .where(eq(schema.previewDismissals.buildId, buildId))
      .get();
    return dismissal?.gameId === gameId && dismissal.ticket === ticket ? dismissal.dismissedAt : null;
  });
}

export async function restoreStandalonePreview(
  deps: AppDeps,
  gameId: string,
  ticket: string,
  buildId: string,
): Promise<boolean> {
  checkKey(deps, gameId, ticket);
  return withArtifactMutation(async () =>
    deps.db.transaction((tx) => {
      const dismissal = tx
        .select()
        .from(schema.previewDismissals)
        .where(eq(schema.previewDismissals.buildId, buildId))
        .get();
      if (
        !dismissal ||
        dismissal.gameId !== gameId ||
        dismissal.ticket !== ticket ||
        dismissal.deliveredAt ||
        Date.now() >= dismissalDeadline(dismissal.dismissedAt)
      )
        return false;
      tx.delete(schema.previewDismissals).where(eq(schema.previewDismissals.buildId, buildId)).run();
      return true;
    }),
  );
}

/** Mark delivery and its ticket guard under the same lock used to replace a preview. */
export async function settlePreviewDismissal(
  deps: AppDeps,
  gameId: string,
  ticket: string,
  buildId: string,
  at: string,
): Promise<void> {
  await withArtifactMutation(async () => {
    const preview = await readPreview(join(root(deps, gameId), `${ticket}.json`));
    deps.db.transaction((tx) => {
      const current =
        preview && !preview.answered && preview.buildId === buildId && currentPreview({ ...deps, db: tx }, preview);
      const updated = tx
        .update(schema.previewDismissals)
        .set({ deliveredAt: at })
        .where(
          and(
            eq(schema.previewDismissals.buildId, buildId),
            eq(schema.previewDismissals.gameId, gameId),
            isNull(schema.previewDismissals.deliveredAt),
          ),
        )
        .run();
      if (updated.changes && current) markReviewAnswered(tx, gameId, ticket);
    });
  });
}

export async function listEditorPreviews(deps: AppDeps, gameId: string): Promise<Preview[]> {
  checkKey(deps, gameId, '1');
  return withArtifactMutation(() => listPreviewsUnlocked(deps, gameId, true));
}

async function listPreviewsUnlocked(deps: AppDeps, gameId: string, includeAnswered: boolean): Promise<Preview[]> {
  const directory = root(deps, gameId);
  const names = await readdir(directory).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  });
  const previews = await Promise.all(
    names.filter((name) => /^[1-9]\d{0,15}\.json$/u.test(name)).map((name) => readPreview(join(directory, name))),
  );
  const open = previews
    .filter((preview): preview is Preview => preview !== null && (includeAnswered || !preview.answered))
    .map((preview) => ({ ...preview, branchId: preview.branchId ?? 'main' }))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const available = await Promise.all(
    open.map(async (preview) => {
      if (!preview.answered) return preview;
      try {
        await fileAccess(join(previewDirectory(deps, gameId, preview.buildId), 'index.html'));
        return preview;
      } catch {
        return null;
      }
    }),
  );
  return Promise.all(
    available
      .filter((preview): preview is Preview => preview !== null)
      .map(async (preview) => {
        if (Date.parse(preview.accessExpiresAt) > Date.now() + 5 * 60_000) return preview;
        const refreshed = { ...preview, ...access() };
        await writePreview(join(directory, `${preview.ticket}.json`), refreshed);
        return refreshed;
      }),
  );
}

/** Deliver first; only the precise version answered is removed from the queue. */
export async function answerPreview(
  deps: AppDeps,
  gameId: string,
  ticket: string,
  buildId: string,
  message: string,
  verdict: 'looks right' | 'needs work',
  note: string | undefined,
  reReview?: boolean,
): Promise<boolean> {
  checkKey(deps, gameId, ticket);
  return withArtifactMutation(async () => {
    const file = join(root(deps, gameId), `${ticket}.json`);
    const preview = await readPreview(file);
    if (!preview || preview.answered || preview.buildId !== buildId) return false;
    if (deps.db.select().from(schema.previewDismissals).where(eq(schema.previewDismissals.buildId, buildId)).get())
      return false;
    if (!currentPreview(deps, preview)) return false;
    if (preview.pendingMessage !== undefined && preview.pendingMessage !== message) {
      const legacy = `Preview review of ${buildId}: ${verdict}.${note ? `\n${note}` : ''}`;
      if (preview.pendingMessage !== legacy) return false;
      message = preview.pendingMessage;
      reReview = undefined; // the legacy message carried no flag, so the verdict keeps none
    }
    const round = roundForBuild(deps.db, gameId, ticket, buildId);
    if (round) {
      const accepted = deps.db.transaction(
        (tx) =>
          latestRoundForTicket(tx, gameId, ticket)?.id === round.id &&
          answerRound(tx, gameId, round.id, {
            verdict: verdict === 'looks right' ? 'approved' : 'needs_work',
            notes: note ?? null,
            reReview,
            source: 'preview',
            at: new Date().toISOString(),
          }),
      );
      if (!accepted) return false;
    }
    if (round) {
      // The durable ledger is the outbox for track rounds; the reconciler owns their delivery.
      await writePreview(file, { ...preview, ...access(), pendingMessage: message, answered: true });
      return true;
    }
    const verdictKey = `review:preview-verdict:${buildId}`;
    const verdictValue = JSON.stringify({
      gameId,
      ticket,
      sha: preview.sha,
      at: preview.createdAt,
      reReview:
        verdict === 'needs work' ? (reReview ?? null) : note?.trim() || reReview === true ? (reReview ?? null) : null,
      message,
    });
    deps.db.transaction((tx) => {
      const existing = tx.select().from(schema.appMeta).where(eq(schema.appMeta.key, verdictKey)).get();
      if (existing && existing.value !== verdictValue) throw new Error('preview_verdict_conflict');
      tx.insert(schema.appMeta).values({ key: verdictKey, value: verdictValue }).onConflictDoNothing().run();
      tx.insert(schema.appMeta)
        .values({ key: `review:latest-preview:${gameId}:${ticket}`, value: buildId })
        .onConflictDoUpdate({ target: schema.appMeta.key, set: { value: buildId } })
        .run();
    });
    if (preview.pendingMessage === undefined) await writePreview(file, { ...preview, pendingMessage: message });
    const game = deps.db.select().from(schema.games).where(eq(schema.games.id, gameId)).get();
    if (!game?.githubOwner || !game.githubRepo) {
      const receipt = await (
        await deps.aiurClientForGame(gameId)
      ).message(ticket, message, `preview:${buildId}`, AbortSignal.timeout(20_000));
      if (receipt.warning === 'outcome_unknown') throw new Error('preview_delivery_unknown');
      await writePreview(file, { ...preview, ...access(), pendingMessage: message, answered: true });
      return true;
    }
    const delivery: ReviewDelivery = {
      source: { kind: 'game', id: gameId },
      repo: { owner: game.githubOwner, name: game.githubRepo },
      ticket,
      decisionId: '',
      version: 1,
      principal: '',
      text: message,
      idempotencyKey: `preview:${buildId}`,
    };
    const deliveryId = queueReviewDelivery(deps, delivery);
    try {
      await deliverReview(deps, deliveryId, delivery, await deps.aiurClientForGame(gameId));
    } catch (error) {
      deps.log({ event: 'preview_review_delivery_failed', error: (error as Error).name });
      if (error instanceof Error && error.message === 'review_message_unconfirmed')
        throw new Error('preview_delivery_unknown', { cause: error });
      throw error;
    }
    await writePreview(file, { ...preview, ...access(), pendingMessage: message, answered: true });
    return true;
  });
}

export function previewDirectory(deps: AppDeps, gameId: string, buildId: string): string {
  checkKey(deps, gameId, '1');
  if (!/^preview-[0-9a-f-]{36}$/u.test(buildId)) throw new Error('invalid preview build id');
  return join(root(deps, gameId), '.builds', buildId);
}
