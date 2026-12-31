import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { create } from 'zustand';

import { api, ApiError } from '../../lib/api/client';
import { awakeTimeout } from '../../lib/awake';
import { pollWithAccess } from '../../lib/api/poll-access';
import { isTransientAdminError } from '../../routes/admin/AdminError';
import { untilAnswered } from '../../routes/admin/last-answer';
import { codedError } from '../build-chat/composer-errors';
import { keepMessage, readMessage } from '../build-chat/message-draft';
import { needsChatConfirmation } from '../build-chat/useChatConfirmation';
import { readList } from '../../lib/api/read-list';

// The creator's conversation with the Executor, through the API's owner-only proxy of aiur's thread
// (aiur-team/aiur#8034). The thread is one conversation for the whole instance, so it lives in one store that the
// menu's badge and the open thread share.

export type ThreadMedia = { id: string; kind: 'image' | 'audio' | 'video'; mime: string | null; url: string };
export type ThreadMessage = {
  id: string;
  pos?: number | null;
  request_id?: number | null;
  role: 'operator' | 'executor' | 'system';
  text: string;
  attachments: ThreadMedia[];
  created_at?: string | null;
  delivery?: 'queued' | 'delivered' | 'outcome_unknown' | null;
  // A message this device sent that aiur has not listed yet.
  local?: 'sending' | 'sent';
  confirmedAppSend?: boolean;
};
type Page = { messages: ThreadMessage[]; next_after: number; queued: ThreadMessage[]; waiting?: number[] };
export type ThreadContext = { game_id?: string; screen?: string; element?: PointedContext };
// An element the owner pointed at from the chat bar (#2490). The crop goes with the next send as a screenshot.
export type PointedContext = { component: string; label?: string; viewport: string; build: string };
export type Pointed = PointedContext & { route: string; crop?: Blob };
export type ThreadAttachment = {
  upload_id: string;
  kind: 'image' | 'audio' | 'video' | 'screenshot';
  mime_type: string;
};

const PAGE_LIMIT = 100;
export const POLL_MS = 30_000;
/* A live voice call speaks each reply, so it cannot wait that long. */
export const VOICE_POLL_MS = 3_000;
const SEEN_KEY = 'ogm:executor-thread:seen';

type ThreadStore = {
  owner: string | undefined;
  journal: ThreadMessage[];
  queued: ThreadMessage[];
  local: ThreadMessage[];
  // Positions of the owner's messages the Executor still has to answer.
  waiting: number[];
  after: number;
  loaded: boolean;
  open: boolean;
  pointed: Pointed | undefined;
  draft: string;
  voice: boolean;
  setOpen(open: boolean): void;
};

export const useThreadStore = create<ThreadStore>()((set) => ({
  owner: undefined,
  journal: [],
  queued: [],
  local: [],
  waiting: [],
  after: 0,
  loaded: false,
  open: false,
  pointed: undefined,
  draft: '',
  voice: false,
  setOpen: (open) => set({ open }),
}));

export function openThread(): void {
  useThreadStore.getState().setOpen(true);
}

export function closeThread(): void {
  useThreadStore.getState().setOpen(false);
}

// Opens the thread with what the owner pointed at waiting to go with the next message.
export function openThreadPointing(pointed: Pointed): void {
  useThreadStore.setState({ pointed, open: true });
}

export function clearPointed(): void {
  useThreadStore.setState({ pointed: undefined });
}

/** The tab keeps the draft through a reload, such as the one that opens a screen in a new version (#4977). */
const keptDraft = (creatorId: string) => JSON.stringify(['executor', creatorId]);

export function setThreadDraft(creatorId: string, draft: string): void {
  const current = useThreadStore.getState();
  if (!draft && current.owner !== creatorId) return;
  own(creatorId);
  keepMessage(keptDraft(creatorId), draft);
  if (useThreadStore.getState().draft !== draft) useThreadStore.setState({ draft });
}

// Whether this creator may use the thread at all: the API answers 403 for anyone but the instance owner, 503 when
// the instance has no core daemon, and `source: "off"` while aiur is switched off. A 502 is the owner with the daemon
// briefly unreachable, so the thread stays offered. Both name the daemon. Any other 5xx, or a lost connection, says
// nothing about access, so it is asked again until the API answers (#3890).
// Asked once per creator per page load, and again once a missing sign-in is confirmed.
export function useThreadAccess(creatorId: string | undefined, sessionId?: string): boolean {
  const { data } = useQuery({
    queryKey: ['executor-access', creatorId, sessionId],
    enabled: Boolean(creatorId),
    queryFn: () =>
      pollWithAccess(sessionId, '/me/executor/thread', () => readList<{ source?: 'off' }>('/me/executor/thread')).then(
        (thread) => thread?.source !== 'off',
        (error: unknown) => {
          const said = error instanceof ApiError ? (error.body as { error?: unknown } | null)?.error : undefined;
          if (said === 'core_daemon_unavailable') return (error as ApiError).status === 502;
          if (needsChatConfirmation(error) || isTransientAdminError(error)) throw error;
          return false;
        },
      ),
    refetchInterval: untilAnswered,
    staleTime: Infinity,
    gcTime: Infinity,
    retry: false,
  });
  return data === true;
}

