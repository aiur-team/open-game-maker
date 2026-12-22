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

export async function postChatText(jobId: string, text: string, attachments?: string[]): Promise<StreamedChatMessage> {
  return api<StreamedChatMessage>(`/jobs/${encodeURIComponent(jobId)}/chat`, {
    method: 'POST',
    json: { ...(text ? { text } : {}), ...(attachments ? { attachments } : {}) },
  });
}
