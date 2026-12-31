/** A health check uses a separate, explicitly provisioned session for each role: the QA owner and one account of
 * each type (Kevin 2026-12-09: player, maker, admin). */
export const HEALTH_ROLES = ['owner', 'player', 'maker', 'admin'] as const;
export const HEALTH_DEVICES = ['iphone', 'android'] as const;

/** Exercise the host's pointer-based joystick; this is synthetic, not a physical touch. */
export async function dragHealthStick(
  stick: {
    dispatchEvent(
      type: string,
      event: { pointerId: number; pointerType: string; clientX: number; clientY: number },
    ): Promise<void>;
  },
  box: { x: number; y: number; width: number; height: number },
  wait: (ms: number) => Promise<void>,
): Promise<void> {
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  const event = { pointerId: 1, pointerType: 'touch', clientX: x, clientY: y };
  await stick.dispatchEvent('pointerdown', event);
  try {
    for (let step = 1; step <= 5; step++) {
      await stick.dispatchEvent('pointermove', { ...event, clientX: x + step * 10 });
      await wait(16);
    }
    await wait(400);
  } finally {
    await stick.dispatchEvent('pointerup', { ...event, clientX: x + 50 });
  }
}

/** Compare the frame with the supplied build without reporting an untrusted URL segment. */
export function healthFrameBuildMatches(
  raw: string,
  gamesOrigin: string,
  gameId: string,
  buildId: string,
): boolean | undefined {
  try {
    const url = new URL(raw);
    const parts = url.pathname.split('/');
    if (parts[1] === 'frame-bootstrap') {
      if (
        url.origin !== new URL(gamesOrigin).origin ||
        parts.length !== 5 ||
        parts[2] !== gameId ||
        parts[4] !== 'index.html' ||
        !parts[3]
      )
        return undefined;
      return parts[3] === buildId;
    }
    if (url.origin !== new URL(gamesOrigin).origin || !['d', 'g'].includes(parts[1] ?? '') || parts[2] !== gameId)
      return undefined;
    if (!parts[3] || parts[4] === undefined || (parts[1] === 'd' && (!parts[4] || parts[5] === undefined)))
      return undefined;
    return parts[3] === buildId;
  } catch {
    return undefined;
  }
}

export type CaptureInterval = { startedAtMs: number; endedAtMs: number; error: 'timeout' | 'other' | null };

/** Include body reads queued while earlier reads are still settling. */
export async function drainHealthResponseReadings(readings: Promise<void>[], maxMs = 5_000): Promise<boolean> {
  let consumed = 0;
  const deadline = Date.now() + maxMs;
  while (consumed < readings.length) {
    if (Date.now() >= deadline) return false;
    const pending = readings.slice(consumed);
    consumed += pending.length;
    await Promise.all(pending);
  }
  return true;
}

/** Preserve the early probe window and the most recent capture attempts. */
export function recordCaptureInterval(intervals: CaptureInterval[], interval: CaptureInterval): void {
  intervals.push(interval);
  if (intervals.length > 4096) intervals.splice(2048, 1);
}

/** A first-frame failure where no canvas capture finished: there is no picture to call the game blank. */
export function capturesStarved(failures: readonly string[], intervals: readonly CaptureInterval[]): boolean {
  return (
    failures.includes('game did not reach a ready first frame') &&
    intervals.length > 0 &&
    intervals.every((interval) => interval.error === 'timeout')
  );
}

/** Retain a bounded failure category without recording Playwright error text or URLs. */
export async function healthCaptureFrame(
  screenshot: () => Promise<Buffer>,
): Promise<{ image?: Buffer; error: 'timeout' | 'other' | null }> {
  try {
    return { image: await screenshot(), error: null };
  } catch (error) {
    return { error: error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'other' };
  }
}

/** Preserve infrastructure errors so the health runner can classify them as incomplete. */
export function healthMenuError(error: unknown, browserDeadline: boolean): unknown {
  if (browserDeadline || !(error instanceof Error) || error.name !== 'TimeoutError') return error;
  return new Error('the host menu button is covered or not actionable');
}

