import { createContext, useContext } from 'react';
import type { ReviewCardDraft } from './review-card-model';

/** Half-made reviews by request: "Show in chat" takes one from the list to the task's window, and closing that back. */
export const ReviewDrafts = createContext<Map<string, ReviewCardDraft> | undefined>(undefined);

/** `earlier` is the key the request had before its decision was known, so that what was chosen by then stays. */
export function useSharedReviewDraft(key: string | undefined, earlier?: string) {
  const drafts = useContext(ReviewDrafts);
  if (!drafts || !key) return {};
  return {
    initialDraft: drafts.get(key) ?? (earlier ? drafts.get(earlier) : undefined),
    onDraftChange: (draft: ReviewCardDraft) => void drafts.set(key, draft),
  };
}
