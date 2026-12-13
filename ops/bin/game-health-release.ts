import { readFileSync } from 'node:fs';

/** Undefined means the check could not verify this release. An empty array carries no confirmed game failures. */
export function playerReleaseFailures(
  reportPath: string,
  gameId: string,
  buildId: string,
  device: string,
  releaseId: string,
): string[] | undefined {
  let report: {
    gameId?: string;
    buildId?: string;
    role?: string;
    actualRole?: string;
    sessionUserHash?: string;
    device?: string;
    observedBuild?: string;
    observedReleaseIds?: unknown;
    missingBuildFiles?: unknown[];
    gameFrameFaults?: unknown[];
    observedBuildMatches?: boolean;
    buildDocumentLoaded?: boolean;
    releaseTransportFailed?: boolean;
    failures?: unknown[];
    trace?: { dir?: string; t?: string }[];
  };
  try {
    report = JSON.parse(readFileSync(reportPath, 'utf8'));
  } catch {
    return undefined;
  }
  if (
    !Array.isArray(report?.failures) ||
    report.gameId !== gameId ||
    report.buildId !== buildId ||
    report.device !== device ||
    report.role !== 'player'
  )
    return undefined;
  if (
    report.actualRole !== 'player' ||
    !/^[0-9a-f]{64}$/u.test(report.sessionUserHash ?? '') ||
    !Array.isArray(report.observedReleaseIds) ||
    report.observedReleaseIds.length !== 1 ||
    report.observedReleaseIds[0] !== releaseId ||
    report.releaseTransportFailed !== false ||
    report.failures.some((failure) =>
      /^(?:HTTP |game asset HTTP (?!404:)|health check exceeded)/u.test(String(failure)),
    )
  )
    return undefined;
  const confirmed = new Set<string>();
  if (Array.isArray(report.missingBuildFiles)) {
    for (const file of report.missingBuildFiles) {
      if (typeof file === 'string' && file) confirmed.add(`missing asset ${file}`);
    }
  }
  const exactFrame =
    report.buildDocumentLoaded === true && report.observedBuildMatches === true && report.observedBuild === buildId;
  if (exactFrame && Array.isArray(report.gameFrameFaults)) {
    for (const fault of report.gameFrameFaults) {
      if (typeof fault === 'string' && /^[0-9a-f]{64}$/u.test(fault)) confirmed.add(`uncaught game error ${fault}`);
    }
  }
  // The shell also shows these errors when a healthy game runs slowly. Require an error from the game bridge.
  const gameError =
    Array.isArray(report.trace) && report.trace.some((entry) => entry?.dir === 'in' && entry.t === 'error');
  for (const failure of report.failures) {
    if (typeof failure !== 'string') continue;
    if (
      exactFrame &&
      ((gameError && /^(?:bridge error|the shell shows Try again)$/u.test(failure)) ||
        /^(?:manifest names no play tap path|game exposes an invalid input response|game did not acknowledge an input-driven state change)$/u.test(
          failure,
        ))
    )
      confirmed.add(failure);
  }
  return [...confirmed];
}
