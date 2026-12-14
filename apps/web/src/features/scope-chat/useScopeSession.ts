import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { AgreedScope, ChatCommand, ScopeChoices } from '@ogm/contracts';

import { ApiError } from '../../lib/api/client';
import { reduceMessagesInArrivalOrder, type StreamedChatMessage } from '../build-chat/stream';
import { createReplyReader } from '../voice-preferences/reply-reader';
import { scopeTransport, type ScopeTransport } from './transport';

export type ScopeTurn = {
  id: string;
  who: 'you' | 'builder';
  text: string;
  quickReply?: { jobId: string; command: ChatCommand };
};
export type ScopeStatus = 'connecting' | 'open' | 'agreed' | 'unavailable' | 'error' | 'reauthenticate';

/**
 * Waits between attempts to create the scope session. Creating it waits on the shared aiur daemon, which can stall for
 * a minute under host load (2026-12-09: three attempts on Kevin's phone failed this way), so a transient refusal is
 * retried while the screen still says Connecting.
 */
export const CREATE_RETRY_DELAYS_MS = [2_000, 5_000, 10_000, 20_000] as const;

/** A failure that a later attempt can fix: the API's own retryable refusal, a proxy timeout, or a dropped request. */
export function isTransient(cause: unknown): boolean {
  if (!(cause instanceof ApiError)) return cause instanceof TypeError;
  return cause.status === 429 || cause.status === 502 || cause.status === 504 || isDraftScopeUnavailable(cause);
}

function isDraftScopeUnavailable(cause: ApiError): boolean {
  return (
    cause.status === 503 &&
    Boolean(cause.body) &&
    typeof cause.body === 'object' &&
    (cause.body as { error?: unknown }).error === 'draft_scope_unavailable'
  );
}

