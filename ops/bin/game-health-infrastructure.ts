export function frameStarved(failures: unknown[]): boolean {
  return (
    failures.some((failure) => /^inconclusive: host (?:frame|capture) /u.test(String(failure))) &&
    failures.every((failure) =>
      /^(?:inconclusive: host frame control failed or fell below 20 fps|inconclusive: host frame starvation \(game \d+ frames in 3 s\)|inconclusive: host capture starvation \(\d+ canvas captures timed out\)|(?:the link to the )?game did not reach a ready first frame|locator\.tap: Timeout \d+ms exceeded\.?|browser (?:context )?did not close)$/u.test(
        String(failure),
      ),
    )
  );
}

export function verifiedGameFault(
  report: {
    gameId?: unknown;
    buildId?: unknown;
    role?: unknown;
    actualRole?: unknown;
    observedReleaseIds?: unknown;
    observedBuild?: unknown;
    observedBuildMatches?: unknown;
    buildDocumentLoaded?: unknown;
    gameFrameFaults?: unknown;
    missingBuildFiles?: unknown;
    failures?: unknown;
  },
  key: { game: string; build: string; release: string; role: string },
): boolean {
  if (
    report.gameId !== key.game ||
    report.buildId !== key.build ||
    report.role !== key.role ||
    report.actualRole !== key.role
  )
    return false;
  if (
    key.role === 'player' &&
    key.release &&
    (!Array.isArray(report.observedReleaseIds) ||
      report.observedReleaseIds.length !== 1 ||
      report.observedReleaseIds[0] !== key.release)
  )
    return false;
  if (
    Array.isArray(report.missingBuildFiles) &&
    report.missingBuildFiles.some((file) => typeof file === 'string' && !!file)
  )
    return true;
  if (report.observedBuild !== key.build || report.observedBuildMatches !== true || report.buildDocumentLoaded !== true)
    return false;
  return (
    (Array.isArray(report.gameFrameFaults) &&
      report.gameFrameFaults.some((fault) => typeof fault === 'string' && /^[0-9a-f]{64}$/u.test(fault))) ||
    (Array.isArray(report.failures) &&
      report.failures.some((failure) =>
        /^(?:manifest names no play tap path|game exposes an invalid input response|game did not acknowledge an input-driven state change)$/u.test(
          String(failure),
        ),
      ))
  );
}

export function healthInfrastructure(
  failures: unknown[],
  missingQaInvite: boolean,
  deniedGameResponse: (item: unknown) => boolean,
): boolean {
  const browserDeadline = failures.includes('health check exceeded its browser deadline');
  // The same session had just opened the game from the list, so a refusal of its link is the game's fault.
  const deadLink = failures.includes('the link to the game shows Try again');
  const unavailable =
    /^(?:health check exceeded its browser deadline|HTTP (?:429|5\d\d) |game asset HTTP (?:429|5\d\d):)/u;
  return (
    failures.some(
      (item) => unavailable.test(String(item)) || (!deadLink && /^HTTP (?:401|403) /u.test(String(item))),
    ) ||
    (failures.length > 0 &&
      failures.every(
        (item) =>
          (missingQaInvite && deniedGameResponse(item)) ||
          (browserDeadline &&
            /^(?:(?:page|locator|frame)\.[\w]+: )?(?:Target page, context or browser has been closed|Timeout \d+ms exceeded\.?)/u.test(
              String(item),
            )) ||
          /^(?:no free capture slot after \d+ ms|health check exceeded its browser deadline|public games host DNS unavailable|(?:page\.evaluate: )?TimeoutError.*|browser (?:launch|context|page) timed out|browser (?:context )?did not close|(?:(?:page|locator|frame)\.[\w]+: )?Target page, context or browser has been closed|check did not produce a valid report|app or games origin is missing|missing (?:or expired )?(?:owner|player|maker|admin) session|(?:owner|player|maker|admin) session file must have mode 0600|session is not the requested (?:owner|player|maker|admin) for this game|session identity was not recorded|role uses different accounts across devices|two role legs use the same account)$/u.test(
            String(item),
          ),
      ))
  );
}
