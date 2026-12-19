import type { GameCommand } from '@ogm/contracts';
import { blobUrl } from '../../lib/blob-url';
import type { Round } from '../../routes/review/RoundReviews';
import { mediaKindOf } from '../commands-inbox/review';
import type { TicketMessage } from './TicketConversationMessages';
import type { SessionAnsweredCommand } from './useAnsweredReviews';
import type { WorkerReview } from './useWorkerReviews';

type Row = { kind: string; at: string; item: object };
export type MessageEntry = { kind: 'message'; at: string; item: TicketMessage; key: string };

const time = (at: string) => Date.parse(at) || 0;
/** An open decision stays last, beside the composer, however old it is. */
const isOpen = ({ kind }: { kind: string }) => kind === 'command' || kind === 'review';

/**
 * Chat and decisions as one history, oldest first. A message that only repeats a decision keeps the creator's words and
 * leaves the rest to the decision's row; with no row (the ledger did not load) it stays whole.
 */
export function orderThread<T extends Row>(messages: readonly TicketMessage[], rows: T[]): (T | MessageEntry)[] {
  const shown = new Set(
    rows.flatMap(({ kind, item }) =>
      (kind === 'answered' || kind === 'answered-round') && 'id' in item
        ? [String(item.id).replace(/^answer:/u, '')]
        : [],
    ),
  );
  let at = '';
  const said = messages.flatMap((message, index): MessageEntry[] => {
    at = message.at ?? at;
    const { decision } = message;
    const text = decision && shown.has(decision.id) ? (decision.notes ?? message.text) : message.text;
    return text || message.images?.length
      ? [{ kind: 'message', at, item: { ...message, text }, key: message.id ?? `${index}` }]
      : [];
  });
  return [...rows, ...said].sort((a, b) => Number(isOpen(a)) - Number(isOpen(b)) || time(a.at) - time(b.at));
}

/** The still that stands for an option: its picture or its clip's poster, when it is one of OGM's blobs. */
export function optionImage(option: GameCommand['options'][number] | undefined): string | undefined {
  const media = option?.media;
  if (!media || mediaKindOf(media) === 'audio') return undefined;
  const url = mediaKindOf(media) === 'video' ? media.poster : media.url;
  const hash = url?.match(/\/blobs\/sha256\/([0-9a-f]{64})(?:[?#]|$)/u)?.[1];
  return blobUrl(hash && `sha256:${hash}`);
}

/** The picked option's still from this session, or the round's only still; several stills never guess the pick. */
export function decisionImage(
  decisionId: string,
  answers: readonly SessionAnsweredCommand[],
  round: Round | undefined,
) {
  const answer = [...answers].reverse().find(({ command }) => command.decision_id === decisionId);
  const picked = answer?.review?.optionId ?? answer?.review?.likes[0];
  return optionImage(answer?.command.options.find(({ id }) => id === picked)) ?? roundImage(round);
}

/**
 * A round and the decision it asks are one card (#2153): the decision card, unless only the round holds the media or
 * build to judge. An answer given before the round was posted belongs to an earlier use of the decision's id.
 */
export function askedByCommand(
  review: WorkerReview,
  commands: readonly (Pick<GameCommand, 'decision_id' | 'review_round_id' | 'options'> & { answeredAt?: string })[],
): boolean {
  if (review.kind !== 'round') return false;
  const { id, decisionIds, media, postedAt, buildId, playUrl, sliceUrl } = review.round;
  if (buildId || playUrl || sliceUrl) return false;
  return commands.some(
    (command) =>
      (command.review_round_id === id ||
        (decisionIds?.includes(command.decision_id) &&
          !(command.answeredAt && postedAt && time(command.answeredAt) < time(postedAt)))) &&
      (!media.length || command.options.some(optionImage)),
  );
}

export function roundImage(round: Round | undefined): string | undefined {
  const stills = round?.media.filter((item) => item.kind === 'still' && item.role !== 'target') ?? [];
  return stills.length === 1 ? blobUrl(stills[0]!.id) : undefined;
}
