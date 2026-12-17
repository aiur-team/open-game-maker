import { useId } from 'react';
import { GlassMenuItem, GlassOrb } from '../../components/glass';
import { ReviewThumbnail } from './ReviewThumbnail';
import { reviewAge } from './review-age';
import { taskCardGame, taskCardTicket } from './taskScopes';
import { DismissIcon, taskGameName, WaitAge, type TaskRowShared } from './TaskRowParts';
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
  const command = 'command' in card ? card.command : 'review' in card ? card.review.taskCommand : undefined;
  return [
    card.title,
    game,
    card.sub,
    ticket ? `ticket ${ticket}` : undefined,
    command ? `Command ${command.decision_id}` : undefined,
    age ? `waiting ${age}` : undefined,
  ]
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
  const command = 'command' in card ? card.command : 'review' in card ? card.review.taskCommand : undefined;
  const dismissable =
    'review' in card
      ? !shared.readOnlyReviewGames.includes(card.review.gameId)
      : 'command' in card &&
        !card.command.decision_id.startsWith('report:') &&
        (!('game_id' in card.command) || !shared.readOnlyReviewGames.includes(card.command.game_id));
  const swiping = shared.swipe?.key === card.key;
  const style = swiping ? { transform: `translateX(${shared.swipe!.offset}px)` } : undefined;
  return (
    <div
      className="studio-review-row"
      data-decision-pending={!shared.readOnlyReviewGames.includes(gameId) ? '' : undefined}
      data-task-row-key={card.key}
      data-stack={position}
      data-swipe={swiping || undefined}
      {...(dismissable ? shared.inboxSwipe(card.key, () => onDismiss(card)) : {})}
    >
      <GlassMenuItem
        type="button"
        className="game-menu-rev"
        style={style}
        disabled={shared.busy}
        aria-label={cardLabel(card, age, shared.multipleGames ? game : undefined)}
        aria-describedby={game && !shared.multipleGames ? gameDescription : undefined}
        data-selected={selected || undefined}
        onClick={(event) => onOpen(card, event.currentTarget)}
      >
        <ReviewThumbnail
          card={card}
          cover={shared.gameCovers.get(gameId)}
          work={shared.taskImages.get(`${gameId}:${taskCardTicket(card)}`)}
        />
        <span className="game-menu-rev-text">
          <span className="game-menu-rev-title">{card.title}</span>
          <span className="game-menu-rev-sub">
            {game && <span id={gameDescription}>{game}</span>}
            <WaitAge age={age} />
            {card.sub}
            {command?.ticket && (
              <span>
                Ticket {command.ticket} · Command {command.decision_id}
              </span>
            )}
          </span>
        </span>
      </GlassMenuItem>
      {dismissable && (
        <GlassOrb
          tone="quiet"
          className="studio-review-dismiss"
          style={style}
          disabled={shared.busy || shared.pending || shared.hasToast}
          aria-label={`Dismiss: ${card.title}`}
          onClick={() => onDismiss(card)}
        >
          <DismissIcon />
        </GlassOrb>
      )}
    </div>
  );
}