export function healthFrameReady(
  trace: readonly { dir: string; t: string }[],
  spread: number,
  minimumSpread: number,
  loadingVisible: boolean,
): boolean {
  return (
    Number.isFinite(spread) &&
    spread >= minimumSpread &&
    !loadingVisible &&
    trace.some((entry) => entry.dir === 'in' && entry.t === 'ready') &&
    trace.some((entry) => entry.dir === 'in' && (entry.t === 'load.done' || entry.t === 'load.frame'))
  );
}

/** Agent routes a creator's health session, which has no agent proof, reads and is refused fresh_sign_in_required. */
export function healthFreshSignInPath(pathname: string, gameId: string): boolean {
  return (
    [
      '/api/v1/me/core-commands',
      '/api/v1/me/executor/thread',
      '/api/v1/jobs',
      '/api/v1/energy',
      `/api/v1/games/${gameId}/commands`,
    ].includes(pathname) ||
    /* The notification feed polls every visible game's rounds and previews (#3486). */
    /^\/api\/v1\/games\/[^/]+\/(?:review-rounds|previews)$/u.test(pathname)
  );
}

/** Recognize read-only probes that legitimately fail for this session and game. */
export function expectedHealthHttpError(
  role: string,
  method: string,
  raw: string,
  app: string,
  status: number,
  gameId: string,
  releaseGate: boolean,
  actualRole?: string,
  errorCode?: string,
): boolean {
  try {
    const url = new URL(raw);
    return (
      url.origin === new URL(app).origin &&
      ((role !== 'player' &&
        actualRole === role &&
        method === 'GET' &&
        status === 401 &&
        errorCode === 'fresh_sign_in_required' &&
        healthFreshSignInPath(url.pathname, gameId)) ||
        (method === 'POST' &&
          status === 403 &&
          actualRole === 'qa' &&
          url.pathname === `/api/v1/games/${gameId}/play`) ||
        (method === 'GET' &&
          ((status === 403 && ['/api/v1/me/core-commands', '/api/v1/me/executor/thread'].includes(url.pathname)) ||
            (role === 'player' &&
              status === 403 &&
              ['/api/v1/jobs', `/api/v1/games/${gameId}/commands`].includes(url.pathname)) ||
            (status === 404 && !releaseGate && url.pathname === `/api/v1/games/${gameId}/published`))))
    );
  } catch {
    return false;
  }
}

export const USER_AGENTS = {
  iphone:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
  android:
    'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
} as const;

/**
 * Chromium's gl-egl backend falls back to SwiftShader on the host's Intel GPU, where a three.js game such as Goblin
 * Cellar draws about one frame a second and every canvas capture times out. ANGLE on Vulkan reaches the GPU (#3486);
 * without a usable GPU it falls back to SwiftShader as before. Software GL keeps SwiftShader on purpose.
 */
export function healthChromiumArgs(software: boolean, extra: readonly string[] = []): string[] {
  return [
    ...(software ? [] : ['--use-angle=vulkan', '--enable-features=Vulkan']),
    // On this host the games address is a private one, and no person is there to allow the page to ask it.
    '--disable-features=LocalNetworkAccessChecks',
    ...extra,
  ];
}

