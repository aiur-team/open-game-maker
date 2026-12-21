import { execFileSync } from 'node:child_process';
import { releasedPlayLink } from './published-play-link.ts';

export type PlayGateConfig = { command: string; origins: string[]; storageState?: string; liveStorageState?: string };

/** Refuse unconfigured origins before opening a URL from ticket text in a signed-in browser. */
export function playCheckArgs(
  url: string,
  config?: PlayGateConfig,
  record?: (report: unknown) => void,
): string[] | undefined {
  if (!config || !URL.canParse(url) || !config.origins.includes(new URL(url).origin)) return undefined;
  const target = new URL(url);
  const release = releasedPlayLink(url);
  if (/^\/(?:g|play)\//u.test(target.pathname) && !target.searchParams.get('build') && !release) return undefined;
  const live = target.pathname.startsWith('/live/');
  const storageState = live ? (config.liveStorageState ?? config.storageState) : config.storageState;
  if (!storageState) {
    record?.({
      url,
      verdict: 'fail',
      failure: 'session_missing',
      reason: live ? 'live review session is missing' : 'review QA session is missing',
    });
    return undefined;
  }
  const role = live ? '--require-session' : '--require-qa';
  return ['qa', 'review-play', url, '--json', role, '--storage-state', storageState];
}

type PlayResult = {
  url?: unknown;
  browser?: unknown;
  verdict?: unknown;
  sessionVerified?: unknown;
  sessionRole?: unknown;
  durationMs?: unknown;
  generation?: unknown;
  scenarioUnchecked?: unknown;
  viewport?: { width?: unknown; height?: unknown; deviceScaleFactor?: unknown; hasTouch?: unknown };
};

export function passingPlayResult(url: string, result: PlayResult): boolean {
  const release = releasedPlayLink(url);
  const live = new URL(url).pathname.startsWith('/live/');
  return (
    result.url === url &&
    result.browser === 'webkit' &&
    result.verdict === 'pass' &&
    result.sessionVerified === true &&
    (live || result.sessionRole === 'qa') &&
    (!release || result.scenarioUnchecked === undefined) &&
    typeof result.durationMs === 'number' &&
    result.durationMs >= 60_000 &&
    result.viewport?.width === 390 &&
    result.viewport.height === 844 &&
    result.viewport.deviceScaleFactor === 3 &&
    result.viewport.hasTouch === true &&
    (!live ||
      (typeof result.generation === 'string' &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u.test(result.generation)))
  );
}

export function checkedPlay(url: string, config?: PlayGateConfig, record?: (report: unknown) => void): boolean {
  const args = playCheckArgs(url, config, record);
  if (!args || !config) return false;
  try {
    const result = JSON.parse(
      execFileSync(config.command, args, { encoding: 'utf8', timeout: 12 * 60_000 }),
    ) as PlayResult;
    record?.(result);
    return passingPlayResult(url, result);
  } catch (error) {
    // A failed checker exits nonzero; preserve its JSON report for operator diagnostics.
    const stdout = (error as { stdout?: unknown }).stdout;
    if (typeof stdout === 'string') {
      try {
        record?.(JSON.parse(stdout));
      } catch {
        /* An invalid or absent report is unchecked. */
      }
    }
    return false;
  }
}
