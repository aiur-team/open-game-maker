import { poke, whileAwake } from '../../lib/awake';
import { apiUrl } from '../../lib/api/origin';
import type { BuildChatMessage } from '@ogm/contracts';

export type StreamedChatMessage = Omit<BuildChatMessage, 'id' | 'kind'> & {
  id: string;
  kind: string;
  optimistic?: boolean;
  /** The stream's number for this row. A row without one is not confirmed yet. */
  sequence?: number;
  awaitingAdmission?: boolean;
  /** The API is answering this message: the id its reply will have in the same chat. */
  answering?: string;
};

type EventSourceFactory = (url: string) => EventSource;

/**
 * Rows stand in the order they were sent: by the stream's number, then those still waiting for one. A row sent again is
 * one row and keeps its first number. Every place that shows this chat takes its order from here.
 */
export function reduceMessages(messages: StreamedChatMessage[], incoming: StreamedChatMessage): StreamedChatMessage[] {
  if (
    incoming.optimistic &&
    incoming.awaitingAdmission &&
    messages.some((row) => row.id !== incoming.id && matchesOptimistic(incoming, row))
  )
    return messages.filter((message) => message.id !== incoming.id);
  const next = messages.filter((message) => {
    if (message.id === incoming.id) return true;
    return incoming.optimistic || !matchesOptimistic(message, incoming);
  });
  const index = next.findIndex((message) => message.id === incoming.id);
  if (index === -1) next.push(incoming);
  else {
    const sequence = next[index]!.sequence ?? incoming.sequence;
    next[index] = sequence === undefined ? incoming : { ...incoming, sequence };
  }
  return inSendOrder(next);
}

/**
 * A command is numbered anew each time it changes, so a chat read after that brings it late. Its time places it instead.
 */
function inSendOrder(rows: StreamedChatMessage[]): StreamedChatMessage[] {
  const numbered = rows.filter((row) => row.sequence !== undefined).sort((a, b) => a.sequence! - b.sequence!);
  const ordered = numbered.filter((row) => !row.command);
  for (const card of numbered.filter((row) => row.command)) {
    const next = ordered.findIndex((row) => Date.parse(row.at) > Date.parse(card.at));
    ordered.splice(next === -1 ? ordered.length : next, 0, card);
  }
  return [...ordered, ...rows.filter((row) => row.sequence === undefined)];
}

export function chatStreamUrl(jobId: string, since: number): string {
  return apiUrl(`/api/v1/jobs/${encodeURIComponent(jobId)}/chat?since=${since}`);
}

export function subscribeChat(
  jobId: string,
  initialSince: number,
  onMessage: (message: StreamedChatMessage, sequence: number, live: boolean) => void,
  makeEventSource: EventSourceFactory = (url) => new EventSource(url, { withCredentials: true }),
): () => void {
  let since = initialSince;
  let source: EventSource | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let retryAttempt = 0;
  let stopped = false;
  let replayBoundary: number | undefined;

  const open = () => {
    if (stopped) return;
    const current = makeEventSource(chatStreamUrl(jobId, since));
    source = current;
    current.onopen = () => {
      retryAttempt = 0;
    };
    current.addEventListener('replay-boundary', (event) => {
      const boundary = Number((event as MessageEvent<string>).data);
      if (replayBoundary === undefined && Number.isSafeInteger(boundary) && boundary >= 0) replayBoundary = boundary;
    });
    current.addEventListener('message', (event) => {
      if (stopped) return;
      const message = event as MessageEvent<string>;
      try {
        const parsed = JSON.parse(message.data) as StreamedChatMessage;
        const sequence = Number(message.lastEventId);
        const numbered = message.lastEventId !== '' && Number.isSafeInteger(sequence) && sequence >= 0;
        if (numbered) since = Math.max(since, sequence);
        const live = replayBoundary !== undefined && sequence > replayBoundary;
        if (live) poke();
        onMessage(numbered ? { ...parsed, sequence } : parsed, since, live);
      } catch {
        // A malformed row is isolated to this event; the next valid row can still advance the chat.
      }
    });
    current.onerror = () => {
      if (stopped || source !== current) return;
      current.close();
      source = undefined;
      const delay = Math.min(1_000 * 2 ** retryAttempt, 30_000);
      retryAttempt += 1;
      retry = setTimeout(open, delay);
    };
  };

  /* An idle tab disconnects; the chat resumes after the last row seen when it wakes. */
  const stop = whileAwake(() => {
    open();
    return () => {
      clearTimeout(retry);
      source?.close();
      source = undefined;
    };
  });
  return () => {
    stopped = true;
    stop();
  };
}

function matchesOptimistic(left: StreamedChatMessage, right: StreamedChatMessage): boolean {
  if (!left.optimistic || right.actor !== 'creator' || left.actor !== right.actor) return false;
  if (left.awaitingAdmission)
    return left.job_id === right.job_id && (left.text === right.text || left.text?.slice(0, 4000) === right.text);
  if (left.text !== right.text) return false;
  const delta = Date.parse(right.at) - Date.parse(left.at);
  return Math.abs(delta) <= 5_000;
}
