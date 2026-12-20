import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { AgreedScope, ScopeChoices } from '@ogm/contracts';

import { reduceMessagesInArrivalOrder, type StreamedChatMessage } from '../build-chat/stream';
import { latestWins } from './latest-wins';
import { scopeTurn, type ScopeTurn } from './scope-transcript';
import { describeScopeFailure, isDraftFinished, isTransient } from './scope-errors';
import { scopeTransport, type ScopeTransport } from './transport';
import { awakeInterval } from '../../lib/awake';

export type { ScopeTurn } from './scope-transcript';
export type ScopeStatus = 'connecting' | 'open' | 'agreed' | 'unavailable' | 'error' | 'reauthenticate';

/**
 * Waits between attempts to create the scope session. Retry a transient refusal while the conversation is connecting.
 */
export const CREATE_RETRY_DELAYS_MS = [2_000, 5_000, 10_000, 20_000] as const;

export function useScopeSession(gameId: string, choices: ScopeChoices, transport: ScopeTransport = scopeTransport) {
  const [sessionId, setSessionId] = useState<string>();
  const [jobId, setJobId] = useState<string>();
  const [scope, setScope] = useState<AgreedScope>();
  const [frozen, setFrozen] = useState(false);
  const [messages, setMessages] = useState<StreamedChatMessage[]>([]);
  const [status, setStatus] = useState<ScopeStatus>('connecting');
  const [serverThinking, setServerThinking] = useState(false);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  // What the creator says before the draft opens (or after it was lost) waits here and goes out once a draft is open.
  const [queued, setQueued] = useState<ScopeTurn[]>([]);
  const [queueError, setQueueError] = useState('');
  const queuedCount = useRef(0);
  const flushing = useRef(false);
  const retainDraft = useRef(false);
  const refreshRef = useRef<() => Promise<void>>(async () => undefined);
  const choicesKey = JSON.stringify(choices);
  const addMessage = useCallback(
    (message: StreamedChatMessage) => setMessages((existing) => reduceMessagesInArrivalOrder(existing, message)),
    [],
  );
  const removeMessage = useCallback(
    (id: string) => setMessages((existing) => existing.filter((message) => message.id !== id)),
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
    let stopStream: (() => void) | undefined;
    let stopPoll: (() => void) | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let sessionIdForCleanup: string | undefined;
    let streamVersion = 0;

    const refresh = latestWins(async () => {
      const readVersion = streamVersion;
      const session = await transport.getSession(gameId, sessionIdForCleanup!);
      if (!current || readVersion !== streamVersion) return;
      setServerThinking(Boolean(session.thinking));
      if (session.attached || session.status === 'promoted') setFrozen(true);
      if ((session.status === 'agreed' || session.status === 'promoted') && session.scope) {
        const next = session.scope;
        setScope((existing) => (sameScope(existing, next) ? existing : next));
        setStatus('agreed');
        setError('');
      } else if (session.status === 'abandoned') {
        setStatus('error');
        setError('This scope conversation was closed.');
      } else {
        setScope(undefined);
        setStatus('open');
        setError('');
      }
    });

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
    const read = () => refresh().catch(pollFailed);
    refreshRef.current = read;
    const reread = () => void read();
    // StrictMode tears down its first effect before this microtask; avoid creating a draft for that probe.
    void Promise.resolve().then(() => {
      if (current) return create(0);
    });

    function opened({ sessionId: createdSessionId, jobId: createdJobId }: { sessionId: string; jobId: string }) {
      if (!current) {
        void transport.abandonSession(gameId, createdSessionId).catch(() => undefined);
        return;
      }
      sessionIdForCleanup = createdSessionId;
      setSessionId(createdSessionId);
      setJobId(createdJobId);
      setStatus('open');
      stopStream = transport.subscribe(createdJobId, (message) => {
        if (!current) return;
        streamVersion += 1;
        setServerThinking(true);
        addMessage(message);
        reread();
      });
      reread();
      stopPoll = awakeInterval(reread, 30_000);
    }

    function handleError(cause: unknown) {
      if (!current) return;
      const failure = describeScopeFailure(cause);
      setStatus(failure.status);
      setError(failure.error);
    }

    return () => {
      current = false;
      refreshRef.current = async () => undefined;
      clearTimeout(retry);
      stopPoll?.();
      stopStream?.();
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
      if (frozen) throw new Error('The plan has been saved. Continue with Make the plan.');
      if (!jobId || queueError || status === 'unavailable' || status === 'error') return queue([text]);
      try {
        const posted = await (attachments
          ? transport.postText(jobId, text, attachments)
          : transport.postText(jobId, text));
        addMessage(posted);
        return posted;
      } catch (cause) {
        if (isDraftFinished(cause)) setFrozen(true);
        throw cause;
      }
    },
    [addMessage, frozen, jobId, queue, queueError, status, transport],
  );

  useEffect(() => {
    const next = queued[0];
    if (frozen || !jobId || queueError || (status !== 'open' && status !== 'agreed') || !next || flushing.current)
      return;
    flushing.current = true;
    transport
      .postText(jobId, next.text)
      .then((message) => {
        flushing.current = false;
        addMessage(message);
        setQueued((existing) => existing.filter(({ id }) => id !== next.id));
      })
      .catch(() => {
        flushing.current = false;
        setQueueError('Your message could not be sent. Try again to keep talking.');
      });
  }, [addMessage, frozen, jobId, queued, queueError, status, transport]);

  // Keep stream order when multiple messages share a timestamp.
  const orderedMessages = useMemo(
    () => [...messages].sort((first, second) => Date.parse(first.at) - Date.parse(second.at)),
    [messages],
  );
  const transcript = useMemo(() => orderedMessages.flatMap(scopeTurn), [orderedMessages]);
  const lastActor = orderedMessages.filter((message) => message.actor !== 'system').at(-1)?.actor;
  const thinking =
    !frozen &&
    !queueError &&
    (status === 'connecting' ||
      ((status === 'open' || status === 'agreed') &&
        (serverThinking || queued.length > 0 || lastActor === 'creator' || (status === 'open' && !lastActor))));

  // A new draft carries the creator's messages and agreed choices forward as text.
  const tryAgain = useCallback(() => {
    retainDraft.current = false;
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
    setFrozen(false);
    setMessages([]);
    setQueued((existing) => [
      ...said.map((text) => ({ id: `queued-${(queuedCount.current += 1)}`, who: 'you' as const, text })),
      ...existing,
    ]);
    setStatus('connecting');
    setError('');
    setQueueError('');
    setAttempt((current) => current + 1);
  }, [transcript]);

  return {
    sessionId,
    jobId,
    scope,
    frozen,
    turns: [...transcript, ...queued],
    messages,
    status: queueError ? ('error' as const) : status,
    thinking,
    error: queueError || error,
    send,
    addMessage,
    removeMessage,
    confirmQuickReply,
    retain,
    refresh: () => refreshRef.current(),
    tryAgain,
  };
}

function sameScope(existing: AgreedScope | undefined, next: AgreedScope): boolean {
  return existing?.session_id === next.session_id && existing.revision === next.revision;
}
