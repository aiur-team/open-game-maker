import { MAX_CHAT_ATTACHMENTS } from '@ogm/contracts/browser';
import type { ChatAttachment, EditorContext, MemberJob } from '@ogm/contracts';
import { useEffect, useMemo } from 'react';
import { createStore, useStore, type StoreApi } from 'zustand';

import { api, ApiError } from '../../lib/api/client';
import { awakeInterval } from '../../lib/awake';
import { editorAssetDraftKey } from './asset-draft';
import { attachmentType } from './attachments';
import { chatLimitLine } from './composer-errors';
import { threadPaths } from './game-conversation-paths';
import {
  firstSendRefused,
  lostGameConversationAccess,
  refusedAssets,
  refusedUpload,
  refusedWith,
} from './game-conversation-refusals';
import {
  awaitingWork,
  mergeTurns,
  OPTIMISTIC_SEQ,
  optimisticTurn,
  withDelivery,
  type GameConversationTurn,
  type ShownAttachment,
} from './game-conversation-turns';
import { keptMessages } from './kept-messages';
import { pushToast } from '../../lib/notify';
import { cancelJob, isTerminal, isTooLateToStop, TOO_LATE_TO_STOP } from './jobs';
import { settingsChanges } from './settings-change';
import { needsChatConfirmation } from './useChatConfirmation';

export { awaitingWork, type GameConversationTurn, type ShownAttachment };

type HistoryPage = {
  messages: GameConversationTurn[];
  nextAfter: number;
  answering?: string[];
  /** What a send may carry beyond what every server takes. An older one refuses a whole message with a new field. */
  takes?: string[];
};
type ThreadScope = { gameId: string; branchId?: string; taskJobId?: string; viewerId: string };
type ThreadState = {
  turns: GameConversationTurn[];
  after: number;
  loading: boolean;
  historyError: boolean;
  accessDenied: boolean;
  /** The server refused this viewer because someone else owns the game. */
  ownerOnly?: boolean;
  /** Unknown until the history was read. */
  takesContext?: boolean;
  takesChanges?: boolean;
  takesThings?: boolean;
  takesShow?: boolean;
};
type PendingSends = Map<string, { message: string; promise: Promise<void> }>;
const POLL_MS = 30_000;
const ANSWERING_POLL_MS = 2_000;

function historyReader(
  store: StoreApi<ThreadState>,
  path: (after: number) => string,
  expectedUserId: string,
  sending: ReadonlyMap<string, unknown>,
) {
  let reading: Promise<ReadonlySet<string> | undefined> | undefined;

  /** Resolves to the turns the agent is still on, or nothing when the history cannot be read. */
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
        if (caughtUp) {
          store.setState({
            loading: false,
            historyError: false,
            takesContext: page.takes?.includes('context') ?? false,
            takesChanges: page.takes?.includes('changes'),
            takesThings: page.takes?.includes('things'),
            takesShow: page.takes?.includes('show'),
          });
          return answering;
        }
        after = page.nextAfter;
      }
    } catch (error) {
      const ownerOnly = refusedWith(error, 'conversation_owner_only');
      store.setState({
        loading: false,
        historyError: !ownerOnly,
        ...(ownerOnly ? { ownerOnly } : {}),
        ...(lostGameConversationAccess(error) ? { turns: [], after: 0, accessDenied: true } : {}),
      });
    }
  }

  return () =>
    (reading ??= read().finally(() => {
      reading = undefined;
    }));
}

async function stopIfRunning(jobId: string, viewerId: string) {
  const job = await api<MemberJob>(`/jobs/${encodeURIComponent(jobId)}`, { expectedUserId: viewerId }).catch(
    (error: unknown) => {
      if (error instanceof ApiError && error.status < 500) return undefined;
      throw error;
    },
  );
  if (job && !isTerminal(job.state)) await cancelJob(jobId, { reauthenticate: false, expectedUserId: viewerId });
}

type DraftImage = { file: File; preview: ShownAttachment; uploaded?: ChatAttachment };

/** The app's own picture of the game with a message (#4444). The message goes without it where it fails. */
type GameView = { taken: Promise<File | undefined>; id?: Promise<string | undefined> };
/** It must not keep a message waiting on a slow line. */
const VIEW_UPLOAD_MS = 10_000;