export function redactHealthText(value: string): string {
  return value.replace(/(\/(?:[dm]\/[^/\s"?]+\/[^/\s"?]+|p\/[^/\s"?]+)\/)[^/\s"?]+/gu, '$1<redacted>');
}

export function healthRoleMatches(
  role: string,
  me: { user?: { id?: string }; capability?: string; platformRole?: string },
  game: { ownerId?: string },
): boolean {
  if (!me.user?.id || !game.ownerId) return false;
  // The owner leg's session is the QA admin's (#2953), unless the account is the game's own owner.
  if (role === 'owner')
    return (
      me.platformRole === 'qa' ||
      me.platformRole === 'admin' ||
      (me.capability === 'creator' && me.user.id === game.ownerId)
    );
  if (me.platformRole === 'qa' || me.user.id === game.ownerId) return false;
  if (role === 'player') return me.capability === 'player' && me.platformRole === 'none';
  if (role === 'maker') return me.capability === 'creator' && me.platformRole === 'none';
  return role === 'admin' && me.platformRole === 'admin';
}

/** A starved host fails in these ways as well, so its frame rate is measured again before they count for the game. */
export function hostCouldCause(failure: string): boolean {
  return /^(?:(?:the link to the )?game did not reach a ready first frame|locator\.tap: Timeout \d+ms exceeded\.?)$/u.test(
    failure,
  );
}

/** A failure that leaves a check on a starved host inconclusive. */
export function hostFailure(failure: string): boolean {
  return (
    hostCouldCause(failure) ||
    /^(?:inconclusive: host frame control failed or fell below 20 fps|inconclusive: host frame starvation \(game \d+ frames in 3 s\)|inconclusive: host capture starvation \(\d+ canvas captures timed out\)|browser (?:context )?did not close)$/u.test(
      failure,
    )
  );
}

/** Paths in diagnostics must not expose scoped artifact grants or query-string credentials. */
export function healthResource(raw: string): string {
  try {
    const url = new URL(raw);
    const path = url.pathname
      .replace(/(\/(?:[dm]\/[^/]+\/[^/]+|p\/[^/]+)\/)[^/]+/gu, '$1<redacted>')
      .replace(/(\/api\/v1\/(?:invites|join)\/)[^/]+/giu, '$1<redacted>');
    return `${url.origin}${path}`;
  } catch {
    return '<invalid URL>';
  }
}

/** A failed request's reason as a fixed category: browser error text can carry hosts or paths, so none is kept. */
export function healthRequestFailure(errorText: string | undefined): string {
  if (errorText && /^net::ERR_[A-Z0-9_]{1,60}$/u.test(errorText)) return errorText;
  if (!errorText) return 'unknown';
  if (/cancel/iu.test(errorText)) return 'cancelled';
  if (/timed? ?out/iu.test(errorText)) return 'timeout';
  if (/connect|network/iu.test(errorText)) return 'connection';
  return 'other';
}

/** Only failed game-host assets are game failures; unrelated third-party requests do not prove a broken build. */
export function healthAssetFailure(raw: string, gamesOrigin: string, status: number): string | undefined {
  try {
    if (new URL(raw).origin !== new URL(gamesOrigin).origin || (status !== 403 && status !== 404)) return undefined;
    return `game asset HTTP ${status}: ${healthResource(raw)}`;
  } catch {
    return undefined;
  }
}

/** A new API process can take this long from its start to its first answer, so a check begun this soon after still
 * fell in the restart's gap. */
export const API_RESTART_LEAD_MS = 30_000;
/** Waits for an API that is mid-restart when the check ends; one that never answers is an outage, not a restart. */
export const API_RESTART_WAITS_MS = [2_000, 5_000, 15_000];

/**
 * When the API's current process started, from its `/healthz` uptime, if that falls in the check's restart window
 * (#2377): from `API_RESTART_LEAD_MS` before the check began to now. A deploy restart drops prod for seconds, so a
 * check that failed across one is the host's, not the game's. Undefined when the API did not restart in the window
 * or never answered.
 */
export async function apiRestartedDuring(
  apiPort: string | undefined,
  checkStartedMs: number,
  sleep = (ms: number) => new Promise((done) => setTimeout(done, ms)),
  now = () => Date.now(),
): Promise<number | undefined> {
  if (!apiPort || !/^\d+$/u.test(apiPort)) return undefined;
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetch(`http://127.0.0.1:${apiPort}/healthz`, {
        redirect: 'error',
        signal: AbortSignal.timeout(5_000),
      });
      const body = (await response.json()) as { uptimeSec?: unknown };
      if (response.ok && typeof body.uptimeSec === 'number' && Number.isFinite(body.uptimeSec)) {
        const startedAtMs = now() - Math.max(0, body.uptimeSec) * 1000;
        return startedAtMs >= checkStartedMs - API_RESTART_LEAD_MS ? startedAtMs : undefined;
      }
    } catch {
      /* Down or still starting: wait for it below. */
    }
    const wait = API_RESTART_WAITS_MS[attempt];
    if (wait === undefined) return undefined;
    await sleep(wait);
  }
}