export function useScopeSession(gameId: string, choices: ScopeChoices, transport: ScopeTransport = scopeTransport) {
  const [sessionId, setSessionId] = useState<string>();
  const [jobId, setJobId] = useState<string>();
  const [scope, setScope] = useState<AgreedScope>();
  const [messages, setMessages] = useState<StreamedChatMessage[]>([]);
  const [status, setStatus] = useState<ScopeStatus>('connecting');
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  // What the creator says before the draft opens (or after it was lost) waits here and goes out once a draft is open.
  const [queued, setQueued] = useState<ScopeTurn[]>([]);
  const queuedCount = useRef(0);
  const flushing = useRef(false);
  const latestScope = useRef<string | undefined>(undefined);
  const retainDraft = useRef(false);
  const choicesKey = JSON.stringify(choices);
  const addMessage = useCallback(
    (message: StreamedChatMessage) => setMessages((existing) => reduceMessagesInArrivalOrder(existing, message)),
    [],
  );
  const confirmQuickReply = useCallback((replyJobId: string, id: string, optionId: string) => {
    setMessages((existing) =>
      existing.map((message) =>
        message.job_id === replyJobId && message.id === id && message.command?.status === 'open'
          ? { ...message, command: { ...message.command, status: 'answered', option_id: optionId } }
          : message,
      ),
    );
  }, []);

  useEffect(() => {
    let current = true;
    const reader = createReplyReader(0);
    let refreshing = false;
    let stopStream: (() => void) | undefined;
    let poll: ReturnType<typeof setInterval> | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let sessionIdForCleanup: string | undefined;

    const refresh = async (id: string) => {
      if (refreshing) return;
      refreshing = true;
      try {
        const session = await transport.getSession(gameId, id);
        if (!current) return;
        if ((session.status === 'agreed' || session.status === 'promoted') && session.scope) {
          const next = JSON.stringify(session.scope);
          if (latestScope.current === next) return;
          latestScope.current = next;
          setScope(session.scope);
          setStatus('agreed');
          setError('');
        } else if (session.status === 'abandoned') {
          setStatus('error');
          setError('This scope conversation was closed.');
        } else {
          setStatus('open');
          setError('');
        }
      } finally {
        refreshing = false;
      }
    };

    const create = (retries: number) =>
      transport
        .createSession(gameId, JSON.parse(choicesKey) as ScopeChoices)
        .then(opened, (cause: unknown) => {
          if (!current) return;
          const delay = CREATE_RETRY_DELAYS_MS[retries];
          if (delay !== undefined && isTransient(cause)) retry = setTimeout(() => void create(retries + 1), delay);
          else handleError(cause);
        })
        .catch(handleError);
    // A poll that fails for a moment (a proxy timeout, Safari pausing fetches) must not take the conversation away.
    const pollFailed = (cause: unknown) => {
      if (!isTransient(cause)) handleError(cause);
    };
    void create(0);

    function opened({ sessionId: createdSessionId, jobId: createdJobId }: { sessionId: string; jobId: string }) {
      if (!current) {
        void transport.abandonSession(gameId, createdSessionId).catch(() => undefined);
        return;
      }
      sessionIdForCleanup = createdSessionId;
      setSessionId(createdSessionId);
      setJobId(createdJobId);
      setStatus('open');
      stopStream = transport.subscribe(createdJobId, (message, live) => {
        if (current) {
          if (live) reader.push(message);
          addMessage(message);
        }
      });
      void refresh(createdSessionId).catch(pollFailed);
      poll = setInterval(() => void refresh(createdSessionId).catch(pollFailed), 2_000);
    }

    function handleError(cause: unknown) {
      if (!current) return;
      if (
        cause instanceof ApiError &&
        cause.status === 401 &&
        cause.body &&
        typeof cause.body === 'object' &&
        'error' in cause.body &&
        cause.body.error === 'fresh_sign_in_required'
      ) {
        setStatus('reauthenticate');
        return;
      }
      if (
        cause instanceof ApiError &&
        cause.status === 402 &&
        cause.body &&
        typeof cause.body === 'object' &&
        'window' in cause.body &&
        cause.body.window === 'week' &&
        'resetsAt' in cause.body &&
        typeof cause.body.resetsAt === 'string'
      ) {
        setStatus('unavailable');
        setError(
          `The interim new-game limit is exhausted. The limit resets ${new Date(cause.body.resetsAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}.`,
        );
      } else if (
        isTransient(cause) ||
        (cause instanceof ApiError && (cause.status === 402 || cause.status === 404 || cause.status === 503))
      ) {
        setStatus('unavailable');
        setError('The builder is unavailable right now. Try again later.');
      } else {
        setStatus('error');
        setError('The builder lost the conversation. Try again.');
      }
    }

    return () => {
      current = false;
      clearTimeout(retry);
      clearInterval(poll);
      stopStream?.();
      reader.dispose();
      if (sessionIdForCleanup && !retainDraft.current) {
        void transport.abandonSession(gameId, sessionIdForCleanup).catch(() => undefined);
      }
    };
  }, [addMessage, attempt, choicesKey, gameId, transport]);
  const retain = useCallback(() => {
    retainDraft.current = true;
  }, []);

  const queue = useCallback((texts: string[]) => {
    if (texts.length === 0) return;
    setQueued((existing) => [
      ...existing,
      ...texts.map((text) => ({ id: `queued-${(queuedCount.current += 1)}`, who: 'you' as const, text })),
    ]);
  }, []);

  const send = useCallback(
    async (text: string, attachments?: string[]) => {
      if (!jobId || status === 'unavailable' || status === 'error') return queue([text]);
      addMessage(await (attachments ? transport.postText(jobId, text, attachments) : transport.postText(jobId, text)));
    },
    [addMessage, jobId, queue, status, transport],
  );

  useEffect(() => {
    const next = queued[0];
    if (!jobId || (status !== 'open' && status !== 'agreed') || !next || flushing.current) return;
    flushing.current = true;
    transport
      .postText(jobId, next.text)
      .then((message) => {
        addMessage(message);
        setQueued((existing) => existing.filter(({ id }) => id !== next.id));
      })
      .catch(() => undefined)
      .finally(() => {
        flushing.current = false;
      });
  }, [addMessage, jobId, queued, status, transport]);

  // Keep stream order when multiple messages share a timestamp.
  const orderedMessages = useMemo(
    () => [...messages].sort((first, second) => Date.parse(first.at) - Date.parse(second.at)),
    [messages],
  );
  const transcript = useMemo(
    () =>
      orderedMessages.flatMap<ScopeTurn>(({ id, actor, text, job_id: replyJobId, command }) => {
        if (actor === 'system') return [];
        // Single text choices can be answered in the interview. Media and multi-pick reviews need their review surface.
        if (
          actor === 'agent' &&
          command &&
          command.choice_kind !== 'media' &&
          command.pick !== 'many' &&
          command.options.length > 0 &&
          command.options.every((option) => !option.media_id && !option.playable)
        ) {
          return [{ id, who: 'builder', text: command.question, quickReply: { jobId: replyJobId, command } }];
        }
        return text ? [{ id, who: actor === 'creator' ? 'you' : 'builder', text }] : [];
      }),
    [orderedMessages],
  );

  // A new draft carries the creator's messages and agreed choices forward as text.
  const tryAgain = useCallback(() => {
    const said = transcript.flatMap(({ who, text, quickReply }) => {
      if (who === 'you') return [text];
      const command = quickReply?.command;
      if (command?.status !== 'answered') return [];
      const option = command.options.find(({ id }) => id === command.option_id);
      return option ? [`My answer to “${command.question}” was “${option.label}”.`] : [];
    });
    setSessionId(undefined);
    setJobId(undefined);
    setScope(undefined);
    setMessages([]);
    setQueued((existing) => [
      ...said.map((text) => ({ id: `queued-${(queuedCount.current += 1)}`, who: 'you' as const, text })),
      ...existing,
    ]);
    latestScope.current = undefined;
    setStatus('connecting');
    setError('');
    setAttempt((current) => current + 1);
  }, [transcript]);

  return {
    sessionId,
    jobId,
    scope,
    turns: [...transcript, ...queued],
    messages,
    status,
    error,
    send,
    addMessage,
    confirmQuickReply,
    retain,
    tryAgain,
  };
}
