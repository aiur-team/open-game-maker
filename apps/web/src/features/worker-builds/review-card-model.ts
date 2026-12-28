import type { ReactNode } from 'react';
import type { VoiceTarget } from '@ogm/contracts';
import type { ReviewVerdict } from '../../components/glass/GlassReviewCard';

export type ReviewCardItem = {
  id: string;
  label: string;
  image?: string;
  video?: string;
  audio?: string;
  audioClips?: string[];
  playable?: ReactNode;
  original?: boolean;
  group?: string;
  detail?: ReactNode;
};

export type ReviewCardDraft = {
  votes: Record<string, ReviewVerdict>;
  notes: Record<string, string>;
  note: string;
  again: boolean;
};

export type ReviewCardProps = {
  title: string;
  round?: number;
  pick?: 'one' | 'many';
  items: ReviewCardItem[];
  answer?: ReviewCardDraft;
  outcome?: ReviewVerdict;
  onSubmit?(draft: ReviewCardDraft, advance?: boolean): Promise<void> | void;
  collapsed?: boolean;
  onToggleCollapsed?(): void;
  pendingCount?: number;
  actions?: ReactNode;
  onReply?(itemId?: string): void;
  disabled?: boolean;
  /** A previously recorded answer can be retried but its contents cannot be changed. */
  draftLocked?: boolean;
  initialDraft?: Partial<ReviewCardDraft>;
  onDraftChange?(draft: ReviewCardDraft): void;
  dictationTarget?: VoiceTarget;
  playUrl?: string;
  onPlay?(): void;
  children?: ReactNode;
  /** The build while it plays in the card: it stands with the options, above the note. */
  playing?: ReactNode;
  playControl?: ReactNode;
  advanceLabel?: string;
  version?: number;
  error?: string;
};

export function initialReviewDraft(initial?: Partial<ReviewCardDraft>): ReviewCardDraft {
  return { votes: {}, notes: {}, note: '', again: false, ...initial };
}

export function reviewDraftReady(draft: ReviewCardDraft): boolean {
  return (
    Object.keys(draft.votes).length > 0 || !!draft.note.trim() || Object.values(draft.notes).some((note) => note.trim())
  );
}

export function reviewOutcome(draft: ReviewCardDraft): ReviewVerdict | undefined {
  const votes = Object.values(draft.votes);
  if (votes.includes('changes')) return 'changes';
  if (votes.includes('up')) return 'up';
  if (votes.includes('down')) return 'down';
  return undefined;
}

export const letter = (index: number) => String.fromCharCode(65 + index);

/** An open request's pill, the same words on its card and in every list. */
export const roundLabel = (round?: number) => (round ? `Round ${round}` : 'Needs you');

export function chooseReviewVote(
  votes: ReviewCardDraft['votes'],
  id: string,
  vote: ReviewVerdict,
  pick: ReviewCardProps['pick'],
) {
  const next = { ...votes };
  if (next[id] === vote) delete next[id];
  else {
    if (vote === 'up' && pick === 'one') {
      for (const [key, value] of Object.entries(next)) if (value === 'up') delete next[key];
    }
    next[id] = vote;
  }
  return next;
}
