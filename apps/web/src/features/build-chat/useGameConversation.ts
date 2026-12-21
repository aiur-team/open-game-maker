import type { ChatAttachment, JobPlan, MemberJob } from '@ogm/contracts';
import { useEffect, useMemo } from 'react';
import { createStore, useStore, type StoreApi } from 'zustand';

import { api, ApiError } from '../../lib/api/client';
import { awakeInterval } from '../../lib/awake';
import { cancelJob, isTerminal } from './jobs';

/** An image in the thread: the server's blob URL, or the local preview until the message is stored. */
export type ShownAttachment = ChatAttachment & { url: string };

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
  ticket?: { state: string; number: number | null; url: string | null } | null;
  admissionError: string | null;
  /** The chat-started job this message asked to stop. */
  stopJobId: string | null;
  attachments: ShownAttachment[];
  delivery?: 'sending' | 'failed';
  starting?: boolean;
};

type HistoryPage = { messages: GameConversationTurn[]; nextAfter: number; answering?: string[] };
type ThreadScope = { gameId: string; branchId?: string; viewerId: string };
type ThreadState = {
  turns: GameConversationTurn[];
  after: number;
  loading: boolean;
  historyError: boolean;
  accessDenied: boolean;
};
const POLL_MS = 30_000;
const ANSWERING_POLL_MS = 2_000;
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
    upload: `/games/${encodeURIComponent(gameId)}/conversation/uploads${suffix}`,
  };
}

function mergeTurns(
  current: GameConversationTurn[],
  incoming: GameConversationTurn[],
  sending: ReadonlyMap<string, unknown>,
  answering?: ReadonlySet<string>,
): GameConversationTurn[] {
  const byRequest = new Map(current.map((turn) => [turn.requestId, turn]));
  for (const turn of incoming) {
    const previous = byRequest.get(turn.requestId);
    // A history read can be in flight when a send finishes with the work it started.
    if (previous?.jobId && !turn.jobId) continue;
    if (previous?.admissionError && !turn.admissionError && !turn.jobId) continue;
    if (previous?.ticket && previous.ticket.state !== 'filing' && (!turn.ticket || turn.ticket.state === 'filing'))
      continue;
    if (previous?.reply && !turn.reply) continue;
    byRequest.set(turn.requestId, withDelivery(turn, sending, answering));
  }
  return [...byRequest.values()].sort((left, right) => left.seq - right.seq);
}

export function awaitingWork(turn: GameConversationTurn): boolean {
  return Boolean(
    turn.reply &&
    turn.proposal &&
    !turn.jobId &&
    !turn.admissionError &&
    (!turn.ticket || turn.ticket.state === 'filing'),
  );
}

function withDelivery(
  turn: GameConversationTurn,
  sending: ReadonlyMap<string, unknown>,
  answering?: ReadonlySet<string>,
): GameConversationTurn {
  const active = sending.has(turn.requestId) || answering?.has(turn.id);
  const delivery = turn.reply ? undefined : active ? 'sending' : 'failed';
  const starting = awaitingWork(turn) && active ? true : undefined;
  return turn.delivery === delivery && turn.starting === starting ? turn : { ...turn, delivery, starting };
}

export function lostGameConversationAccess(error: unknown): boolean {
  return error instanceof ApiError && [401, 403, 404, 409].includes(error.status);
}

export function refusedGameConversationMessage(error: unknown): boolean {
  return (
    lostGameConversationAccess(error) ||
    (error instanceof ApiError &&
      error.status === 422 &&
      (error.body as { error?: unknown } | null)?.error === 'attachment_not_found')
  );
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
        const answering = new Set(page.answering);
        const caughtUp = page.nextAfter <= after;
        store.setState((state) => {
          if (!caughtUp)
            for (const turn of state.turns) if (turn.delivery === 'sending' || turn.starting) answering.add(turn.id);
          const turns = mergeTurns(state.turns, page.messages, sending, answering);
          // An answer can end without a stored reply (or an expired lease can clear). Reconcile known turns even on
          // an empty page, after reading every change so a newly saved reply does not briefly look like a failure.
          return {
            turns: caughtUp ? turns.map((turn) => withDelivery(turn, sending, answering)) : turns,
            after: Math.max(after, page.nextAfter),
            accessDenied: false,
          };
        });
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

function optimisticTurn(requestId: string, message: string, attachments: ShownAttachment[]): GameConversationTurn {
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
    stopJobId: null,
    attachments,
    delivery: 'sending',
  };
}