function draftImages(
  store: StoreApi<ThreadState>,
  upload: (file: File, type: string, timeoutMs?: number) => Promise<ChatAttachment>,
) {
  const drafts = new Map<string, DraftImage[]>();
  const views = new Map<string, GameView>();
  const restoredUploads = new WeakMap<File, ChatAttachment>();

  function prepare(requestId: string, files: readonly File[]) {
    if (files.some((file) => !attachmentType(file)?.startsWith('image/') || file.size === 0))
      throw new Error('Only images can be attached here');
    const images = files.map((file, index): DraftImage => {
      const uploaded = restoredUploads.get(file);
      restoredUploads.delete(file);
      return {
        file,
        uploaded,
        preview: {
          id: `${requestId}-${index}`,
          kind: 'image',
          name: file.name,
          mime: 'image/webp',
          bytes: file.size,
          url: URL.createObjectURL(file),
        },
      };
    });
    drafts.set(requestId, images);
    return images.map(({ preview }) => preview);
  }

  async function uploadAll(images: DraftImage[]): Promise<string[]> {
    // Wait for all uploads, including the successful ones, before offering Retry.
    const settled = await Promise.allSettled(
      images.map(async (image) => (image.uploaded ??= await upload(image.file, image.file.type))),
    );
    // An invalid file must return for editing even if another upload also encountered a transient error.
    const refused = settled.find(
      (result) => result.status === 'rejected' && (refusedUpload(result.reason) || firstSendRefused(result.reason)),
    );
    if (refused?.status === 'rejected') throw refused.reason;
    return settled.map((result) => {
      if (result.status === 'rejected') throw result.reason;
      return result.value.id;
    });
  }

  const uploadView = async (view: GameView | undefined) =>
    view &&
    (view.id ??= view.taken
      .then((file) => file && upload(file, file.type, VIEW_UPLOAD_MS))
      .then((uploaded) => uploaded?.id)
      .catch(() => undefined));

  function release(requestId: string, restore = false) {
    views.delete(requestId);
    for (const { file, preview, uploaded } of drafts.get(requestId) ?? []) {
      if (restore && uploaded) restoredUploads.set(file, uploaded);
      URL.revokeObjectURL?.(preview.url);
    }
    drafts.delete(requestId);
  }

  store.subscribe(({ turns }) => {
    // A stored turn contains its own permanent image URLs. It also owns the IDs used for a later retry.
    for (const requestId of new Set([...drafts.keys(), ...views.keys()])) {
      if (!turns.some((turn) => turn.requestId === requestId && turn.seq === OPTIMISTIC_SEQ)) release(requestId);
    }
  });

  const dispose = () => {
    for (const requestId of drafts.keys()) release(requestId);
  };
  return { prepare, drafts, views, uploadAll, uploadView, release, dispose };
}

/** How a new message came in. A Retry has its row already. */
type FirstSend = 'typed' | 'spoken' | undefined;
type DeliveryContext = {
  store: StoreApi<ThreadState>;
  pending: PendingSends;
  reload: ReturnType<typeof historyReader>;
  paths: ReturnType<typeof threadPaths>;
  viewerId: string;
  /** What the editor had open when each message was sent, which a retry says again. */
  contexts: Map<string, EditorContext>;
  changes: ReturnType<typeof settingsChanges>;
};

function acceptTurn({ store, pending }: Pick<DeliveryContext, 'store' | 'pending'>, turn: GameConversationTurn) {
  store.setState((state) => (state.accessDenied ? state : { turns: mergeTurns(state.turns, [turn], pending) }));
}

