import type { CommandReviewEntry } from '@ogm/contracts';

type TranscriptEvent = { body: string; role?: string; timestamp?: string };

export function ticketReplies(events: TranscriptEvent[]) {
  return [...events]
    .reverse()
    .filter((event) => event.role === 'assistant' && event.body.trim())
    .map((event) => ({ text: event.body, ...(event.timestamp ? { at: event.timestamp } : {}) }));
}

/** What the creator wrote with one pick; a review with other votes keeps its full text beside the decision row. */
export function pickNotes({ likes, dislikes, notes }: CommandReviewEntry): string | undefined {
  if (likes.length !== 1 || dislikes.length) return undefined;
  return [likes[0]!.note, notes].filter(Boolean).join('\n');
}

/** Marks a message as the creator's answer to one decision, so the chat can show it as a decision row. */
export function creatorDecision(id: string, notes: string | undefined) {
  return { actor: 'creator' as const, decision: { id, notes } };
}
