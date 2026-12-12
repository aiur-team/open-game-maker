import type { GameToHost, HostToGame, ScoreSubmitResult, WebScoreSubmit } from '@ogm/contracts';
import { WebScoreSubmitSchema } from '@ogm/contracts/scores';

import { ApiError } from '../../../lib/api/client';
import { createStableId } from '../transactions';
import { ScoresOutbox, type PendingScore } from './scores-outbox';

export type ScoreRequest =
  | { t: 'score.submit'; payload: Extract<GameToHost, { t: 'score.submit' }>['payload'] }
  | { t: 'score.query'; payload: Extract<GameToHost, { t: 'score.query' }>['payload'] };
export type ScoreResult = Pick<
  Extract<HostToGame, { t: 'score.result' }>['payload'],
  'ok' | 'submit' | 'rows' | 'error'
>;

type ScoresApi = {
  post(gameId: string, accountId: string, body: WebScoreSubmit, signal: AbortSignal): Promise<ScoreSubmitResult>;
  get(
    gameId: string,
    accountId: string,
    query: { board: string; scope: 'mine' | 'household'; limit?: number },
    signal: AbortSignal,
  ): Promise<{ entries: NonNullable<ScoreResult['rows']> }>;
};

const maxDelay = 60_000;

export function draftScoreResult(request: ScoreRequest): ScoreResult {
  return request.t === 'score.submit'
    ? { ok: true, submit: { id: 'local', status: 'test', personalBest: false } }
    : { ok: true, rows: [] };
}

export function createWebScoreHost(options: {
  gameId: string;
  buildId: string;
  accountId: string;
  api: ScoresApi;
  online: () => boolean;
  target: EventTarget;
  openOutbox?: () => Promise<ScoresOutbox>;
  onStored?: (gameId: string) => void;
}) {
  const aborter = new AbortController();
  const { signal } = aborter;
  const open = options.openOutbox ?? (() => ScoresOutbox.open(options.accountId));
  const outbox = Promise.resolve()
    .then(open)
    .catch(() => undefined);
  const sending = new Map<string, Promise<ScoreResult>>();
  let draining: Promise<void> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let retryAt = Infinity;

  function schedule(when: number): void {
    if (signal.aborted || !options.online() || when >= retryAt) return;
    clearTimeout(timer);
    retryAt = when;
    timer = setTimeout(
      () => {
        retryAt = Infinity;
        void Promise.resolve(draining).then(() => drain());
      },
      Math.max(0, when - Date.now()),
    );
  }

  function pending(id: string): ScoreResult {
    return { ok: true, submit: { id, status: 'pending', personalBest: false } };
  }

  async function send(store: ScoresOutbox, entry: PendingScore): Promise<ScoreResult> {
    if (signal.aborted || !options.online()) return pending(entry.body.id);
    let submit: ScoreSubmitResult;
    try {
      submit = await options.api.post(entry.gameId, options.accountId, entry.body, signal);
    } catch (error) {
      if (signal.aborted) return pending(entry.body.id);
      if (error instanceof ApiError && permanentScoreError(error)) {
        await store.remove(entry.body.id);
        console.warn('Score submission rejected', entry.gameId, error.status);
        return { ok: false, error: 'score_rejected' };
      }
      const attempts = entry.attempts + 1;
      const nextAttemptAt = Date.now() + Math.min(1000 * 2 ** (attempts - 1), maxDelay);
      await store.enqueue({ ...entry, attempts, nextAttemptAt });
      schedule(nextAttemptAt);
      return pending(entry.body.id);
    }
    if (!signal.aborted) {
      await store.remove(entry.body.id);
      options.onStored?.(entry.gameId);
    }
    return { ok: true, submit };
  }

  function deliver(store: ScoresOutbox, entry: PendingScore): Promise<ScoreResult> {
    const id = entry.body.id;
    const existing = sending.get(id);
    if (existing) return existing;
    const request = send(store, entry).finally(() => sending.delete(id));
    sending.set(id, request);
    return request;
  }

  function drain(force = false): Promise<void> {
    if (draining) return draining;
    draining = (async () => {
      const store = await outbox;
      if (!store || signal.aborted || !options.online()) return;
      for (const entry of await store.pending()) {
        if (signal.aborted || !options.online()) return;
        if (!force && entry.nextAttemptAt > Date.now()) schedule(entry.nextAttemptAt);
        else await deliver(store, entry);
      }
    })()
      .catch(() => undefined)
      .finally(() => {
        draining = undefined;
      });
    return draining;
  }

  const onOnline = () => void Promise.resolve(draining).then(() => drain(true));
  options.target.addEventListener('online', onOnline);
  void drain();

  return {
    async handle(request: ScoreRequest): Promise<ScoreResult> {
      if (signal.aborted) return { ok: false, error: 'host_closed' };
      if (request.t === 'score.query') {
        const { board, scope, limit, kind } = request.payload;
        const result = await options.api.get(
          options.gameId,
          options.accountId,
          { board, scope: scope === 'household' ? scope : 'mine', limit: kind === 'best' ? 1 : limit },
          signal,
        );
        return { ok: true, rows: result.entries };
      }

      // The game supplies a board and value. The mounted, authenticated host supplies identity and build.
      const id = createStableId('web_');
      const { board, value, player, run } = request.payload;
      const body = WebScoreSubmitSchema.safeParse({ id, board, value, player, run, buildId: options.buildId });
      if (!body.success) return { ok: false, error: 'invalid_score' };
      const entry: PendingScore = {
        body: body.data,
        gameId: options.gameId,
        createdAt: Date.now(),
        attempts: 0,
        nextAttemptAt: 0,
      };
      const store = await outbox;
      if (signal.aborted) return { ok: false, error: 'host_closed' };
      if (!store) return { ok: false, error: 'score_storage_unavailable' };
      await store.enqueue(entry);
      return deliver(store, entry);
    },
    dispose(): void {
      aborter.abort();
      clearTimeout(timer);
      options.target.removeEventListener('online', onOnline);
      void outbox.then((store) => store?.close());
    },
  };
}

function permanentScoreError(error: ApiError): boolean {
  if (error.status < 400 || error.status >= 500 || error.status === 401 || error.status === 429) return false;
  return !(
    error.status === 409 &&
    error.body !== null &&
    typeof error.body === 'object' &&
    'error' in error.body &&
    error.body.error === 'account_changed'
  );
}
