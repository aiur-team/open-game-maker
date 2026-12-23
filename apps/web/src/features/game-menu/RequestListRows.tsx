import type { ComponentProps, ReactNode } from 'react';
import type { CreatorCommand, QuestionSession } from '@ogm/contracts/browser';
import { GlassTaskRows, GlassTaskSection, type GlassTaskListRow } from '../../components/glass';
import type { AnsweredScope } from '../worker-builds/useAnsweredReviews';
import { TaskReviewRow } from './TaskReviewRow';
import { TaskDecisionRow, TaskSessionRow } from './TaskOtherRows';
import { groupReviews } from './groupReviews';
import type { ReviewCard } from './model';
import type { TaskGroup, TaskScope } from './taskScopes';
import type { TaskRowShared } from './TaskRowParts';
import { usePastRequests } from './usePastRequests';
import type { Round } from '../../routes/review/RoundReviews';

type RequestListProps = {
  groups: TaskGroup[];
  scope: TaskScope;
  selected?: ReviewCard;
  /** The key the request was opened under, which keeps its card in place when that changes. */
  openKey?: string;
  isReport: boolean;
  detail: ReactNode;
  /** Shown when nothing waits on the creator. */
  empty?: ReactNode;
  rowShared: TaskRowShared;
  openCard(card: ReviewCard, opener?: HTMLButtonElement): void;
  dismissCard(card: ReviewCard): void;
  openDecision(command: CreatorCommand): void;
  dismissDecision(command: CreatorCommand): void;
  onQuestions(session: QuestionSession): void;
  dismissSession(session: QuestionSession): void;
};

/** The requests that wait on the creator, with the finished ones behind "Past Requests" (Kevin 2026-12-22). */
export function RequestListRows({
  groups,
  scope,
  selected,
  openKey,
  isReport,
  detail,
  empty,
  past,
  rowShared,
  openCard,
  dismissCard,
  openDecision,
  dismissDecision,
  onQuestions,
  dismissSession,
}: RequestListProps & { past: NonNullable<ComponentProps<typeof GlassTaskSection>['past']> }) {
  // The opened request stands in for its row.
  const row = (key: string, node: ReactNode): GlassTaskListRow =>
    !isReport && selected?.key === key ? { key: openKey ?? key, open: true, node: detail } : { key, node };
  const waiting = (group: TaskGroup) => [
    ...groupReviews(group.cards).map((card) =>
      row(
        card.key,
        <TaskReviewRow
          {...rowShared}
          card={card}
          selected={selected?.key === card.key}
          onOpen={openCard}
          onDismiss={dismissCard}
        />,
      ),
    ),
    ...group.decisions.map((command) =>
      row(
        `${command.game_id}:${command.decision_id}`,
        <TaskDecisionRow {...rowShared} command={command} onOpen={openDecision} onDismiss={dismissDecision} />,
      ),
    ),
    ...group.sessions.map((session) => ({
      key: `session:${session.game_id}`,
      node: <TaskSessionRow {...rowShared} session={session} onOpen={onQuestions} onDismiss={dismissSession} />,
    })),
  ];
  const lists = groups.map((group) => ({ title: group.title, rows: waiting(group) }));
  const nothing = lists.length === 0 && (scope === 'all' || past.count === 0) && empty;
  if (scope === 'all')
    return (
      <>
        {lists.map(({ title, rows }) => (
          <GlassTaskSection key={title} label={title} count={rows.length}>
            <GlassTaskRows attention rows={rows} />
          </GlassTaskSection>
        ))}
        {nothing}
        {past.count > 0 && <GlassTaskSection label={past.label} heading={false} past={past} />}
      </>
    );
  // A game's or a chat's requests are one group.
  const rows = lists[0]?.rows ?? [];
  if (!rows.length && !past.count) return nothing || null;
  return (
    <GlassTaskSection label="Requests" count={scope === 'chat' ? undefined : rows.length} past={past}>
      <GlassTaskRows attention rows={rows} />
    </GlassTaskSection>
  );
}

/** One game's requests, or every game's, with the ones already answered there. */
export function ScopedRequestRows({
  answerScope,
  rounds,
  ...rows
}: RequestListProps & { answerScope: AnsweredScope; rounds?: readonly Round[] }) {
  const { gameTitles, gameCovers } = rows.rowShared;
  const { past, conversation } = usePastRequests({ scope: answerScope, gameTitles, gameCovers, rounds });
  return (
    <>
      <RequestListRows {...rows} past={past} />
      {conversation}
    </>
  );
}
