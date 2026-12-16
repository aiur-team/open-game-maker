import { poke, whileAwake } from '../../lib/awake';
import { apiUrl } from '../../lib/api/origin';
import type { BuildChatMessage } from '@ogm/contracts';

export type StreamedChatMessage = Omit<BuildChatMessage, 'id' | 'kind'> & {
  id: string;
  kind: string;
  optimistic?: boolean;
  awaitingAdmission?: boolean;
};

type EventSourceFactory = (url: string) => EventSource;

export function reduceMessages(messages: StreamedChatMessage[], incoming: StreamedChatMessage): StreamedChatMessage[] {
  return reconcileMessages(messages, incoming, 'id');
}

export function reduceMessagesInArrivalOrder(
  messages: StreamedChatMessage[],
  incoming: StreamedChatMessage,
): StreamedChatMessage[] {
  return reconcileMessages(messages, incoming, 'arrival');
}

function reconcileMessages(
  messages: StreamedChatMessage[],
  incoming: StreamedChatMessage,
  order: 'id' | 'arrival',
): StreamedChatMessage[] {
  if (
    incoming.optimistic &&
    incoming.awaitingAdmission &&
    messages.some((row) => row.id !== incoming.id && matchesOptimistic(incoming, row))
  )
    return messages.filter((message) => message.id !== incoming.id);
  const next = messages.filter((message) => {
    if (message.id === incoming.id) return order === 'arrival';
    return incoming.optimistic || !matchesOptimistic(message, incoming);
  });
  const index = order === 'arrival' ? next.findIndex((message) => message.id === incoming.id) : -1;
  if (index === -1) next.push(incoming);
  else next[index] = incoming;
  return order === 'arrival' ? next : next.sort((left, right) => left.id.localeCompare(right.id));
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
        if (Number.isSafeInteger(sequence) && sequence >= 0) since = Math.max(since, sequence);
        const live = replayBoundary !== undefined && sequence > replayBoundary;
        if (live) poke();
        onMessage(parsed, since, live);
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
