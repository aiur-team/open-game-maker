import type { BrowserContext, Page, Response } from 'playwright';

export type ReviewPlayFailure =
  | 'session_missing'
  | 'session_expired'
  | 'session_unavailable'
  | 'qa_role_required'
  | 'coming_soon'
  | 'access_denied'
  | 'game_unavailable'
  | 'generation_changed'
  | 'play_missing'
  | 'play_unavailable'
  | 'frame_missing'
  | 'first_frame_missing';

const messages: Record<ReviewPlayFailure, string> = {
  session_missing: 'review session is missing',
  session_expired: 'review session is missing or expired',
  session_unavailable: 'could not verify the review session',
  qa_role_required: 'review session does not have the QA platform role',
  coming_soon: 'game access denied: coming_soon',
  access_denied: 'game access denied',
  game_unavailable: 'game or review access is unavailable (HTTP 404)',
  generation_changed: 'live generation changed during the check',
  play_missing: 'Play button was not found',
  play_unavailable: 'Play button was not usable',
  frame_missing: 'game frame was not found',
  first_frame_missing: 'game did not report its first frame',
};

export class ReviewPlayError extends Error {
  constructor(readonly failure: ReviewPlayFailure) {
    super(messages[failure]);
  }
}

/** Verify the account without persisting or reporting its identity or session. */
export async function requireReviewSession(context: BrowserContext, url: string, requireQa: boolean): Promise<string> {
  let response;
  try {
    response = await context.request.get(new URL('/api/v1/me', url).href, { timeout: 10_000, maxRedirects: 0 });
  } catch {
    throw new ReviewPlayError('session_unavailable');
  }
  if (response.status() === 401 || response.status() === 403) throw new ReviewPlayError('session_expired');
  if (!response.ok()) throw new ReviewPlayError('session_unavailable');
  const body: unknown = await response.json().catch(() => null);
  if (!body || typeof body !== 'object' || !('user' in body) || !body.user || typeof body.user !== 'object')
    throw new ReviewPlayError('session_unavailable');
  if (!('id' in body.user) || typeof body.user.id !== 'string' || !body.user.id)
    throw new ReviewPlayError('session_unavailable');
  if (requireQa && (!('platformRole' in body) || body.platformRole !== 'qa'))
    throw new ReviewPlayError('qa_role_required');
  return body.user.id;
}

/** Observe the selected game's reads and frame authorization. */
export function watchReviewAccess(page: Page, url: string, hasSession: boolean) {
  const target = new URL(url);
  const parts = target.pathname.split('/').filter(Boolean);
  const first = ['play', 'build'].includes(parts[1] ?? '') ? parts[0] : undefined;
  const ref = ['g', 'play', 'live'].includes(parts[0] ?? '') ? parts[1] : first;
  const pending: Promise<void>[] = [];
  const refs = new Set(ref ? [ref] : []);
  const failures: { ref: string; failure: ReviewPlayFailure }[] = [];
  const onResponse = (response: Response) => {
    const request = new URL(response.url());
    if (request.origin !== target.origin || !ref) return;
    const source = response.request();
    const path = request.pathname.split('/').filter(Boolean);
    const post = source.method() === 'POST';
    const binding = post && request.pathname === '/api/v1/artifacts/frame-bindings';
    const access = post && request.pathname === '/api/v1/artifacts/access';
    let artifactRef: string | undefined;
    if (binding || access) {
      try {
        const body: unknown = source.postDataJSON();
        if (!body || typeof body !== 'object' || Array.isArray(body)) return;
        const { game, build, kind, ticket, gameId, buildId } = body as Record<string, unknown>;
        const live = parts[0] === 'live';
        if (live ? !binding || kind !== 'live' || ticket !== parts[2] : binding && kind !== 'build') return;
        const gameRef = binding ? game : gameId;
        const buildRef = binding ? build : buildId;
        const expected = target.searchParams.get(live ? 'generation' : 'build')?.trim();
        if (typeof gameRef !== 'string' || typeof buildRef !== 'string' || (expected && buildRef !== expected)) return;
        artifactRef = encodeURIComponent(gameRef);
      } catch {
        return;
      }
    } else if (source.method() !== 'GET' || path[0] !== 'api' || path[1] !== 'v1' || path[2] !== 'games') return;
    const asked = path.slice(3).join('/');
    const resolve =
      [`resolve/${ref}`, `resolve/${ref}/builds/${parts[2]}`].includes(asked) ||
      (parts[0] === 'live' && asked === `live-resolve/${ref}/${parts[2]}`);
    const game =
      !!path[3] &&
      (path.length === 4 ||
        (path[4] === 'live' && (parts[0] !== 'live' || path[5] === parts[2])) ||
        ['published', 'builds', 'previews', 'branches'].includes(path[4] ?? ''));
    if (resolve && response.status() === 200) {
      pending.push(
        response
          .json()
          .then((body: { game?: { id?: unknown }; gameId?: unknown }) => {
            for (const id of [body.game?.id, body.gameId]) if (typeof id === 'string') refs.add(encodeURIComponent(id));
          })
          .catch(() => {}),
      );
    }
    if (!resolve && !game && !artifactRef) return;
    const failureRef = artifactRef ?? (resolve ? ref : path[3]!);
    // The app probes this optional endpoint and deliberately continues when a legacy build has none.
    if (response.status() === 404 && !resolve && path.length === 5 && path[4] === 'published') return;
    if (response.status() === 404) {
      failures.push({ ref: failureRef, failure: 'game_unavailable' });
      return;
    }
    if (response.status() === 409 && parts[0] === 'live' && path[4] === 'live' && path[5] === parts[2]) {
      failures.push({ ref: failureRef, failure: 'generation_changed' });
      return;
    }
    if (response.status() !== 401 && response.status() !== 403) return;
    pending.push(
      (async () => {
        if (response.status() === 401) {
          failures.push({ ref: failureRef, failure: hasSession ? 'session_expired' : 'session_missing' });
          return;
        }
        const body: unknown = await response.json().catch(() => null);
        failures.push({
          ref: failureRef,
          failure:
            body && typeof body === 'object' && 'error' in body && body.error === 'coming_soon'
              ? 'coming_soon'
              : 'access_denied',
        });
      })(),
    );
  };
  page.on('response', onResponse);
  return {
    async failure(): Promise<ReviewPlayError | undefined> {
      await Promise.all(pending);
      const failure = (
        [
          'coming_soon',
          'session_expired',
          'session_missing',
          'access_denied',
          'generation_changed',
          'game_unavailable',
        ] as const
      ).find((item) => failures.some((entry) => refs.has(entry.ref) && entry.failure === item));
      return failure ? new ReviewPlayError(failure) : undefined;
    },
    dispose() {
      page.off('response', onResponse);
    },
  };
}
