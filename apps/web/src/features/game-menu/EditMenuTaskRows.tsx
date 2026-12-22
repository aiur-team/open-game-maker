import type { CreatorCommand } from '@ogm/contracts/browser';
import { GlassMenuItem } from '../../components/glass';
import { Icon } from '../../components/Icon';
import { apiMediaProps } from '../../lib/api/origin';
import { decisionSub, type ReviewCard } from './model';

export function EditMenuTaskRows({
  cards,
  decisions,
  onReview,
  onDecision,
}: {
  cards: readonly ReviewCard[];
  decisions: readonly CreatorCommand[];
  onReview(card: ReviewCard): void;
  onDecision(command: CreatorCommand): void;
}) {
  return (
    <>
      {cards.map((card) => {
        const command = 'command' in card ? card.command : 'review' in card ? card.review.taskCommand : undefined;
        return (
          <GlassMenuItem
            key={card.key}
            className="game-menu-rev"
            onClick={() => onReview(card)}
            aria-label={command?.ticket ? `${card.title}, ticket ${command.ticket}` : undefined}
          >
            {card.image ? <img {...apiMediaProps(card.image)} alt="" /> : <span className="game-menu-rev-blank" />}
            <span className="game-menu-rev-text">
              <span className="game-menu-rev-title">{card.title}</span>
              <span className="game-menu-rev-sub">
                {[card.sub, command?.ticket ? `Ticket ${command.ticket}` : undefined].filter(Boolean).join(' · ')}
              </span>
            </span>
            <span className="game-menu-rev-go ogm-glass-button ogm-tone-warn ogm-size-sm">Review</span>
          </GlassMenuItem>
        );
      })}
      {decisions.map((command) => (
        <GlassMenuItem
          key={`decision:${command.decision_id}`}
          className="game-menu-rev"
          aria-label={[command.summary || command.title, command.ticket ? `ticket ${command.ticket}` : undefined]
            .filter(Boolean)
            .join(', ')}
          onClick={() => onDecision(command)}
        >
          <span className="game-menu-rev-blank">
            <Icon name="chat" />
          </span>
          <span className="game-menu-rev-text">
            <span className="game-menu-rev-title">{command.summary || command.title}</span>
            <span className="game-menu-rev-sub">
              {[decisionSub(command), command.ticket ? `Ticket ${command.ticket}` : undefined]
                .filter(Boolean)
                .join(' · ')}
            </span>
          </span>
          <span className="game-menu-rev-go ogm-glass-button ogm-tone-warn ogm-size-sm">Review</span>
        </GlassMenuItem>
      ))}
    </>
  );
}
