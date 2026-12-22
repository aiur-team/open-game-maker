type TranscriptEvent = { body: string; role?: string; timestamp?: string };

export function ticketReplies(events: TranscriptEvent[]) {
  return [...events]
    .reverse()
    .filter((event) => event.role === 'assistant' && event.body.trim())
    .map((event) => ({ text: event.body, ...(event.timestamp ? { at: event.timestamp } : {}) }));
}
