import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { and, eq, sql } from 'drizzle-orm';
import type { ReviewSubmission } from '@ogm/contracts';
import { schema, type Db } from '@ogm/db';

import type { AppDeps } from '../app/types.js';
import type { GameRow } from '../games/games.js';
import { editorBuildUrl, previewPlayUrl, sliceUrl } from '../games/editor-url.js';
import { checkedLinks } from './checked-links.js';
import type { ReviewRound } from './store.js';

/*
 * A live round shows the worker's own folder, which goes away with the worker. So the round also names the preview
 * build of its exact commit (`gm preview`), and its card plays that one (#5213).
 */
const PREFIX = 'review:round-build:';

/** Refuses a live round whose commit has no preview build; otherwise remembers that build for the round. */
export async function bindRoundBuild(deps: AppDeps, gameId: string, submission: ReviewSubmission): Promise<void> {
  if (!submission.media.some((item) => item.kind === 'build' && item.ref === `live-${submission.id}`)) return;
  const file = join(deps.config.gamesRoot, '.previews', gameId, `${submission.ticket}.json`);
  const preview = await readFile(file, 'utf8')
    .then((text) => JSON.parse(text) as { buildId: string; sha: string; answered: boolean })
    .catch(() => null);
  if (!preview || preview.answered || preview.sha !== submission.sha) throw new Error('preview_not_found');
  deps.db
    .insert(schema.appMeta)
    .values({ key: `${PREFIX}${submission.id}`, value: preview.buildId })
    .onConflictDoUpdate({ target: schema.appMeta.key, set: { value: preview.buildId } })
    .run();
}

/** The live round that plays this preview build. */
export function liveRoundOfBuild(db: Db, gameId: string, ticket: string, buildId: string): ReviewRound | undefined {
  return db
    .select()
    .from(schema.reviewRounds)
    .where(
      and(
        eq(schema.reviewRounds.gameId, gameId),
        eq(schema.reviewRounds.ticket, ticket),
        sql`EXISTS (SELECT 1 FROM app_meta WHERE key = ${PREFIX} || ${schema.reviewRounds.id} AND value = ${buildId})`,
      ),
    )
    .get();
}

/** What a round's card may open: a published build, the commit's preview build, or for an older round the live folder. */
export async function roundPlayLinks(
  deps: AppDeps,
  game: GameRow,
  round: ReviewRound,
  build: { ref: string; scenario?: string } | undefined,
  userId: string,
) {
  const origin = deps.config.appOrigin;
  const check = (url: string | null) => (url ? deps.reviewPlayGate?.(url, userId) : undefined);
  const scenario = build?.scenario;
  if (build && round.track === 'prototype-publish') {
    const candidatePlay = editorBuildUrl(origin, game.id, build.ref, scenario);
    const candidateSlice = scenario ? sliceUrl(origin, game.id, build.ref, scenario) : null;
    const checkPlay = check(candidatePlay);
    const checkedPlay = checkPlay?.state === 'pass' ? candidatePlay : null;
    return checkedLinks({ candidatePlay, checkedPlay, checkPlay, candidateSlice, checkSlice: check(candidateSlice) });
  }
  const none = { candidatePlay: null, checkedPlay: null, checkPlay: undefined };
  const live = build?.ref === `live-${round.id}` && game.slug && /^[1-9]\d{0,15}$/u.test(round.ticket);
  if (!live) return checkedLinks({ ...none, candidateSlice: null, checkSlice: undefined });
  const kept = deps.db
    .select()
    .from(schema.appMeta)
    .where(eq(schema.appMeta.key, `${PREFIX}${round.id}`))
    .get();
  if (kept) {
    const candidateSlice = previewPlayUrl(origin, game.id, round.ticket, kept.value, scenario);
    return checkedLinks({ ...none, candidateSlice, checkSlice: check(candidateSlice) });
  }
  const version = await deps.reviewLiveVersion?.(game, round.ticket).catch(() => undefined);
  /* The worker's folder is gone, so there is nothing to open and no check to speak of. */
  if (!version) return checkedLinks({ ...none, candidateSlice: null, checkSlice: undefined });
  const url = new URL(`/live/${encodeURIComponent(game.slug!)}/${encodeURIComponent(round.ticket)}`, origin);
  if (scenario) url.searchParams.set('scenario', scenario);
  url.searchParams.set('generation', version);
  const checkPlay = check(url.href);
  const checkedPlay = checkPlay?.state === 'pass' && checkPlay.generation === version ? url.href : null;
  return checkedLinks({
    ...{ candidatePlay: url.href, checkedPlay, checkPlay },
    ...{ candidateSlice: null, checkSlice: undefined },
  });
}