async function deliverTurn(
  delivery: DeliveryContext,
  images: ReturnType<typeof draftImages>,
  turn: GameConversationTurn,
  draft: DraftImage[] | undefined,
  firstSend: FirstSend,
) {
  const { store, pending, reload, paths, viewerId, contexts, changes } = delivery;
  const { requestId, message } = turn;
  let uploading = Boolean(draft);
  let answering: ReadonlySet<string> | undefined;
  try {
    // A message kept from an earlier page can go before the history is read. The server stores what comes first.
    if (contexts.has(requestId) && store.getState().takesContext === undefined) await reload();
    const { takesContext } = store.getState();
    if (contexts.has(requestId) && takesContext === undefined)
      throw new ApiError(503, { error: 'history_unavailable' });
    const context = takesContext ? contexts.get(requestId) : undefined;
    const own = draft ? await images.uploadAll(draft) : turn.attachments.map(({ id }) => id);
    uploading = false;
    const view = await images.uploadView(images.views.get(requestId));
    const uploaded = view ? [...own, view] : own;
    const { accessDenied, turns } = store.getState();
    const current = turns.find((row) => row.requestId === requestId);
    if (accessDenied || !current) throw new ApiError(403, { error: 'forbidden' });
    if (current.reply && !awaitingWork(current)) return;
    // A poll can recover the stored turn while this retry uploads. Use its already-bound IDs.
    const attachmentIds = current.seq !== OPTIMISTIC_SEQ ? current.attachments.map(({ id }) => id) : uploaded;
    store.setState(({ turns }) => ({
      turns: turns.map((row) => (row.requestId === requestId ? { ...row, uploading: undefined } : row)),
    }));
    const more = {
      ...(attachmentIds.length ? { attachments: attachmentIds } : {}),
      ...(context && changes.canChange() ? { changes: true } : {}),
      ...(context && changes.canThings() ? { things: true } : {}),
      ...(context && changes.canShow() ? { show: true } : {}),
    };
    const answered = await api<GameConversationTurn>(paths.send, {
      method: 'POST',
      expectedUserId: viewerId,
      json: { requestId, message, context, ...more },
      // Longer than the server's own turn budget (60 s) plus starting the work.
      signal: AbortSignal.timeout(90_000),
    });
    acceptTurn(delivery, answered);
    // An answer that was there before this send is no longer new.
    if (!current.reply) await changes.makeNow(answered);
  } catch (error) {
    // A 422 rolls back the server's turn; retry the files with fresh upload IDs.
    if (!uploading && refusedWith(error, 'attachment_not_found')) {
      images.views.delete(requestId);
      for (const image of draft ?? []) image.uploaded = undefined;
    }
    // At a limit, typed words go back into the box. Spoken ones have only their row.
    const limit = chatLimitLine(error);
    const refused =
      firstSendRefused(error) ||
      refusedAssets(error) ||
      (uploading && refusedUpload(error)) ||
      (limit && firstSend === 'typed');
    // The app's proxy stops waiting before a slow answer ends, so the history says whether the message was lost.
    if (!refused && !limit && !uploading) answering = await reload();
    const current = store.getState().turns.find((row) => row.requestId === requestId);
    if (!refused && !limit && current && (current.reply || answering?.has(current.id))) return;
    const removeEcho = firstSend && refused && current?.seq === OPTIMISTIC_SEQ;
    if (removeEcho) images.release(requestId, true);
    store.setState(({ turns }) => ({
      ...(refusedWith(error, 'conversation_owner_only') ? { ownerOnly: true } : {}),
      turns: turns
        .filter((row) => !(removeEcho && row.requestId === requestId))
        .map((row) => {
          if (row.requestId !== requestId) return row;
          return row.reply ? { ...row, limit } : { ...row, limit, delivery: 'failed', uploading: undefined };
        }),
    }));
    throw error;
  } finally {
    pending.delete(requestId);
    store.setState(({ turns }) => ({
      turns: turns.map((row) => (row.requestId === requestId ? withDelivery(row, pending, answering) : row)),
    }));
    void reload();
  }
}

function conversationDelivery(delivery: DeliveryContext) {
  const { store, pending, paths, viewerId, contexts } = delivery;
  const upload = (file: File, type: string, timeoutMs = 90_000): Promise<ChatAttachment> =>
    api<ChatAttachment>(paths.upload, {
      method: 'POST',
      expectedUserId: viewerId,
      headers: { 'content-type': type, 'x-file-name': encodeURIComponent(file.name) },
      body: file,
      signal: AbortSignal.timeout(timeoutMs),
    });
  const images = draftImages(store, upload);

  function startDelivery(turn: GameConversationTurn, firstSend: FirstSend): Promise<void> {
    const { requestId, message } = turn;
    const draft = images.drafts.get(requestId);
    // Publish the local row before starting any network work, including the uploads.
    const promise = Promise.resolve().then(() => deliverTurn(delivery, images, turn, draft, firstSend));
    pending.set(requestId, { message, promise });
    acceptTurn(delivery, {
      ...turn,
      limit: undefined,
      uploading: draft?.length || images.views.has(requestId) ? true : undefined,
    });
    return promise;
  }

  function send(message: string, requestId: string, context?: EditorContext): Promise<void> {
    const { turns, accessDenied } = store.getState();
    if (accessDenied) return Promise.reject(new ApiError(403, { error: 'forbidden' }));
    const current = turns.find((turn) => turn.requestId === requestId);
    const existing = pending.get(requestId);
    if ((current && current.message !== message) || (existing && existing.message !== message))
      return Promise.reject(new ApiError(409, { error: 'conversation_request_conflict' }));
    if (current?.reply && !awaitingWork(current)) return Promise.resolve();
    if (existing) return existing.promise;
    if (!current && context) contexts.set(requestId, context);
    return startDelivery(current ?? optimisticTurn(requestId, message, []), current ? undefined : 'spoken');
  }

  /** `view` is the app's own picture of the game. It is no part of the draft: the message does not depend on it. */
  async function sendDraft(
    message: string,
    requestId: string,
    files: readonly File[],
    context?: EditorContext,
    view?: Promise<File | undefined>,
  ) {
    if (store.getState().accessDenied) throw new ApiError(403, { error: 'forbidden' });
    if (store.getState().turns.some((turn) => turn.requestId === requestId))
      throw new ApiError(409, { error: 'conversation_request_conflict' });
    const attachments = files.length ? images.prepare(requestId, files) : [];
    if (view && files.length < MAX_CHAT_ATTACHMENTS) images.views.set(requestId, { taken: view });
    if (context) contexts.set(requestId, context);
    try {
      await startDelivery(optimisticTurn(requestId, message, attachments), 'typed');
    } catch (error) {
      // The composer restores a refused draft. Otherwise the failed row owns its retry.
      if (!store.getState().turns.some((turn) => turn.requestId === requestId)) throw error;
    }
  }
  return { send, sendDraft, dispose: images.dispose };
}