// The store holds one creator's thread; another account signed in on this device starts empty.
function own(creatorId: string): void {
  if (useThreadStore.getState().owner !== creatorId)
    useThreadStore.setState({
      owner: creatorId,
      journal: [],
      queued: [],
      local: [],
      waiting: [],
      after: 0,
      loaded: false,
      pointed: undefined,
      draft: readMessage(keptDraft(creatorId)) ?? '',
    });
}

// Reads every page after the last position seen. A page shorter than the limit is the end.
export async function pull(creatorId: string, sessionId?: string): Promise<void> {
  const store = useThreadStore;
  own(creatorId);
  for (;;) {
    const after = store.getState().after;
    const page = await pollWithAccess(sessionId, '/me/executor/thread', () =>
      api<Page>(`/me/executor/thread/messages?after=${after}`),
    );
    if (store.getState().owner !== creatorId) return;
    store.setState((state) => ({
      journal: merge(
        state.journal,
        page.messages.map((item) => ({
          ...item,
          confirmedAppSend: [...state.local, ...state.queued].some((message) => matchesSend(message, item)),
        })),
      ),
      queued: page.queued,
      waiting: page.waiting ?? [],
      local: state.local.filter((message) => !listed(message, page)),
      after: Math.max(state.after, page.next_after),
      loaded: state.loaded || page.messages.length < PAGE_LIMIT || page.next_after <= after,
    }));
    if (page.messages.length < PAGE_LIMIT || page.next_after <= after) break;
  }
}

function merge(current: ThreadMessage[], incoming: ThreadMessage[]): ThreadMessage[] {
  const byId = new Map(current.map((message) => [message.id, message]));
  for (const message of incoming)
    byId.set(message.id, {
      ...message,
      confirmedAppSend: message.confirmedAppSend || byId.get(message.id)?.confirmedAppSend,
    });
  return [...byId.values()].sort((left, right) => (left.pos ?? 0) - (right.pos ?? 0));
}

// A sent message is listed once aiur reports it, queued or delivered, under the request id the send returned.
function listed(message: ThreadMessage, page: Page): boolean {
  return [...page.messages, ...page.queued].some((item) => matchesSend(message, item));
}

function matchesSend(message: ThreadMessage, item: ThreadMessage): boolean {
  if (message.request_id == null || item.role !== 'operator') return false;
  return (
    item.request_id === message.request_id ||
    /* A sent or queued message can be listed in the journal without its request id. */
    (item.request_id == null &&
      (message.local === 'sent' || message.delivery === 'queued') &&
      shownText(item) === message.text)
  );
}

// Polls the thread for the signed-in owner while the tab is awake, and at once when it is opened.
export function useThreadPolling(creatorId: string | undefined, enabled: boolean, sessionId?: string): void {
  const open = useThreadStore((state) => state.open);
  const voice = useThreadStore((state) => state.voice);
  useEffect(() => {
    if (!creatorId || !enabled) return;
    let stopped = false;
    let cancel: (() => void) | undefined;
    const tick = async () => {
      try {
        await pull(creatorId, sessionId);
      } catch (error) {
        const refused = error instanceof ApiError && (error.status === 401 || error.status === 403);
        // The thread can read again once a missing sign-in is confirmed.
        if (refused && !needsChatConfirmation(error)) return;
        // The next tick tries again; the thread keeps what it has.
      }
      if (!stopped) cancel = awakeTimeout(() => void tick(), voice ? VOICE_POLL_MS : POLL_MS);
    };
    void tick();
    return () => {
      stopped = true;
      cancel?.();
    };
  }, [creatorId, enabled, open, sessionId, voice]);
}

// What the thread shows: aiur's journal in order, then operator messages still queued for a session, then this
// device's sends aiur has not listed yet.
export function threadMessages(state: Pick<ThreadStore, 'journal' | 'queued' | 'local'>): ThreadMessage[] {
  const delivered = new Set(state.journal.map((message) => message.request_id).filter((id) => id != null));
  const queued = state.queued.filter((message) => message.request_id == null || !delivered.has(message.request_id));
  const pending = new Set(queued.map((message) => message.request_id));
  const local = state.local.filter(
    (message) => message.request_id == null || (!delivered.has(message.request_id) && !pending.has(message.request_id)),
  );
  return [...state.journal, ...queued, ...local].filter((message) => !isHarnessTurn(message));
}

