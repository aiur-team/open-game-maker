import type { ReactNode } from 'react';
import type { CommandReviewEntry } from '@ogm/contracts';
import { GlassOrb } from '../../components/glass';
import { Icon } from '../../components/Icon';
import { roundCardItems } from '../../routes/review/round-card-adapter';
import type { Round } from '../../routes/review/RoundReviews';
import { ReviewCard, type ReviewCardDraft, type ReviewCardItem } from './ReviewCard';
import { useReviewLayout } from './TicketReviewLayout';
import type { ReviewVerdict } from '../../components/glass/GlassReviewCard';

export function HistoricalReviewCard({
  title,
  rowKey,
  choice,
  image,
  note,
  round,
  entry,
  inList,
  onToggle,
  actions,
  onReply,
}: {
  title: string;
  rowKey: string;
  choice?: string;
  image?: string;
  note?: string;
  round?: Round;
  entry?: CommandReviewEntry;
  inList?: boolean;
  onToggle?(): void;
  actions?: ReactNode;
  onReply?(itemId?: string): void;
}) {
  const layout = useReviewLayout();
  const data = historicalReview(choice, image, note, round, entry);
  const reply =
    onReply ??
    ((itemId?: string) =>
      layout?.beginReply({
        key: rowKey,
        text: title,
        image: data.items.find(({ id }) => id === itemId)?.image ?? image,
      }));
  return (
    <div id={!inList ? layout?.sourceId(rowKey) : undefined}>
      <ReviewCard
        title={title}
        round={round?.round}
        items={data.items}
        answer={data.answer}
        outcome={data.outcome}
        onReply={reply}
        onToggleCollapsed={onToggle}
        actions={
          actions ??
          (inList && layout ? (
            <GlassOrb size="sm" aria-label="Show in chat" onClick={() => layout.showInChat(rowKey)}>
              <Icon name="chat" />
            </GlassOrb>
          ) : undefined)
        }
      />
    </div>
  );
}

function historicalReview(
  choice?: string,
  image?: string,
  note?: string,
  round?: Round,
  entry?: CommandReviewEntry,
): {
  items: ReviewCardItem[];
  answer: ReviewCardDraft;
  outcome?: ReviewVerdict;
} {
  if (entry) {
    const items = [...entry.likes, ...entry.dislikes].map(({ option_id, label }) => ({
      id: option_id,
      label,
      ...(option_id === entry.option_id && image ? { image } : {}),
    }));
    const votes = {
      ...Object.fromEntries(entry.likes.map(({ option_id }) => [option_id, 'up' as const])),
      ...Object.fromEntries(
        entry.dislikes.map(({ option_id, reason }) => [
          option_id,
          reason?.startsWith('Needs changes') ? ('changes' as const) : ('down' as const),
        ]),
      ),
    };
    return {
      items,
      answer: {
        votes,
        notes: Object.fromEntries([
          ...entry.likes.flatMap(({ option_id, note }) => (note ? [[option_id, note]] : [])),
          ...entry.dislikes.flatMap(({ option_id, reason }) => (reason ? [[option_id, reason]] : [])),
        ]),
        note: entry.notes ?? '',
        again: false,
      },
    };
  }
  const items = round?.media.length
    ? roundCardItems(round.media)
    : [{ id: 'answer', label: choice ?? 'Review', image }];
  const verdict: ReviewVerdict | undefined =
    choice === 'Needs changes' || choice === 'Needs work'
      ? 'changes'
      : choice === 'Stopped' || choice === 'Thumbs down'
        ? 'down'
        : choice
          ? 'up'
          : undefined;
  const candidates = items.filter((item) => !item.original);
  return {
    items,
    outcome: verdict,
    answer: {
      votes: verdict && candidates.length === 1 ? { [candidates[0]!.id]: verdict } : {},
      note: note ?? '',
      notes: {},
      again: Boolean(round?.reReview),
    },
  };
}
