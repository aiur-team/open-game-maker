import { useEffect, useRef, useState } from 'react';
import { queryClient } from '../../app/query';
import { api } from '../../lib/api/client';
import { gameJobsQueryKey } from './jobs';
import { reduceMessages, subscribeChat, type StreamedChatMessage } from './stream';

export function useBuildChatMessages(
  streamId: string | undefined,
  onMessages: ((jobId: string, messages: StreamedChatMessage[]) => void) | undefined,
  scopedGameId: string | undefined,
) {
  const [messages, setMessages] = useState<StreamedChatMessage[]>([]);
  // The editor's chat can move to another task before the answer comes; that task owes none.
  const [awaited, setAwaited] = useState<{ job: string; reply: string }>();
  const since = useRef(0);
  useEffect(() => {
    if (streamId === undefined) return;
    since.current = 0;
    return subscribeChat(streamId, since.current, (message, sequence) => {
      since.current = Math.max(since.current, sequence);
      setMessages((current) => reduceMessages(current, message));
    });
  }, [streamId]);
  useEffect(() => {
    if (streamId !== undefined) onMessages?.(streamId, messages);
  }, [streamId, messages, onMessages]);
  const addMessage = (message: StreamedChatMessage) => {
    if (message.answering) setAwaited({ job: message.job_id, reply: message.answering });
    setMessages((current) => reduceMessages(current, message));
  };
  const removeMessage = (messageId: string) => {
    setMessages((current) => current.filter(({ id }) => id !== messageId));
    if (scopedGameId) void queryClient.invalidateQueries({ queryKey: gameJobsQueryKey(scopedGameId) });
  };
  const thinking =
    awaited !== undefined && awaited.job === streamId && !messages.some(({ id }) => id === awaited.reply);
  return { messages, thinking, addMessage, removeMessage };
}

/** For this long, the same message counts as the one that got no answer. */
const SAME_MESSAGE_MS = 10 * 60_000;
type Attempt = { key: string; at: number };
const unsent = new Map<string, Attempt>();
/* The box keeps the words through a reload, so their key stays with them: sent again, it is still one message. */
const keptKey = (message: string) => `ogm-message-key:${message}`;

function attemptFor(message: string): Attempt {
  let before = unsent.get(message);
  try {
    before ??= (JSON.parse(sessionStorage.getItem(keptKey(message)) ?? 'null') as Attempt | null) ?? undefined;
  } catch {
    /* Without storage the key lives as long as the page. */
  }
  const attempt =
    before && Date.now() - before.at < SAME_MESSAGE_MS ? before : { key: crypto.randomUUID(), at: Date.now() };
  unsent.set(message, attempt);
  try {
    sessionStorage.setItem(keptKey(message), JSON.stringify(attempt));
  } catch {
    /* As above. */
  }
  return attempt;
}

function answered(message: string, attempt: Attempt): void {
  if (unsent.get(message) !== attempt) return;
  unsent.delete(message);
  try {
    sessionStorage.removeItem(keptKey(message));
  } catch {
    /* As above. */
  }
}

/** A message whose answer got lost may be stored. Sent again it has the same key, so it stays one message (#3890). */
export async function postChatText(
  jobId: string,
  text: string,
  attachments?: string[],
  spoken?: true,
): Promise<StreamedChatMessage> {
  const message = JSON.stringify([jobId, text, attachments]);
  const attempt = attemptFor(message);
  const sent = await api<StreamedChatMessage>(`/jobs/${encodeURIComponent(jobId)}/chat`, {
    method: 'POST',
    headers: { 'idempotency-key': attempt.key },
    json: { ...(text ? { text } : {}), ...(attachments ? { attachments } : {}), ...(spoken ? { spoken } : {}) },
  });
  answered(message, attempt);
  return sent;
}
