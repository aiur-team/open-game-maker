import { useId } from 'react';
import { GlassTaskCard } from '../../components/glass';
import { cardKind, ReviewThumbnail } from './ReviewThumbnail';
import { reviewAge } from './review-age';
import { taskCardGame, taskCardTicket } from './taskScopes';
import { taskGameName, type TaskRowShared } from './TaskRowParts';
import type { ReviewCard } from './model';
import { roundCardItems } from '../../routes/review/round-card-adapter';
import { isOriginal } from '../worker-builds/review-matrix-rows';
import { roundLabel } from '../worker-builds/review-card-model';

function requestPresentation(card: ReviewCard): { count: number; round?: number } | undefined {
  if ('command' in card) {
    if (!('source' in card.command) && card.command.report) return undefined;
    return {
      count: card.command.options.filter((option) => !isOriginal(option)).length,
      round: card.command.taskRound,
    };
  }
  if ('review' in card) {
    const review = card.review;
    if (review.kind === 'standalone-preview') return { count: 1 };
    return {
      count: roundCardItems(review.round.media).filter((item) => !item.original).length || 1,
      round: review.round.round,
    };
  }
  return { count: 0 };
}

function cardAge(card: ReviewCard, now: number) {
  const postedAt =
    'review' in card
      ? card.review.kind === 'standalone-preview'
        ? card.review.preview.createdAt
        : card.review.round.postedAt
      : 'command' in card
        ? card.command.opened_at
        : undefined;
  return reviewAge(postedAt, now);
}

function cardLabel(card: ReviewCard, age: string | undefined, game?: string) {
  const ticket = taskCardTicket(card);
  return [card.title, game, card.sub, ticket ? `task ${ticket}` : undefined, age ? `waiting ${age}` : undefined]
    .filter(Boolean)
    .join(', ');
}

export function TaskReviewRow({
  card,
  selected,
  onOpen,
  onDismiss,
  ...shared
}: TaskRowShared & {
  card: ReviewCard;
  selected: boolean;
  onOpen(card: ReviewCard, opener: HTMLButtonElement): void;
  onDismiss(card: ReviewCard): void;
}) {
  const gameDescription = useId();
  const gameId = taskCardGame(card);
  const game = shared.scope === 'all' ? taskGameName(gameId, shared.gameTitles) : undefined;
  const age = cardAge(card, shared.now);
  const request = requestPresentation(card);
  const work = shared.taskImages.get(`${gameId}:${taskCardTicket(card)}`);
  const dismissable =
    'review' in card
      ? !shared.readOnlyReviewGames.includes(card.review.gameId)
      : 'command' in card &&
        !card.command.decision_id.startsWith('report:') &&
        (!('game_id' in card.command) || !shared.readOnlyReviewGames.includes(card.command.game_id));
  const swiping = shared.swipe?.key === card.key;
  return (
    <GlassTaskCard
      optionCount={request?.count}
      requestBadge={request && roundLabel(request.round)}
      selected={selected}
      data-decision-pending={!shared.readOnlyReviewGames.includes(gameId) ? '' : undefined}
      data-task-row-key={card.key}
      data-swipe={swiping || undefined}
      {...(dismissable ? shared.inboxSwipe(card.key, () => onDismiss(card)) : {})}
      kind={cardKind(card, work)}
      media={<ReviewThumbnail card={card} cover={shared.gameCovers.get(gameId)} work={work} />}
      question={card.title}
      game={request ? undefined : game}
      gameId={gameDescription}
      age={age}
      meta={request ? undefined : card.sub}
      openLabel={cardLabel(card, age, shared.multipleGames ? game : undefined)}
      openDescribedBy={!request && game && !shared.multipleGames ? gameDescription : undefined}
      disabled={shared.busy}
      shift={swiping ? shared.swipe!.offset : undefined}
      onOpen={(opener) => onOpen(card, opener)}
      dismissLabel={`Dismiss: ${card.title}`}
      onDismiss={dismissable ? () => onDismiss(card) : undefined}
      dismissDisabled={shared.busy || shared.pending || shared.hasToast}
    />
  );
}
