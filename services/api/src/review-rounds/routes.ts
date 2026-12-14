import { dismissalDeadline } from './dismissal-deadline.js';
import { and, desc, eq, isNull, ne, or, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { schema } from '@ogm/db';
import type { ApiBindings } from '../app/types.js';
import { HttpError } from '../app/errors.js';
import { requirePrincipal } from '../app/principal.js';
import { parseBody } from '../app/validate.js';
import { authorizedActivityGame, authorizedCreatorReviewGame, authorizedReviewGame } from '../games/authorize.js';
import { editorBuildUrl, sliceUrl } from '../games/editor-url.js';
import { currentPreview, listPreviews } from '../previews/store.js';
import { answerRound, getRound, latestPublishedPrototypeRound, latestRoundForTicket } from './store.js';
import { bindReviewEpisode, markReviewAnswered, readReviewEpisode } from './answer-guard.js';
import { captureRoundTrack } from './capture-track.js';
import { logReviewFeedRefresh } from './feed-log.js';
import { requireCommandOwner } from '../commands/owner.js';
import { recordOlderFeedback } from './older-feedback.js';
import { currentPublishedBuild } from '../artifacts/published.js';

export const prefix = '/api/v1';
const Answer = z
  .object({
    verdict: z.enum(['approved', 'needs_work']),
    note: z.string().max(3900).optional(),
    reReview: z.boolean().optional(),
  })
  .strict();

type Media = { kind: string; ref: string; role?: 'target'; meta?: unknown; scenario?: string };
export default new Hono<ApiBindings>()
  .get('/games/:gameId/review-play-check', async (c) => {
    const game = authorizedReviewGame(c);
    const deps = c.get('deps');
    const raw = c.req.query('url') ?? '';
    if (raw.length > 2048 || !URL.canParse(raw)) throw new HttpError(400, 'invalid_play_url');
    const target = new URL(raw);
    const appOrigin = new URL(deps.config.appOrigin).origin;
    const gamePath = `/g/${encodeURIComponent(game.id)}`;
    const livePrefix = game.slug ? `/live/${encodeURIComponent(game.slug)}/` : '';
    const playPath = game.slug ? `/play/${encodeURIComponent(game.slug)}` : '';
    if (
      target.origin !== appOrigin ||
      target.username ||
      target.password ||
      target.hash ||
      !(
        target.pathname === gamePath ||
        target.pathname === `${gamePath}/play` ||
        target.pathname === `${gamePath}/review-play-test` ||
        target.pathname === playPath ||
        (livePrefix &&
          target.pathname.startsWith(livePrefix) &&
          /^[1-9]\d{0,15}$/u.test(target.pathname.slice(livePrefix.length)))
      )
    )
      throw new HttpError(400, 'invalid_play_url');
    c.header('Cache-Control', 'no-store');
    if (livePrefix && target.pathname.startsWith(livePrefix)) {
      const version = await deps
        .reviewLiveVersion?.(game, target.pathname.slice(livePrefix.length))
        .catch(() => undefined);
      if (!version || (target.searchParams.has('generation') && target.searchParams.get('generation') !== version))
        return c.json({ state: 'unchecked' });
      target.searchParams.set('generation', version);
      const result = deps.reviewPlayGate?.(target.href, c.req.header('cookie'), requirePrincipal(c, ['user']).userId);
      return c.json(
        result?.state === 'pass' && result.generation !== version
          ? { state: 'unchecked' }
          : (result ?? { state: 'unchecked' }),
      );
    }
    if (!target.searchParams.get('build')) {
      if (target.pathname === `${gamePath}/review-play-test`) return c.json({ state: 'unchecked' });
      if (target.searchParams.has('v') || target.searchParams.get('mode') === 'edit')
        return c.json({ state: 'unchecked' });
      const build = currentPublishedBuild(deps, game.id);
      if (!build) return c.json({ state: 'unchecked' });
      target.searchParams.set('build', build);
    }
    const result = deps.reviewPlayGate?.(target.href, c.req.header('cookie'), requirePrincipal(c, ['user']).userId) ?? {
      state: 'unchecked' as const,
    };
    return c.json(result.state === 'pass' ? { ...result, url: target.href } : result);
  })
  .get('/games/:gameId/review-rounds', async (c) => {
    const activity = c.req.query('activity') === '1';
    const game = activity ? authorizedActivityGame(c) : authorizedReviewGame(c);
    const deps = c.get('deps');
    const includeGameplay = c.req.query('includeGameplay') === '1';
    const offsetText = c.req.query('activityOffset') ?? '0';
    if (activity && (!/^\d{1,8}$/u.test(offsetText) || !Number.isSafeInteger(Number(offsetText))))
      throw new HttpError(400, 'invalid_offset');
    const historyTicket = c.req.query('historyTicket');
    if (historyTicket !== undefined && !/^[1-9]\d*$/u.test(historyTicket)) throw new HttpError(400, 'invalid_ticket');
    const rounds = deps.db
      .select()
      .from(schema.reviewRounds)
      .where(
        and(
          eq(schema.reviewRounds.gameId, game.id),
          historyTicket
            ? eq(schema.reviewRounds.ticket, historyTicket)
            : activity
              ? undefined
              : isNull(schema.reviewRounds.verdict),
          historyTicket || activity
            ? undefined
            : sql`NOT EXISTS (SELECT 1 FROM review_dismissals WHERE round_id = ${schema.reviewRounds.id})`,
          historyTicket || activity
            ? undefined
            : sql`NOT EXISTS (SELECT 1 FROM older_review_feedback WHERE round_id = ${schema.reviewRounds.id})`,
          or(
            ne(schema.reviewRounds.category, 'gameplay'),
            sql`EXISTS (SELECT 1 FROM json_each(${schema.reviewRounds.media}) WHERE json_extract(value, '$.kind') = 'build')`,
          ),
          includeGameplay
            ? undefined
            : or(
                ne(schema.reviewRounds.category, 'gameplay'),
                eq(schema.reviewRounds.track, 'prototype-publish'),
                sql`EXISTS (SELECT 1 FROM json_each(${schema.reviewRounds.media}) WHERE json_extract(value, '$.kind') = 'build' AND json_extract(value, '$.ref') = 'live-' || ${schema.reviewRounds.id})`,
              ),
        ),
      )
      .orderBy(
        ...(activity
          ? [desc(schema.reviewRounds.postedAt), desc(schema.reviewRounds.id)]
          : [desc(sql`julianday(${schema.reviewRounds.postedAt})`), desc(sql`rowid`)]),
      )
      .limit(activity ? 20 : -1)
      .offset(activity ? Number(offsetText) : 0)
      .all();
    const result = await Promise.all(
      rounds.map(async (round) => {
        const media = JSON.parse(round.media) as Media[];
        const dismissal = historyTicket
          ? deps.db.select().from(schema.reviewDismissals).where(eq(schema.reviewDismissals.roundId, round.id)).get()
          : undefined;
        const feedback = historyTicket
          ? deps.db
              .select()
              .from(schema.olderReviewFeedback)
              .where(eq(schema.olderReviewFeedback.roundId, round.id))
              .get()
          : undefined;
        const latest =
          round.track === 'prototype-publish'
            ? latestPublishedPrototypeRound(deps.db, game.id)
            : latestRoundForTicket(deps.db, game.id, round.ticket);
        const items = await Promise.all(
          media
            .filter(
              (item) =>
                (['still', 'clip'].includes(item.kind) ||
                  (item.kind === 'audio' &&
                    round.audioVerified &&
                    round.category === 'sound' &&
                    round.phase === 'mock')) &&
                /^sha256:[0-9a-f]{64}$/u.test(item.ref),
            )
            .map(async (item) => ({
              kind: item.kind,
              ...(item.role === 'target' ? { role: item.role } : {}),
              ...(item.meta === undefined ? {} : { meta: item.meta }),
              id: item.ref,
              url: new URL(`/blobs/sha256/${item.ref.slice(7)}`, deps.config.appOrigin).href,
            })),
        );
        const build = media.find((item) => item.kind === 'build');
        const published = round.track === 'prototype-publish' ? build : undefined;
        const live =
          build?.ref === `live-${round.id}` && game.slug && /^[1-9]\d{0,15}$/u.test(round.ticket) ? build : undefined;
        const liveUrl = live
          ? new URL(
              `/live/${encodeURIComponent(game.slug!)}/${encodeURIComponent(round.ticket)}`,
              deps.config.appOrigin,
            )
          : undefined;
        if (liveUrl && live?.scenario) liveUrl.searchParams.set('scenario', live.scenario);
        const liveVersion = liveUrl
          ? await deps.reviewLiveVersion?.(game, round.ticket).catch(() => undefined)
          : undefined;
        if (liveUrl && liveVersion) liveUrl.searchParams.set('generation', liveVersion);
        const candidatePlay =
          liveUrl?.href ??
          (published ? editorBuildUrl(deps.config.appOrigin, game.id, published.ref, published.scenario) : null);
        const candidateSlice = published?.scenario
          ? sliceUrl(deps.config.appOrigin, game.id, published.ref, published.scenario)
          : null;
        const checkPlay =
          candidatePlay && (!liveUrl || liveVersion)
            ? deps.reviewPlayGate?.(candidatePlay, c.req.header('cookie'), requirePrincipal(c, ['user']).userId)
            : undefined;
        const checkSlice = candidateSlice
          ? deps.reviewPlayGate?.(candidateSlice, c.req.header('cookie'), requirePrincipal(c, ['user']).userId)
          : undefined;
        let checkedPlay = checkPlay?.state === 'pass' ? candidatePlay : null;
        if (checkedPlay && liveUrl) {
          if (!checkPlay?.generation || checkPlay.generation !== liveVersion) checkedPlay = null;
          else {
            const pinned = new URL(checkedPlay);
            pinned.searchParams.set('generation', checkPlay.generation);
            checkedPlay = pinned.href;
          }
        }
        return {
          id: round.id,
          ticket: round.ticket,
          round: round.round,
          superseded: latest?.id !== round.id,
          track: round.track,
          category: round.category,
          ...(includeGameplay ? { buildId: media.find((item) => item.kind === 'build')?.ref ?? null } : {}),
          question: round.question,
          works: JSON.parse(round.works) as string[],
          limitations: JSON.parse(round.limitations) as string[],
          decisionIds: JSON.parse(round.decisionIds) as string[],
          clipStatus: round.clipStatus,
          sourceTickets: JSON.parse(round.sourceTickets) as string[],
          playUrl: checkedPlay,
          sliceUrl: checkSlice?.state === 'pass' ? candidateSlice : null,
          playUnchecked: Boolean((candidatePlay && !checkedPlay) || (candidateSlice && checkSlice?.state !== 'pass')),
          media: items,
          postedAt: round.postedAt,
          ...(historyTicket
            ? {
                verdict: dismissal ? 'dismissed' : (feedback?.verdict ?? round.verdict),
                verdictAt: dismissal?.dismissedAt ?? feedback?.answeredAt ?? round.verdictAt,
                reReview: feedback?.reReview ?? round.reReview,
                changedPerNotesSha: deps.db
                  .select()
                  .from(schema.appMeta)
                  .where(eq(schema.appMeta.key, `review:changed-advance:${round.id}`))
                  .get()
                  ? round.changedPerNotesSha
                  : null,
              }
            : {}),
        };
      }),
    );
    await logReviewFeedRefresh(
      'rounds',
      game.id,
      result.map((round) => ({ ticket: round.ticket, id: round.id, postedAt: round.postedAt })),
      deps.log,
      deps.reviewLogPath,
    );
    const previewChanges: { id: string; postedAt: string; sha: string }[] = [];
    if (historyTicket) {
      const values = new Map(
        deps.db
          .select()
          .from(schema.appMeta)
          .all()
          .map((row) => [row.key, row.value]),
      );
      for (const [key, value] of values) {
        if (!key.startsWith('review:preview-verdict:')) continue;
        const id = key.slice('review:preview-verdict:'.length);
        const sha = values.get(`review:changed-advance:${id}`);
        if (!sha || values.get(`review:changed:${id}:${historyTicket}`) !== sha) continue;
        try {
          const verdict = JSON.parse(value) as { gameId?: unknown; ticket?: unknown; at?: unknown };
          if (verdict.gameId === game.id && verdict.ticket === historyTicket && typeof verdict.at === 'string')
            previewChanges.push({ id, postedAt: verdict.at, sha });
        } catch {
          // Ignore malformed historical records.
        }
      }
    }
    return c.json({ rounds: result, ...(historyTicket ? { previewChanges } : {}) });
  })
  .get('/games/:gameId/review-rounds/:id/status', async (c) => {
    const game = authorizedCreatorReviewGame(c);
    const deps = c.get('deps');
    const round = getRound(deps.db, game.id, c.req.param('id'));
    if (!round) throw new HttpError(404, 'review_round_not_found');
    const intent = deps.db
      .select()
      .from(schema.reviewDispatchIntents)
      .where(eq(schema.reviewDispatchIntents.roundId, round.id))
      .get();
    const dismissal = deps.db
      .select()
      .from(schema.reviewDismissals)
      .where(eq(schema.reviewDismissals.roundId, round.id))
      .get();
    const feedback = deps.db
      .select()
      .from(schema.olderReviewFeedback)
      .where(eq(schema.olderReviewFeedback.roundId, round.id))
      .get();
    const nextPhase = deps.db
      .select()
      .from(schema.reviewPhaseOwners)
      .where(and(eq(schema.reviewPhaseOwners.gameId, game.id), eq(schema.reviewPhaseOwners.sourceRoundId, round.id)))
      .get();
    const latest =
      round.track === 'prototype-publish'
        ? latestPublishedPrototypeRound(deps.db, game.id)
        : latestRoundForTicket(deps.db, game.id, round.ticket);
    return c.json({
      status: dismissal
        ? dismissal.deliveredAt
          ? 'sent'
          : 'pending'
        : feedback
          ? feedback.deliveredAt
            ? 'sent'
            : 'pending'
          : !round.verdict
            ? 'open'
            : intent?.state === 'delivered' || intent?.state === 'consumed'
              ? 'sent'
              : 'pending',
      ...(nextPhase ? { nextPhase: { phase: nextPhase.phase, ticket: nextPhase.ticket } } : {}),
      ...(latest && latest.id !== round.id && latest.verdict === null ? { newRound: true } : {}),
    });
  })
  .post('/games/:gameId/review-rounds/:id/missing-media', async (c) => {
    requireCommandOwner(c);
    const game = authorizedCreatorReviewGame(c);
    const deps = c.get('deps');
    const round = getRound(deps.db, game.id, c.req.param('id'));
    if (
      !round ||
      round.verdict !== null ||
      deps.db.select().from(schema.reviewDismissals).where(eq(schema.reviewDismissals.roundId, round.id)).get()
    )
      throw new HttpError(404, 'review_round_not_found');
    if (
      (round.track === 'prototype-publish'
        ? latestPublishedPrototypeRound(deps.db, game.id)
        : latestRoundForTicket(deps.db, game.id, round.ticket)
      )?.id !== round.id
    )
      throw new HttpError(409, 'review_round_superseded');
    const media = JSON.parse(round.media) as Media[];
    if (c.req.query('kind') === 'build' && round.track !== 'prototype-publish') {
      const build = media.find((item) => item.kind === 'build' && item.ref !== '');
      if (!build) throw new HttpError(409, 'review_changed');
      if (build.ref === `live-${round.id}`) throw new HttpError(409, 'media_present');
      const previews = await listPreviews(deps, game.id);
      if (
        previews.some(
          (preview) =>
            preview.ticket === round.ticket && preview.buildId === build.ref && currentPreview(deps, preview),
        )
      )
        throw new HttpError(409, 'media_present');
    } else if (
      media.some(
        (item) =>
          (((['still', 'clip'].includes(item.kind) && item.role !== 'target') ||
            (item.kind === 'audio' && round.audioVerified)) &&
            /^sha256:[0-9a-f]{64}$/u.test(item.ref)) ||
          (item.kind === 'build' && item.ref !== ''),
      )
    )
      throw new HttpError(409, 'media_present');
    const client = await deps.aiurClientForGame(game.id);
    const currentRound = getRound(deps.db, game.id, round.id);
    if (!currentRound || currentRound.verdict !== null) throw new HttpError(404, 'review_round_not_found');
    if (
      (round.track === 'prototype-publish'
        ? latestPublishedPrototypeRound(deps.db, game.id)
        : latestRoundForTicket(deps.db, game.id, round.ticket)
      )?.id !== round.id
    )
      throw new HttpError(409, 'review_round_superseded');
    const receipt = await client.message(
      round.ticket,
      'This creator review is missing media. Please add the media and resend it.',
      `review-media:${round.id}`,
      AbortSignal.timeout(15000),
    );
    if (receipt.warning) throw new HttpError(502, 'message_unconfirmed');
    return c.json({ status: 'asked' });
  })
  .post('/games/:gameId/review-rounds/:id/answer', async (c) => {
    requireCommandOwner(c);
    const game = authorizedCreatorReviewGame(c);
    const answer = await parseBody(c, Answer);
    const deps = c.get('deps');
    const round = getRound(deps.db, game.id, c.req.param('id'));
    const initiallyLatest =
      round &&
      (round.track === 'prototype-publish'
        ? latestPublishedPrototypeRound(deps.db, game.id)
        : latestRoundForTicket(deps.db, game.id, round.ticket)
      )?.id === round.id;
    if (
      !round ||
      (initiallyLatest &&
        round.track !== 'prototype-publish' &&
        round.category === 'gameplay' &&
        (JSON.parse(round.media) as Media[]).some((item) => item.kind === 'build' && item.ref !== `live-${round.id}`))
    )
      throw new HttpError(404, 'review_round_not_found');
    if (initiallyLatest && (answer.verdict === 'needs_work' || answer.note?.trim()) && answer.reReview === false)
      await captureRoundTrack(deps, round);
    let guard: string | undefined;
    const ok = deps.db.transaction((tx) => {
      if (tx.select().from(schema.reviewDismissals).where(eq(schema.reviewDismissals.roundId, round.id)).get())
        throw new HttpError(409, 'review_round_answered');
      const latest =
        (round.track === 'prototype-publish'
          ? latestPublishedPrototypeRound(tx, game.id)
          : latestRoundForTicket(tx, game.id, round.ticket)
        )?.id === round.id;
      if (!latest) {
        return recordOlderFeedback(tx, game.id, round.id, answer);
      }
      const answered = answerRound(tx, game.id, round.id, {
        verdict: answer.verdict,
        notes: answer.note ?? null,
        reReview: answer.reReview,
        source: 'command',
        at: new Date().toISOString(),
      });
      if (answered) guard = markReviewAnswered(tx, game.id, round.ticket);
      return answered;
    });
    if (!ok) throw new HttpError(409, 'review_round_answered');
    const episode = !guard
      ? undefined
      : round.track === 'prototype-publish'
        ? null
        : await readReviewEpisode(
            deps.registry.reviewEpisode,
            game.githubOwner && game.githubRepo ? { owner: game.githubOwner, name: game.githubRepo } : undefined,
            round.ticket,
            ['agent:human-review', ...(game.slug ? [`${game.slug}:human-review`] : [])],
          );
    if (guard) bindReviewEpisode(deps.db, game.id, round.ticket, guard, episode);
    return c.json({ status: 'answered' });
  })
  .post('/games/:gameId/review-rounds/:id/dismiss', async (c) => {
    requireCommandOwner(c);
    const game = authorizedCreatorReviewGame(c);
    const deps = c.get('deps');
    const dismissedAt = deps.db.transaction((tx) => {
      const round = getRound(tx, game.id, c.req.param('id'));
      if (!round) throw new HttpError(404, 'review_round_not_found');
      if (round.verdict) throw new HttpError(409, 'review_round_answered');
      if (tx.select().from(schema.olderReviewFeedback).where(eq(schema.olderReviewFeedback.roundId, round.id)).get())
        throw new HttpError(409, 'review_round_answered');
      tx.insert(schema.reviewDismissals)
        .values({ roundId: round.id, dismissedAt: new Date().toISOString() })
        .onConflictDoNothing()
        .run();
      return tx.select().from(schema.reviewDismissals).where(eq(schema.reviewDismissals.roundId, round.id)).get()!
        .dismissedAt;
    });
    const remainingMs = Math.max(0, dismissalDeadline(dismissedAt) - Date.now());
    return c.json({ status: 'dismissed', remainingMs });
  })
  .delete('/games/:gameId/review-rounds/:id/dismiss', (c) => {
    requireCommandOwner(c);
    const game = authorizedCreatorReviewGame(c);
    const deps = c.get('deps');
    deps.db.transaction((tx) => {
      const round = getRound(tx, game.id, c.req.param('id'));
      if (!round) throw new HttpError(404, 'review_round_not_found');
      const dismissal = tx
        .select()
        .from(schema.reviewDismissals)
        .where(eq(schema.reviewDismissals.roundId, round.id))
        .get();
      if (!dismissal || dismissal.deliveredAt || Date.now() >= dismissalDeadline(dismissal.dismissedAt))
        throw new HttpError(409, 'review_dismissal_expired');
      tx.delete(schema.reviewDismissals).where(eq(schema.reviewDismissals.roundId, round.id)).run();
    });
    return c.json({ status: 'restored' });
  });
