import { Fragment, type ReactNode } from 'react';
import type { CreatorCommand, QuestionSession } from '@ogm/contracts/browser';
import { TaskReviewRow } from './TaskReviewRow';
import { TaskDecisionRow, TaskSessionRow } from './TaskOtherRows';
import { groupReviews } from './groupReviews';
import type { ReviewCard } from './model';
import type { TaskGroup, TaskScope } from './taskScopes';
import type { TaskRowShared } from './TaskRowParts';

export function RequestListRows({
  groups,
  scope,
  selected,
  isReport,
  detail,
  rowShared,
  openCard,
  dismissCard,
  openDecision,
  dismissDecision,
  onQuestions,
  dismissSession,
}: {
  groups: TaskGroup[];
  scope: TaskScope;
  selected?: ReviewCard;
  isReport: boolean;
  detail: ReactNode;
  rowShared: TaskRowShared;
  openCard(card: ReviewCard, opener?: HTMLButtonElement): void;
  dismissCard(card: ReviewCard): void;
  openDecision(command: CreatorCommand): void;
  dismissDecision(command: CreatorCommand): void;
  onQuestions(session: QuestionSession): void;
  dismissSession(session: QuestionSession): void;
}) {
  return groups.map((items) => (
    <section key={items.title} className="task-section" aria-label={items.title}>
      <h2 className="cap">
        {items.title}{' '}
        {scope === 'chat' ? null : (
          <span className="cnt">{items.cards.length + items.decisions.length + items.sessions.length}</span>
        )}
      </h2>
      {groupReviews(items.cards).map(({ card, position }) => (
        <Fragment key={card.key}>
          {!isReport && selected?.key === card.key ? (
            detail
          ) : (
            <TaskReviewRow
              {...rowShared}
              card={card}
              position={position}
              selected={selected?.key === card.key}
              onOpen={openCard}
              onDismiss={dismissCard}
            />
          )}
        </Fragment>
      ))}
      {items.decisions.map((command) => (
        <Fragment key={`${command.game_id}:${command.decision_id}`}>
          {!isReport && selected?.key === `${command.game_id}:${command.decision_id}` ? (
            detail
          ) : (
            <TaskDecisionRow {...rowShared} command={command} onOpen={openDecision} onDismiss={dismissDecision} />
          )}
        </Fragment>
      ))}
      {items.sessions.map((session) => (
        <TaskSessionRow
          key={session.game_id}
          {...rowShared}
          session={session}
          onOpen={onQuestions}
          onDismiss={dismissSession}
        />
      ))}
    </section>
  ));
}
