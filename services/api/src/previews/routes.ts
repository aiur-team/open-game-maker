import { dismissalDeadline } from '../review-rounds/dismissal-deadline.js';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { Hono, type Context } from 'hono';
import { eq } from 'drizzle-orm';
import { wasmRuntimeSchema } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { z } from 'zod';

import { HttpError } from '../app/errors.js';
import { resourceOrigin } from '../app/browser-origins.js';
import { parseBody } from '../app/validate.js';
import type { ApiBindings } from '../app/types.js';
import {
  authorizedCreatorReviewGame,
  authorizedGame,
  authorizedPreviewGame,
  authorizedReviewGame,
  isCurrentGameEditor,
} from '../games/authorize.js';
import { hasOwnerRights, isReviewAdmin } from '../games/review-admin.js';
import { findGameBySlugOrId } from '../games/slug.js';
import { requirePrincipal } from '../app/principal.js';
import { bindPreview, canAccessDraft, canPlayPreview } from '../artifacts/grants.js';
import { authorizedPreview } from '../artifacts/authorized-preview.js';
import { artifactEpoch } from '../artifacts/session-grants.js';
import { allowedArtifactRequest } from '../artifacts/app-origin.js';
import { currentArtifactSession } from '../artifacts/current-session.js';
import type { GameRow } from '../games/games.js';
import { issueLiveAccess } from './live.js';
import { rememberLiveBinding } from './live-bindings.js';
import { captureRoundTrack } from '../review-rounds/capture-track.js';
import { requireCommandOwner } from '../commands/owner.js';
import { recordOlderFeedback } from '../review-rounds/older-feedback.js';
import { isTaskRetired } from '../review-rounds/task-links.js';
import {
  getRound,
  latestPublishedPrototypeRound,
  latestRoundForTicket,
  roundForBuild,
} from '../review-rounds/store.js';
import { isChangeCommit } from '../game-source/change-builds.js';
import { listTasks } from '../tasks/list.js';
import {
  beginReviewAnswer,
  bindReviewEpisode,
  discardReviewAnswer,
  readReviewEpisode,
} from '../review-rounds/answer-guard.js';
import {
  answerPreview,
  currentPreview,
  dismissStandalonePreview,
  listEditorPreviews,
  listPreviewHistory,
  listPreviews,
  previewDirectory,
  restoreStandalonePreview,
} from './store.js';

export const prefix = '/api/v1';

const Verdict = z
  .object({
    buildId: z.string().regex(/^preview-[0-9a-f-]{36}$/u),
    verdict: z.enum(['looks right', 'needs work']),
    note: z.string().max(3900).optional(),
    reReview: z.boolean().optional(),
  })
  .strict();

function bindPreviews<T extends { accessId: string; accessExpiresAt: string; sha: string }>(
  c: Context<ApiBindings>,
  game: GameRow,
  previews: T[],
): Omit<T, 'accessId' | 'accessExpiresAt'>[] {
  c.header('Cache-Control', 'no-store');
  const deps = c.get('deps');
  const principal = requirePrincipal(c, ['user']);
  if (!canPlayPreview(deps, game, principal)) return [];
  const editor = canAccessDraft(deps, game, principal) || isReviewAdmin(deps, principal);
  /* A change from outside is played by its game's editors only: nobody checked it for players (#4698). */
  const open = editor ? previews : previews.filter(({ sha }) => !isChangeCommit(deps, game.id, sha));
  return open.map(({ accessId, accessExpiresAt, ...preview }) => {
    return deps.config.allowLegacyFrameAssets === true
      ? {
          ...preview,
          accessId: bindPreview(deps, game.id, accessId, principal.userId, c.req.raw.headers),
          accessExpiresAt,
        }
      : preview;
  });
}

