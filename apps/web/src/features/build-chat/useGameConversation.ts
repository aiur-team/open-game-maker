import type { JobPlan } from '@ogm/contracts';
import { useEffect, useMemo } from 'react';
import { createStore, useStore, type StoreApi } from 'zustand';

import { api, ApiError } from '../../lib/api/client';
import { awakeInterval } from '../../lib/awake';

export type GameConversationTurn = {
  seq: number;
  id: string;
  requestId: string;
  message: string;
  sentAt: string;
  reply: string | null;
  repliedAt: string | null;
  proposal: { kind: 'feature' | 'repair'; complexity: number; plan: JobPlan } | null;
  jobId: string | null;
  admissionError: string | null;
  delivery?: 'sending' | 'failed';
};

type HistoryPage = { messages: GameConversationTurn[]; nextAfter: number };
type ThreadScope = { gameId: string; branchId?: string; viewerId: string };
type ThreadState = {
  turns: GameConversationTurn[];
  after: number;
  loading: boolean;
  historyError: boolean;
  accessDenied: boolean;
};
const POLL_MS = 30_000;
// An unsent echo sorts last until the server returns the stored turn.
const OPTIMISTIC_SEQ = Number.MAX_SAFE_INTEGER;

function threadPaths(gameId: string, branchId?: string) {
  const messages = `/games/${encodeURIComponent(gameId)}/conversation/messages`;
  const query = new URLSearchParams();
  if (branchId !== undefined) query.set('branch', branchId);
  const suffix = query.size ? `?${query}` : '';
  return {
    history: (after: number) => {
      const params = new URLSearchParams(query);
      params.set('after', String(after));
      return `${messages}?${params}`;
    },
    send: `${messages}${suffix}`,
    confirm: (turnId: string) => `${messages}/${encodeURIComponent(turnId)}/confirm${suffix}`,
  };
}

function mergeTurns(
  current: GameConversationTurn[],
  incoming: GameConversationTurn[],
  sending: ReadonlyMap<string, unknown>,
): GameConversationTurn[] {
  const byRequest = new Map(current.map((turn) => [turn.requestId, turn]));
  for (const turn of incoming) {
    const previous = byRequest.get(turn.requestId);
    // A history read can be in flight when a send or confirmation finishes.
    if (previous?.jobId && !turn.jobId) continue;
    if (previous?.reply && !turn.reply) continue;
    const delivery = turn.reply ? undefined : sending.has(turn.requestId) ? 'sending' : 'failed';
    byRequest.set(turn.requestId, { ...turn, delivery });
  }
  return [...byRequest.values()].sort((left, right) => left.seq - right.seq);
}

export function lostGameConversationAccess(error: unknown): boolean {
  return error instanceof ApiError && [401, 403, 404, 409].includes(error.status);
}

function historyReader(
  store: StoreApi<ThreadState>,
  path: (after: number) => string,
  expectedUserId: string,
  sending: ReadonlyMap<string, unknown>,
) {
  let reading: Promise<void> | undefined;

  async function read() {
    try {
      let after = store.getState().after;
      for (;;) {
        const page = await api<HistoryPage>(path(after), {
          cache: 'no-store',
          expectedUserId,
          signal: AbortSignal.timeout(15_000),
        });
        store.setState((state) => ({
          turns: mergeTurns(state.turns, page.messages, sending),
          after: Math.max(after, page.nextAfter),
          accessDenied: false,
        }));
        if (page.nextAfter <= after) break;
        after = page.nextAfter;
      }
      store.setState({ loading: false, historyError: false });
    } catch (error) {
      store.setState({
        loading: false,
        historyError: true,
        ...(lostGameConversationAccess(error) ? { turns: [], after: 0, accessDenied: true } : {}),
      });
    }
  }

  return () =>
    (reading ??= read().finally(() => {
      reading = undefined;
    }));
}

function optimisticTurn(requestId: string, message: string): GameConversationTurn {
  return {
    seq: OPTIMISTIC_SEQ,
    id: requestId,
    requestId,
    message,
    sentAt: new Date().toISOString(),
    reply: null,
    repliedAt: null,
    proposal: null,
    jobId: null,
    admissionError: null,
    delivery: 'sending',
  };
}

