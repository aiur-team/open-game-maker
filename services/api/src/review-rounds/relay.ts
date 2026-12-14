import { Hono } from 'hono';
import type { ApiBindings, AppDeps } from '../app/types.js';
import type { ReviewSubmission, ReviewTrack } from '@ogm/contracts';
import { buildRoutes } from '../builds/routes.js';
import { withArtifactMutation } from '../builds/artifact-lock.js';
import { submitRound } from './store.js';
import { assertReviewMayPost } from '../previews/store.js';

// The preview relay has already checked the ticket-scoped grant and game/repository binding.
// Reuse the normal submission route so both transports enforce identical track and media rules.
export async function submitRelayedReview(
  deps: AppDeps,
  slug: string,
  repo: string,
  submission: unknown,
  authorizedAudio?: ReadonlySet<string>,
  submitReview?: (
    deps: AppDeps,
    gameId: string,
    submission: ReviewSubmission,
    effort: NonNullable<import('./store.js').NewReviewRound['effort']>,
    audioVerified: boolean,
  ) => Promise<{ id: string; round: number }>,
  authorizedLive = false,
  liveTrack?: ReviewTrack,
): Promise<{ id: string; round: number }> {
  const app = new Hono<ApiBindings>();
  app.use(async (c, next) => {
    c.set('deps', deps);
    await next();
  });
  app.route(
    '/internal',
    buildRoutes({
      daemonForSecret: async () => null,
      gameForSecret: async () => ({ slug, repo }),
      authorizedAudio,
      authorizedLive,
      ...(authorizedLive && liveTrack ? { trackFor: async () => liveTrack } : {}),
      submitReview:
        submitReview ??
        (authorizedLive
          ? async (ctx, gameId, value, effort, audioVerified) =>
              withArtifactMutation(async () => {
                await assertReviewMayPost(ctx, gameId, value);
                return submitRound(ctx.db, gameId, value, effort, audioVerified);
              })
          : undefined),
    }),
  );
  const response = await app.request(`/internal/games/${encodeURIComponent(slug)}/review-rounds`, {
    method: 'POST',
    headers: { authorization: 'Bearer verified-relay', 'content-type': 'application/json' },
    body: JSON.stringify(submission),
  });
  if (!response.ok) {
    const body: unknown = await response.json().catch(() => null);
    const code =
      body &&
      typeof body === 'object' &&
      'error' in body &&
      body.error &&
      typeof body.error === 'object' &&
      'code' in body.error
        ? body.error.code
        : null;
    throw new Error(
      typeof code === 'string' && /^[a-z][a-z0-9_]{0,79}$/u.test(code) ? code : 'review_submission_refused',
    );
  }
  const data: unknown = await response.json();
  if (
    !data ||
    typeof data !== 'object' ||
    !('id' in data) ||
    typeof data.id !== 'string' ||
    !('round' in data) ||
    typeof data.round !== 'number'
  )
    throw new Error('review_submission_invalid');
  return { id: data.id, round: data.round };
}
