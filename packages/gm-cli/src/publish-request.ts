import { CommandError } from './command.js';

export class RequestUncertain extends CommandError {}
export class RequestTimeout extends RequestUncertain {}

/** How long a refused connection is waited out: an API restart on deploy takes about 20 s (#2377, #3525). */
export const REFUSED_WAIT_MS = 3 * 60_000;

export interface RequestOptions {
  /** Total time to keep trying while the connection is refused; 0 (the default) treats a refusal as any drop. */
  refusedWaitMs?: number;
  /** Pause between refused tries. */
  refusedPauseMs?: number;
  /** Told once, when the wait starts. */
  notify?: (line: string) => void;
}

/** fetch's own message is a bare "fetch failed"; the socket's reason sits on its cause. */
function reason(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const cause = error.cause instanceof Error ? error.cause : null;
  if (!cause) return error.message;
  const code = (cause as { code?: unknown }).code;
  return `${error.message} (${typeof code === 'string' ? `${code}: ` : ''}${cause.message})`;
}

/** Nothing listened: the request never reached the API, so it is safe to send again. */
function refused(error: unknown): boolean {
  const cause = error instanceof Error ? error.cause : undefined;
  if (!(cause instanceof Error)) return false;
  if ((cause as { code?: unknown }).code === 'ECONNREFUSED') return true;
  /* Happy eyeballs reports one refusal per address tried. */
  const errors = (cause as { errors?: unknown }).errors;
  return (
    Array.isArray(errors) &&
    errors.length > 0 &&
    errors.every((e) => (e as { code?: unknown } | null)?.code === 'ECONNREFUSED')
  );
}

function pause(ms: number, signal: AbortSignal | null | undefined): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener('abort', done, { once: true });
  });
}

/*
 * A refused connection (#3525: an app deploy restarted the API while an hour-long build uploaded) is tried again with
 * short pauses for up to `refusedWaitMs`, or until the request's own signal ends: it never reached the API, so it
 * cannot publish a second build. Callers opt in, so a sweep over many requests is not held up by an API that is down. A connection that drops before an answer (#646) is tried once more. A timeout is
 * not, as the API may still be working on the request, and nor is an answer that breaks off: the API has acted by
 * then, and a second upload would publish a second build.
 */
export async function request(
  url: string,
  init: RequestInit,
  options: RequestOptions = {},
): Promise<{ status: number; body: string }> {
  const waitMs = options.refusedWaitMs ?? 0;
  const pauseMs = options.refusedPauseMs ?? 2_000;
  const notify = options.notify ?? ((line: string) => process.stderr.write(`${line}\n`));
  let deadline: number | null = null;
  let dropped = false;
  for (;;) {
    let response: Response;
    try {
      response = await fetch(url, init);
    } catch (error) {
      const timedOut = error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
      if (timedOut) throw new RequestTimeout(`no answer from ${url}: ${reason(error)}`);
      if (waitMs > 0 && refused(error)) {
        if (deadline === null) {
          deadline = Date.now() + waitMs;
          notify(`the API at ${new URL(url).origin} refused the connection; waiting up to ${waitMs / 1000} s for it`);
        }
        const left = deadline - Date.now();
        if (left > 0 && !init.signal?.aborted) {
          await pause(Math.min(pauseMs, left), init.signal);
          if (!init.signal?.aborted) continue;
        }
        throw new RequestUncertain(`no answer from ${url}: ${reason(error)}`);
      }
      if (!dropped) {
        dropped = true;
        continue;
      }
      throw new RequestUncertain(`no answer from ${url}: ${reason(error)}`);
    }
    try {
      return { status: response.status, body: await response.text() };
    } catch (error) {
      if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError'))
        throw new RequestTimeout(`the answer from ${url} timed out (HTTP ${response.status}): ${reason(error)}`);
      throw new RequestUncertain(`the answer from ${url} broke off (HTTP ${response.status}): ${reason(error)}`);
    }
  }
}

/** `request` for a send that must survive an API restart, such as a build upload (#3525). */
export function waitingOutRestarts(notify: (line: string) => void): typeof request {
  return (url, init) => request(url, init, { refusedWaitMs: REFUSED_WAIT_MS, notify });
}

/** The link that opens the published build. An API from before the short links answers without `buildPath`. */
export function playLink(appOrigin: string | undefined, gameId: string, answer: Record<string, unknown>): string {
  const path =
    typeof answer.buildPath === 'string'
      ? answer.buildPath
      : `/g/${encodeURIComponent(gameId)}?build=${encodeURIComponent(String(answer.buildId ?? ''))}`;
  return `${appOrigin?.replace(/\/+$/, '') ?? ''}${path}`;
}
