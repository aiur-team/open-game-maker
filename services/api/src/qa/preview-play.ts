import { HttpError } from '../app/errors.js';
import type { AppDeps } from '../app/types.js';
import { checkPreviewPlay } from '../review-rounds/play-session.js';

type PinnedPreviewPlayResult = {
  verdict: 'pass' | 'fail';
  durationMs: number;
  failure?: string;
  scenarioUnchecked?: true;
};

function pinnedPreviewTarget(url: string, preview: string, appOrigin: string): URL {
  if (!URL.canParse(url)) throw new HttpError(400, 'invalid_preview_play_url');
  const target = new URL(url);
  const tickets = target.searchParams.getAll('preview');
  const builds = target.searchParams.getAll('build');
  if (
    (target.origin !== new URL(preview).origin && target.origin !== new URL(appOrigin).origin) ||
    target.username ||
    target.password ||
    target.hash ||
    !/^\/g\/[A-Za-z0-9_-]{1,128}\/review-play-test$/u.test(target.pathname) ||
    tickets.length !== 1 ||
    !/^[1-9]\d{0,15}$/u.test(tickets[0]!) ||
    builds.length !== 1 ||
    !/^preview-[0-9a-f-]{36}$/u.test(builds[0]!) ||
    target.searchParams.has('branch') ||
    target.searchParams.has('rev')
  )
    throw new HttpError(400, 'invalid_preview_play_url');
  return target;
}

export async function runPinnedPreviewPlay(
  deps: AppDeps,
  url: string,
  signal: AbortSignal,
): Promise<PinnedPreviewPlayResult> {
  const preview = deps.config.previewOrigins?.[0];
  if (!preview) throw new HttpError(503, 'preview_origin_unavailable');
  const target = pinnedPreviewTarget(url, preview, deps.config.appOrigin);
  const result = await checkPreviewPlay(deps, preview, target.href, { waitMs: 15_000, signal }).catch(() => {
    throw new HttpError(503, 'preview_play_unavailable');
  });
  return {
    verdict: result.verdict,
    durationMs: result.durationMs,
    ...(result.failure ? { failure: result.failure } : {}),
    ...(result.scenarioUnchecked ? { scenarioUnchecked: true } : {}),
  };
}
