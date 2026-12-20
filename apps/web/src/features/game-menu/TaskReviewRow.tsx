import { useId } from 'react';
import { GlassTaskCard } from '../../components/glass';
import { cardKind, ReviewThumbnail } from './ReviewThumbnail';
import { reviewAge } from './review-age';
import { taskCardGame, taskCardTicket } from './taskScopes';
import { taskGameName, type TaskRowShared } from './TaskRowParts';
import type { ReviewCard } from './model';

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
  return [card.title, game, card.sub, ticket ? `ticket ${ticket}` : undefined, age ? `waiting ${age}` : undefined]
    .filter(Boolean)
    .join(', ');
}

export function TaskReviewRow({
  card,
  position,
  selected,
  onOpen,
  onDismiss,
  ...shared
}: TaskRowShared & {
  card: ReviewCard;
  position?: 'first' | 'middle' | 'last';
  selected: boolean;
  onOpen(card: ReviewCard, opener: HTMLButtonElement): void;
  onDismiss(card: ReviewCard): void;
}) {
  const gameDescription = useId();
  const gameId = taskCardGame(card);
  const game = shared.scope === 'all' ? taskGameName(gameId, shared.gameTitles) : undefined;
  const age = cardAge(card, shared.now);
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
      optionCount={
        'command' in card && !('source' in card.command) && card.command.report
          ? undefined
          : 'command' in card
            ? card.command.options.length
            : 'review' in card
              ? 1
              : 0
      }
      selected={selected || shared.scope === 'chat'}
      data-decision-pending={!shared.readOnlyReviewGames.includes(gameId) ? '' : undefined}
      data-task-row-key={card.key}
      data-stack={position}
      data-swipe={swiping || undefined}
      {...(dismissable ? shared.inboxSwipe(card.key, () => onDismiss(card)) : {})}
      kind={cardKind(card, work)}
      media={<ReviewThumbnail card={card} cover={shared.gameCovers.get(gameId)} work={work} />}
      question={card.title}
      game={game}
      gameId={gameDescription}
      age={age}
      meta={card.sub}
      openLabel={cardLabel(card, age, shared.multipleGames ? game : undefined)}
      openDescribedBy={game && !shared.multipleGames ? gameDescription : undefined}
      disabled={shared.busy}
      shift={swiping ? shared.swipe!.offset : undefined}
      onOpen={(opener) => onOpen(card, opener)}
      dismissLabel={`Dismiss: ${card.title}`}
      onDismiss={dismissable ? () => onDismiss(card) : undefined}
      dismissDisabled={shared.busy || shared.pending || shared.hasToast}
    />
  );
}