// Harness injections are journalled as operator turns by older daemons. Never render their payloads or attachments.
function isHarnessTurn(message: ThreadMessage): boolean {
  if (message.role === 'system') return true;
  if (
    message.role !== 'operator' ||
    message.local ||
    message.confirmedAppSend ||
    message.request_id != null ||
    /\n*\[Sent from Open Game Maker: [^\]\n]*\]\s*$/u.test(message.text)
  )
    return false;
  return /^\s*<(?:task-notification|system-reminder|command-[\w-]+|local-command-[\w-]+|tool-result|hook-output)(?:\s|>)/iu.test(
    message.text,
  );
}

function seenKey(creatorId: string): string {
  return `${SEEN_KEY}:${creatorId}`;
}

function readSeen(creatorId: string): number | null {
  try {
    const raw = localStorage.getItem(seenKey(creatorId));
    return raw === null ? null : Number(raw) || 0;
  } catch {
    return null;
  }
}

export function markSeen(creatorId: string, pos: number): void {
  try {
    if ((readSeen(creatorId) ?? -1) < pos) localStorage.setItem(seenKey(creatorId), String(pos));
  } catch {
    // Private mode: the badge resets with the page.
  }
}

function latestExecutorPos(journal: ThreadMessage[]): number {
  return journal.reduce(
    (latest, message) => (message.role === 'executor' ? Math.max(latest, message.pos ?? 0) : latest),
    0,
  );
}

// Executor replies the owner has not opened the thread to see. A device's first load counts nothing: the history
// before it is not news. While the thread is open everything is seen.
export function useUnreadReplies(creatorId: string | undefined): number {
  const { journal, loaded, open, owner } = useThreadStore();
  const latest = latestExecutorPos(journal);
  const ready = creatorId !== undefined && loaded && owner === creatorId;
  useEffect(() => {
    if (!ready) return;
    if (open || readSeen(creatorId) === null) markSeen(creatorId, latest);
  }, [creatorId, latest, open, ready]);
  if (!ready || open) return 0;
  const seen = readSeen(creatorId) ?? latest;
  return journal.filter((message) => message.role === 'executor' && (message.pos ?? 0) > seen).length;
}

export async function uploadThreadFile(file: File, type: string): Promise<{ upload_id: string }> {
  return api<{ upload_id: string }>('/me/executor/thread/uploads', {
    method: 'POST',
    headers: { 'content-type': type, 'x-file-name': encodeURIComponent(file.name) },
    body: file,
  });
}

// Sends one message. The id is per message, so a retry of a lost response is the same message to aiur.
export async function sendThreadMessage(
  creatorId: string,
  text: string,
  context: ThreadContext,
  attachments: ThreadAttachment[],
  clientRequestId: string = crypto.randomUUID(),
): Promise<ThreadMessage> {
  const local: ThreadMessage = {
    id: `local-${clientRequestId}`,
    role: 'operator',
    text,
    attachments: [],
    created_at: new Date().toISOString(),
    local: 'sending',
  };
  own(creatorId);
  useThreadStore.setState((state) => ({ local: [...state.local, local] }));
  try {
    const { message } = await api<{ message: ThreadMessage }>('/me/executor/thread/messages', {
      method: 'POST',
      json: {
        text,
        client_request_id: clientRequestId,
        context,
        ...(attachments.length > 0 ? { attachments } : {}),
      },
    });
    if (message.delivery === 'outcome_unknown') {
      void pull(creatorId).catch(() => undefined);
      throw codedError('executor_delivery_unknown', 'The Executor did not confirm delivery.');
    }
    useThreadStore.setState((state) => ({
      local: state.local.map((item) =>
        item.id === local.id
          ? { ...item, request_id: message.request_id, delivery: message.delivery, local: 'sent' }
          : item,
      ),
    }));
    void pull(creatorId).catch(() => undefined);
    return message;
  } catch (error) {
    useThreadStore.setState((state) => ({ local: state.local.filter((item) => item.id !== local.id) }));
    throw error;
  }
}

// The note a send carries about where the creator was is for the Executor; the thread shows only what they wrote.
export function shownText(message: ThreadMessage): string {
  return message.role === 'operator'
    ? message.text.replace(/\n*\[Sent from Open Game Maker: [^\]\n]*\]\s*$/u, '')
    : message.text;
}