async function stopIfRunning(jobId: string, viewerId: string) {
  const job = await api<MemberJob>(`/jobs/${encodeURIComponent(jobId)}`, { expectedUserId: viewerId }).catch(
    (error: unknown) => {
      if (error instanceof ApiError && error.status < 500) return undefined;
      throw error;
    },
  );
  if (job && !isTerminal(job.state)) await cancelJob(jobId);
}

function gameThread({ gameId, branchId, viewerId }: ThreadScope) {
  const paths = threadPaths(gameId, branchId);
  const pending = new Map<string, { message: string; promise: Promise<void> }>();
  // An editor message can start work, so it takes the fresh sign-in the job routes take.
  const reauthenticate = branchId !== undefined;
  // Stops asked for in this thread, by job: "stop" goes through the job's own stop path once.
  const stops = new Set<string>();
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

  // A stop cancels only work still running: an old stop in the history whose job finished, or that this sign-in can't
  // read, is left alone (no cancel, no sign-in redirect). A cancel that fails on the network or server is tried
  // again on the next read.
  store.subscribe(({ turns }) => {
    for (const { stopJobId } of turns) {
      if (!stopJobId || stops.has(stopJobId)) continue;
      stops.add(stopJobId);
      void stopIfRunning(stopJobId, viewerId).catch((error: unknown) => {
        if (!(error instanceof ApiError) || error.status >= 500) stops.delete(stopJobId);
      });
    }
  });

  async function deliver(message: string, requestId: string, attachments: ShownAttachment[], firstSend: boolean) {
    try {
      accept(
        await api<GameConversationTurn>(paths.send, {
          method: 'POST',
          reauthenticate,
          expectedUserId: viewerId,
          json: { requestId, message, ...(attachments.length ? { attachments: attachments.map(({ id }) => id) } : {}) },
          // Longer than the server's own turn budget (60 s) plus starting the work.
          signal: AbortSignal.timeout(90_000),
        }),
      );
    } catch (error) {
      // Only a refused first send can return to the composer. A retry must keep its row and attachment IDs.
      const refused = firstSend && refusedGameConversationMessage(error);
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
      store.setState(({ turns }) => ({
        turns: turns.map((turn) =>
          turn.requestId === requestId && turn.starting ? withDelivery(turn, pending) : turn,
        ),
      }));
      void reload();
    }
  }

  function send(message: string, requestId: string, attachments: ShownAttachment[] = []): Promise<void> {
    const { turns, accessDenied } = store.getState();
    if (accessDenied) return Promise.reject(new ApiError(403, { error: 'forbidden' }));
    const current = turns.find((turn) => turn.requestId === requestId);
    const existing = pending.get(requestId);
    if ((current && current.message !== message) || (existing && existing.message !== message))
      return Promise.reject(new ApiError(409, { error: 'conversation_request_conflict' }));
    if (current?.reply && !awaitingWork(current)) return Promise.resolve();
    if (existing) return existing.promise;
    const promise = deliver(message, requestId, current?.attachments ?? attachments, !current);
    pending.set(requestId, { message, promise });
    accept(current ?? optimisticTurn(requestId, message, attachments));
    return promise;
  }

  function upload(file: File, type: string): Promise<ChatAttachment> {
    return api<ChatAttachment>(paths.upload, {
      method: 'POST',
      reauthenticate,
      expectedUserId: viewerId,
      headers: { 'content-type': type, 'x-file-name': encodeURIComponent(file.name) },
      body: file,
    });
  }

  return { store, reload, send, upload };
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
  const answering = turns.some((turn) => turn.delivery === 'sending' || turn.starting);
  useEffect(() => {
    if (!active) return;
    void thread.reload();
    window.addEventListener('online', thread.reload);
    return () => {
      window.removeEventListener('online', thread.reload);
    };
  }, [thread, active]);
  useEffect(() => {
    if (active) return awakeInterval(() => void thread.reload(), answering ? ANSWERING_POLL_MS : POLL_MS);
  }, [thread, active, answering]);
  return {
    turns,
    loading,
    historyError,
    accessDenied,
    reload: thread.reload,
    send: thread.send,
    upload: thread.upload,
  };
}
