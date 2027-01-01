import type { CommandReviewEntry } from '@ogm/contracts/browser';

/** A saved answer is read as Aiur's Request before its card is drawn. Off unless the build sets it to 1. */
export function aiurRequestsEnabled(): boolean {
  return import.meta.env.VITE_AIUR_REQUESTS === '1';
}

type Liked = { id: string; note?: string };
type Disliked = { id: string; reason?: string };
type Card = { id: string; label: string };

/** The part of Aiur's Request (`request.read`, aiur-team/aiur ee3a47d8) that a whole review needs. */
export type RequestRead = {
  request_id: string;
  revision: number;
  question: string;
  /** What the reader was shown when they answered. */
  evidenceHash: string;
  optionsHash: string;
  review?: { mode: 'single' | 'multiple'; cards: readonly Card[] };
  reviewCommand?: {
    optionsHash: string;
    review: {
      likes: readonly Liked[];
      dislikes: readonly Disliked[];
      primary?: string;
      notes?: string;
      reviewAgain: boolean;
      verdict?: 'approve' | 'revise';
    };
  };
};
/** The host's record of the designs behind the options of one round, under that round's evidence. */
export type DesignRecords = { evidenceHash: string; designs: readonly { option: string; version: string }[] };

export type ReadReview = {
  question: string;
  cards: readonly (Card & { rating?: 'like' | 'dislike'; note?: string })[];
  /** False when the source names only the options that were rated. */
  allOptions: boolean;
  picked?: string;
  notes?: string;
  approved: boolean;
  designVersion: string;
};

const UNKNOWN = 'unknown';
const MIN_OPTIONS = 2;
const MAX_OPTIONS = 12;

/** Each card with its rating, or undefined when a rating is double or names no card. */
function rated(cards: readonly Card[], likes: readonly Liked[], dislikes: readonly Disliked[]) {
  const ratings = new Map<string, { rating: 'like' | 'dislike'; note?: string }>();
  for (const { id, note } of likes) ratings.set(id, { rating: 'like', ...(note && { note }) });
  for (const { id, reason } of dislikes) ratings.set(id, { rating: 'dislike', ...(reason && { note: reason }) });
  const ids = new Set(cards.map(({ id }) => id));
  if (ids.size !== cards.length || ratings.size !== likes.length + dislikes.length) return undefined;
  if ([...ratings.keys()].some((id) => !ids.has(id))) return undefined;
  return cards.map((card) => ({ ...card, ...ratings.get(card.id) }));
}

/**
 * A Request and its saved answer, for showing only. Undefined when there is no answer or it cannot be read whole.
 * The design is named only for an approved pick with one version on record for the round that was answered. An option
 * keeps its id when its design changes, so records of another round name none.
 */
export function readRequest(row: RequestRead, records?: DesignRecords): ReadReview | undefined {
  const { review, reviewCommand } = row;
  if (!review || !reviewCommand || reviewCommand.optionsHash !== row.optionsHash) return undefined;
  if (review.cards.length < MIN_OPTIONS || review.cards.length > MAX_OPTIONS) return undefined;
  const { likes, dislikes, primary, notes, reviewAgain, verdict } = reviewCommand.review;
  const cards = rated(review.cards, likes, dislikes);
  if (!cards) return undefined;
  if (primary === undefined ? review.mode === 'single' && likes.length > 0 : !likes.some(({ id }) => id === primary))
    return undefined;
  const approved = verdict === 'approve' && !reviewAgain && likes.length > 0;
  const designs = records?.evidenceHash === row.evidenceHash ? records.designs : [];
  const versions = new Set(designs.flatMap(({ option, version }) => (option === primary ? [version] : [])));
  return {
    question: row.question,
    cards,
    allOptions: true,
    ...(primary !== undefined && { picked: primary }),
    ...(notes && { notes }),
    approved,
    designVersion: approved && versions.size === 1 ? [...versions][0]! : UNKNOWN,
  };
}

/** This app's own saved answer, read by the same rules. It names no unrated option, no verdict and no design. */
export function readAnswer(
  entry: Pick<CommandReviewEntry, 'question' | 'option_id' | 'likes' | 'dislikes' | 'notes'>,
): ReadReview | undefined {
  const { question, option_id: picked, likes, dislikes, notes } = entry;
  const cards = rated(
    [...likes, ...dislikes].map(({ option_id: id, label }) => ({ id, label })),
    likes.map(({ option_id: id, note }) => ({ id, note })),
    dislikes.map(({ option_id: id, reason }) => ({ id, reason: reason ?? undefined })),
  );
  if (!cards || cards.length > MAX_OPTIONS) return undefined;
  return {
    question,
    cards,
    allOptions: false,
    // Older answers name an option beside a review that liked nothing. Nothing was picked then.
    ...(picked !== null && likes.some(({ option_id }) => option_id === picked) && { picked }),
    ...(notes && { notes }),
    approved: false,
    designVersion: UNKNOWN,
  };
}