function gameThread({ gameId, branchId, viewerId }: ThreadScope) {
  const paths = threadPaths(gameId, branchId);
  const pending = new Map<string, { message: string; promise: Promise<void> }>();
  const confirmations = new Map<string, Promise<void>>();
  const store = createStore<ThreadState>()(() => ({
    turns: [],
    after: 0,
    loading: true,
    historyError: false,
    accessDenied: false,
  }));
  const reload = historyReader(store, paths.history, viewerId, pending);
  const accept = (turn: GameConversationTurn) =>
    store.setState((state) => (state.accessDenied ? state : { turns: mergeTurns(state.turns, [turn], pending) }));

  async function deliver(message: string, requestId: string) {
    try {
      accept(
        await api<GameConversationTurn>(paths.send, {
          method: 'POST',
          expectedUserId: viewerId,
          json: { requestId, message },
          signal: AbortSignal.timeout(45_000),
        }),
      );
    } catch (error) {
      // A refused first send (owner-only, access lost) leaves only the local echo: drop it; the composer keeps the
      // draft. A turn the server already returned stays, marked failed.
      const refused = lostGameConversationAccess(error);
      const echoOnly = (turn: GameConversationTurn) =>
        turn.requestId === requestId && !turn.reply && turn.seq === OPTIMISTIC_SEQ;
      store.setState(({ turns }) => ({
        turns: turns
          .filter((turn) => !(refused && echoOnly(turn)))
          .map((turn) => (turn.requestId === requestId && !turn.reply ? { ...turn, delivery: 'failed' } : turn)),
      }));
      throw error;
    } finally {
      pending.delete(requestId);
      void reload();
    }
  }

  function send(message: string, requestId: string): Promise<void> {
    const { turns, accessDenied } = store.getState();
    if (accessDenied) return Promise.reject(new ApiError(403, { error: 'forbidden' }));
    const current = turns.find((turn) => turn.requestId === requestId);
    const existing = pending.get(requestId);
    if ((current && current.message !== message) || (existing && existing.message !== message))
      return Promise.reject(new ApiError(409, { error: 'conversation_request_conflict' }));
    if (current?.reply) return Promise.resolve();
    if (existing) return existing.promise;
    const promise = deliver(message, requestId);
    pending.set(requestId, { message, promise });
    accept(current ?? optimisticTurn(requestId, message));
    return promise;
  }

  function confirm(turnId: string): Promise<void> {
    const turn = store.getState().turns.find(({ id }) => id === turnId);
    if (turn?.jobId) return Promise.resolve();
    if (!turn?.proposal || branchId !== 'main')
      return Promise.reject(new ApiError(403, { error: 'conversation_work_forbidden' }));
    const existing = confirmations.get(turnId);
    if (existing) return existing;
    const promise = api<GameConversationTurn>(paths.confirm(turnId), {
      method: 'POST',
      reauthenticate: true,
      expectedUserId: viewerId,
      signal: AbortSignal.timeout(45_000),
    })
      .then(accept)
      .finally(reload)
      .finally(() => confirmations.delete(turnId));
    confirmations.set(turnId, promise);
    return promise;
  }

  return { store, reload, send, confirm };
}

export function useGameConversation({
  gameId,
  branchId,
  viewerId,
  active = true,
}: ThreadScope & {
  active?: boolean;
}) {
  const thread = useMemo(() => gameThread({ gameId, branchId, viewerId }), [gameId, branchId, viewerId]);
  const { turns, loading, historyError, accessDenied } = useStore(thread.store);
  useEffect(() => {
    if (!active) return;
    void thread.reload();
    const stop = awakeInterval(() => void thread.reload(), POLL_MS);
    window.addEventListener('online', thread.reload);
    return () => {
      stop();
      window.removeEventListener('online', thread.reload);
    };
  }, [thread, active]);
  return {
    turns,
    loading,
    historyError,
    accessDenied,
    reload: thread.reload,
    send: thread.send,
    confirm: thread.confirm,
  };
}