export default new Hono<ApiBindings>()
  .get('/games/live-resolve/:ref/:ticket', (c) => {
    const deps = c.get('deps');
    const principal = requirePrincipal(c, ['user']);
    const game = findGameBySlugOrId(deps.db, c.req.param('ref'));
    if (!game || game.delistedAt !== null) throw new HttpError(404, 'game_not_found');
    const canEdit = canAccessDraft(deps, game, principal);
    const round = latestRoundForTicket(deps.db, game.id, c.req.param('ticket'));
    const isLiveReview =
      round &&
      round.verdict === null &&
      (JSON.parse(round.media) as { kind: string; ref: string }[]).some(
        (item) => item.kind === 'build' && item.ref === `live-${round.id}`,
      );
    if (!canEdit && !(isReviewAdmin(deps, principal) && isLiveReview)) throw new HttpError(404, 'game_not_found');
    c.header('Cache-Control', 'no-store');
    return c.json({
      game: {
        id: game.id,
        owner:
          hasOwnerRights(deps, game, principal) &&
          principal.capability === 'creator' &&
          principal.platformRole !== 'qa' &&
          canEdit,
      },
    });
  })
  .get('/games/:gameId/live/:ticket', async (c) => {
    const deps = c.get('deps');
    const game = authorizedReviewGame(c);
    c.header('Cache-Control', 'no-store');
    const principal = requirePrincipal(c, ['user']);
    const round = latestRoundForTicket(deps.db, game.id, c.req.param('ticket'));
    const isLiveReview =
      round &&
      round.verdict === null &&
      (JSON.parse(round.media) as { kind: string; ref: string }[]).some(
        (item) => item.kind === 'build' && item.ref === `live-${round.id}`,
      );
    if (!(isReviewAdmin(deps, principal) && isLiveReview) && !canAccessDraft(deps, game, principal))
      throw new HttpError(404, 'live_preview_not_found');
    if (!allowedArtifactRequest(c)) throw new HttpError(404, 'live_preview_not_found');
    const userEpoch = artifactEpoch(deps.db, 'user', principal.userId);
    const gameEpoch = artifactEpoch(deps.db, 'game', game.id);
    const live = await issueLiveAccess(deps, game, c.req.param('ticket'));
    if (
      !currentArtifactSession(c) ||
      userEpoch !== artifactEpoch(deps.db, 'user', principal.userId) ||
      gameEpoch !== artifactEpoch(deps.db, 'game', game.id)
    )
      throw new HttpError(404, 'live_preview_not_found');
    const expectedGeneration = c.req.query('generation');
    if (expectedGeneration !== undefined && expectedGeneration !== live.version)
      throw new HttpError(409, 'live_preview_changed');
    rememberLiveBinding(deps, principal.userId, game.id, c.req.param('ticket'), live.version, live.accessId, game);
    const legacy = deps.config.allowLegacyFrameAssets === true && c.req.header('x-ogm-live-transport') !== '1';
    return c.json({
      gameId: game.id,
      version: live.version,
      design: live.design,
      ...(legacy ? { accessId: bindPreview(deps, game.id, live.accessId, principal.userId, c.req.raw.headers) } : {}),
    });
  })
  .get('/games/:gameId/editor/previews', async (c) => {
    const game = authorizedGame(c, 'game.edit');
    const previews = await listEditorPreviews(c.get('deps'), game.id);
    return c.json({ previews: bindPreviews(c, game, previews) });
  })
  .get('/games/:gameId/previews', async (c) => {
    const game = authorizedPreviewGame(c);
    const deps = c.get('deps');
    const currentPreviews = await listPreviews(deps, game.id);
    const buildIds = deps.db
      .select()
      .from(schema.reviewRounds)
      .where(eq(schema.reviewRounds.gameId, game.id))
      .all()
      .filter((round) => !round.verdict && round.track !== 'prototype-publish')
      .flatMap((round) =>
        (JSON.parse(round.media) as { kind: string; ref: string }[])
          .filter((item) => item.kind === 'build')
          .map((item) => item.ref),
      );
    const candidates = [...currentPreviews, ...(await listPreviewHistory(deps, game.id, buildIds))];
    const previews = candidates.filter((preview, index) => {
      if (preview.answered || candidates.findIndex((item) => item.buildId === preview.buildId) !== index) return false;
      if (isTaskRetired(deps.db, game.id, 'preview', preview.buildId)) return false;
      if (
        deps.db
          .select()
          .from(schema.previewDismissals)
          .where(eq(schema.previewDismissals.buildId, preview.buildId))
          .get()
      )
        return false;
      const round = roundForBuild(deps.db, game.id, preview.ticket, preview.buildId);
      if (!round)
        return currentPreviews.some((current) => current.buildId === preview.buildId) && currentPreview(deps, preview);
      if (round.track === 'prototype-publish') return false;
      return (
        !round.verdict &&
        !deps.db.select().from(schema.reviewDismissals).where(eq(schema.reviewDismissals.roundId, round.id)).get() &&
        !deps.db.select().from(schema.olderReviewFeedback).where(eq(schema.olderReviewFeedback.roundId, round.id)).get()
      );
    });
    const repo = game.githubOwner && game.githubRepo ? { owner: game.githubOwner, name: game.githubRepo } : undefined;
    const principal = requirePrincipal(c, ['user']);
    /* The review question, pending note and source revision stay with editors; players see only the build. */
    const reviewer =
      principal.platformRole === 'qa' || isReviewAdmin(deps, principal) || isCurrentGameEditor(deps, game, principal);
    const named = await Promise.all(
      bindPreviews(c, game, previews).map(async (preview) => {
        const title = await deps.registry.workerTitle?.(preview.ticket, repo).catch(() => '');
        const round = roundForBuild(deps.db, game.id, preview.ticket, preview.buildId);
        return {
          ...preview,
          ...(reviewer ? {} : { pendingMessage: undefined, sha: undefined, branchId: undefined }),
          ...(title ? { title } : {}),
          ...(reviewer && round?.question ? { question: round.question } : {}),
        };
      }),
    );
    return c.json({ previews: named });
  })
  .get('/games/:gameId/previews/:ticket/:buildId/task', async (c) => {
    const user = requireCommandOwner(c);
    const game = authorizedCreatorReviewGame(c);
    const deps = c.get('deps');
    const ticket = c.req.param('ticket');
    const buildId = c.req.param('buildId');
    const commandId = c.req.query('commandId');
    if (!/^[1-9]\d{0,15}$/u.test(ticket) || !/^preview-[0-9a-f-]{36}$/u.test(buildId) || !commandId)
      throw new HttpError(404, 'preview_not_found');
    const page = await listTasks(deps, user, resourceOrigin(deps.config, c.req.raw));
    const task = page.tasks.find(
      ({ identity }) =>
        identity.source === 'game' &&
        identity.game_id === game.id &&
        identity.ticket === ticket &&
        identity.command_id === commandId,
    );
    const roundId = task?.command.review_round_id;
    const round = roundId ? getRound(deps.db, game.id, roundId) : undefined;
    let matches = false;
    try {
      matches = Boolean(
        round &&
        round.ticket === ticket &&
        (JSON.parse(round.media) as { kind: string; ref: string }[]).some(
          (item) => item.kind === 'build' && item.ref === buildId,
        ),
      );
    } catch {
      /* An invalid round cannot grant preview access. */
    }
    if (!matches) throw new HttpError(404, 'preview_not_found');
    const previews = [
      ...(await listEditorPreviews(deps, game.id)),
      ...(await listPreviewHistory(deps, game.id, [buildId])),
    ];
    const preview = previews.find((item) => item.ticket === ticket && item.buildId === buildId);
    const bound = preview ? bindPreviews(c, game, [preview])[0] : undefined;
    if (!bound) throw new HttpError(404, 'preview_not_found');
    return c.json({ preview: bound });
  })
  .get('/games/:gameId/previews/:ticket/design', async (c) => {
    const game = authorizedPreviewGame(c);
    const deps = c.get('deps');
    const principal = requirePrincipal(c, ['user']);
    const ticket = c.req.param('ticket');
    const buildId = c.req.query('buildId');
    if (!buildId) throw new HttpError(404, 'preview_not_found');
    if (principal.platformRole === 'qa' || !(canAccessDraft(deps, game, principal) || isReviewAdmin(deps, principal))) {
      if (!(await authorizedPreview(deps, principal, game.id, ticket, buildId)))
        throw new HttpError(404, 'preview_not_found');
    } else {
      const available = [
        ...(await listEditorPreviews(deps, game.id)),
        ...(await listPreviewHistory(deps, game.id, [buildId])),
      ];
      if (!available.some((item) => item.ticket === ticket && item.buildId === buildId))
        throw new HttpError(404, 'preview_not_found');
    }
    const directory = previewDirectory(deps, game.id, buildId);
    const [rawDesign, manifest] = await Promise.all([
      readFile(join(directory, 'design', 'design.json'), 'utf8'),
      readFile(join(directory, 'manifest.json'), 'utf8')
        .then((value) => JSON.parse(value) as { wasmRuntime?: unknown } | null)
        .catch(() => undefined),
    ]);
    const wasmRuntime = wasmRuntimeSchema.safeParse(manifest?.wasmRuntime).data;
    return c.json({ rev: 0, doc: JSON.parse(rawDesign) as unknown, ...(wasmRuntime ? { wasmRuntime } : {}) });
  })
  .post('/games/:gameId/previews/:ticket/:buildId/dismiss', async (c) => {
    requireCommandOwner(c);
    const game = authorizedCreatorReviewGame(c);
    const ticket = c.req.param('ticket');
    if (!/^[1-9]\d{0,15}$/u.test(ticket)) throw new HttpError(400, 'invalid_ticket');
    const at = await dismissStandalonePreview(c.get('deps'), game.id, ticket, c.req.param('buildId'));
    if (!at) throw new HttpError(409, 'preview_changed');
    return c.json({ status: 'dismissed', remainingMs: Math.max(0, dismissalDeadline(at) - Date.now()) });
  })
  .delete('/games/:gameId/previews/:ticket/:buildId/dismiss', async (c) => {
    requireCommandOwner(c);
    const game = authorizedCreatorReviewGame(c);
    const ticket = c.req.param('ticket');
    if (!/^[1-9]\d{0,15}$/u.test(ticket)) throw new HttpError(400, 'invalid_ticket');
    if (!(await restoreStandalonePreview(c.get('deps'), game.id, ticket, c.req.param('buildId'))))
      throw new HttpError(409, 'review_dismissal_expired');
    return c.json({ status: 'restored' });
  })
  .post('/games/:gameId/previews/:ticket/answer', async (c) => {
    requireCommandOwner(c);
    const game = authorizedCreatorReviewGame(c);
    const { buildId, verdict, note, reReview } = await parseBody(c, Verdict);
    const ticket = c.req.param('ticket');
    if (!/^[1-9]\d{0,15}$/u.test(ticket)) throw new HttpError(400, 'invalid_ticket');
    const round = roundForBuild(c.get('deps').db, game.id, ticket, buildId);
    if (
      round &&
      (round.track === 'prototype-publish'
        ? latestPublishedPrototypeRound(c.get('deps').db, game.id)
        : latestRoundForTicket(c.get('deps').db, game.id, ticket)
      )?.id !== round.id
    ) {
      const available = [
        ...(await listEditorPreviews(c.get('deps'), game.id)),
        ...(await listPreviewHistory(c.get('deps'), game.id)),
      ];
      if (!available.some((preview) => preview.ticket === ticket && preview.buildId === buildId && !preview.answered))
        throw new HttpError(409, 'preview_changed');
      const saved = c.get('deps').db.transaction((tx) =>
        recordOlderFeedback(tx, game.id, round.id, {
          verdict: verdict === 'looks right' ? 'approved' : 'needs_work',
          note,
          reReview,
        }),
      );
      if (!saved) throw new HttpError(409, 'review_round_answered');
      return c.json({ status: 'answered' });
    }
    if (round && (verdict === 'needs work' || note?.trim()) && reReview === false)
      await captureRoundTrack(c.get('deps'), round);
    const message = `Preview review of ${buildId}: ${verdict}.${note ? `\n${note}` : ''}${verdict === 'needs work' || reReview === true || (note?.trim() && reReview !== undefined) ? `\nRe-review: ${reReview === false ? 'unchecked; use discretion' : 'required'}.` : ''}`;
    const deps = c.get('deps');
    const guard = beginReviewAnswer(deps.db, game.id, ticket, `preview:${buildId}`);
    const answered = await answerPreview(c.get('deps'), game.id, ticket, buildId, message, verdict, note, reReview);
    if (!answered) {
      const current = [...(await listEditorPreviews(deps, game.id)), ...(await listPreviewHistory(deps, game.id))];
      if (
        guard &&
        !current.some((preview) => preview.ticket === ticket && preview.buildId === buildId && preview.answered)
      )
        discardReviewAnswer(deps.db, game.id, ticket, guard);
      throw new HttpError(409, 'preview_changed');
    }
    const episode = await readReviewEpisode(
      deps.registry.reviewEpisode,
      game.githubOwner && game.githubRepo ? { owner: game.githubOwner, name: game.githubRepo } : undefined,
      ticket,
      ['agent:human-review', ...(game.slug ? [`${game.slug}:human-review`] : [])],
    );
    if (guard) bindReviewEpisode(deps.db, game.id, ticket, guard, episode);
    return c.json({ status: 'answered' });
  });
