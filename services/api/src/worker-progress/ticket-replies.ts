import { createHash } from 'node:crypto';

type TranscriptEvent = { body: string; turn_id: string | null; role?: string; timestamp?: string };

// Only identified assistant transcript entries are eligible for optional narration.
export function ticketReplies(events: TranscriptEvent[]) {
  return [...events]
    .reverse()
    .filter((event) => event.role === 'assistant' && event.body.trim())
    .map((event) => ({
      text: event.body,
      ...(event.timestamp ? { at: event.timestamp } : {}),
      ...(event.turn_id && event.timestamp
        ? {
            narrationId: createHash('sha256')
              .update(JSON.stringify([event.turn_id, event.timestamp, event.body]))
              .digest('hex'),
          }
        : {}),
    }));
}
