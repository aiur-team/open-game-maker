import type { Hono } from 'hono';

import type { RefuseCaller } from './internal-routes.js';

const KEPT_MS = 10 * 60_000;
type Failure = { status: 200 | 502; body: object };

/** The game of a request that imports one; only those copies run long enough to be left alone. */
function importedGame(op: unknown): string | undefined {
  const { kind, gameId, importFrom } = (op ?? {}) as Record<string, unknown>;
  return kind === 'create_game' && typeof importFrom === 'string' && typeof gameId === 'string' ? gameId : undefined;
}

/** A refusal as it was. What went wrong otherwise is in the audit log, and the API must not repeat it by itself. */
async function failureOf(response: Response): Promise<Failure | undefined> {
  if (response.status === 502) return { status: 502, body: { error: 'import_stopped' } };
  if (response.status !== 200) return undefined;
  const body = (await response.clone().json()) as { ok?: unknown };
  return body.ok === false ? { status: 200, body } : undefined;
}

/**
 * A copy can outlast the API's patience (#4030). When it then fails, nobody hears it, and the next request would start
 * the whole copy again, for ever. So that request gets the failure, once, and only the one after it starts again.
 */
export function keepLateFailures(app: Hono, path: string, refuseCaller: RefuseCaller): void {
  const kept = new Map<string, Failure & { until: number }>();
  app.use(path, async (context, next) => {
    const refused = refuseCaller(context);
    if (refused !== undefined) return refused;
    const gameId = importedGame(await context.req.json().catch(() => undefined));
    if (gameId === undefined) return await next();
    for (const [id, { until }] of kept) if (until <= Date.now()) kept.delete(id);
    const late = kept.get(gameId);
    kept.delete(gameId);
    if (late) return context.json(late.body, late.status);
    const { signal } = context.req.raw;
    await next();
    const failure = signal.aborted ? await failureOf(context.res) : undefined;
    if (failure) kept.set(gameId, { ...failure, until: Date.now() + KEPT_MS });
    return undefined;
  });
}