function gameThread({ gameId, branchId, taskJobId, viewerId }: ThreadScope) {
  const paths = threadPaths(gameId, branchId, taskJobId);
  const pending: PendingSends = new Map();
  // Stops asked for in this thread, by job: "stop" goes through the job's own stop path once.
  const stops = new Set<string>();
  const kept = keptMessages(viewerId, JSON.stringify([gameId, branchId, taskJobId]));
  const waiting = kept.read();
  const contexts = new Map(
    waiting.flatMap(({ requestId, context }) => (context ? [[requestId, context] as const] : [])),
  );
  const store = createStore<ThreadState>()(() => ({
    turns: waiting.map(({ requestId, message, sentAt }): GameConversationTurn => ({
      ...optimisticTurn(requestId, message, []),
      sentAt,
      delivery: 'failed',
    })),
    after: 0,
    loading: true,
    historyError: false,
    accessDenied: false,
  }));
  const reload = historyReader(store, paths.history, viewerId, pending);
  // Images cannot be kept, so a message with some is not: without them it would say something else.
  store.subscribe(({ turns, accessDenied }) => {
    if (accessDenied) return;
    const unconfirmed = turns.filter((turn) => turn.seq === OPTIMISTIC_SEQ && !turn.attachments.length);
    kept.keep(unconfirmed.map((turn) => ({ ...turn, context: contexts.get(turn.requestId) })));
  });

  // A stop cancels only work still running: an old stop in the history whose job finished, or that this sign-in can't
  // read, is left alone (no cancel, no sign-in redirect). A cancel that fails on the network or server is tried
  // again on the next read.
  store.subscribe(({ turns }) => {
    for (const { stopJobId } of turns) {
      if (!stopJobId || stops.has(stopJobId)) continue;
      stops.add(stopJobId);
      void stopIfRunning(stopJobId, viewerId).catch((error: unknown) => {
        if (isTooLateToStop(error)) pushToast(TOO_LATE_TO_STOP);
        if (!(error instanceof ApiError) || error.status >= 500 || needsChatConfirmation(error))
          stops.delete(stopJobId);
      });
    }
  });

  const changes = settingsChanges({
    ...{ store, paths, viewerId },
    settingsKey: branchId && !taskJobId ? editorAssetDraftKey(gameId, branchId) : undefined,
    accept: (turn) => acceptTurn({ store, pending }, turn),
  });
  const delivery = { store, pending, reload, paths, viewerId, contexts, changes };
  return { store, reload, changes, ...conversationDelivery(delivery) };
}

export function useGameConversation({
  gameId,
  branchId,
  taskJobId,
  viewerId,
  active = true,
}: ThreadScope & {
  active?: boolean;
}) {
  const thread = useMemo(
    () => gameThread({ gameId, branchId, taskJobId, viewerId }),
    [gameId, branchId, taskJobId, viewerId],
  );
  const { turns, loading, historyError, accessDenied, ownerOnly, takesContext } = useStore(thread.store);
  const answering = turns.some((turn) => (turn.delivery === 'sending' && !turn.uploading) || turn.starting);
  useEffect(() => thread.dispose, [thread]);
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
    ownerOnly,
    takesContext,
    reload: thread.reload,
    send: thread.send,
    sendDraft: thread.sendDraft,
    changes: thread.changes,
    observe: (listener: (turns: readonly GameConversationTurn[], accessDenied: boolean) => void) =>
      thread.store.subscribe(({ turns, accessDenied }) => listener(turns, accessDenied)),
  };
}
