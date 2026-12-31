import { useId } from 'react';
import type { CreatorCommand, QuestionSession } from '@ogm/contracts/browser';
import { GlassTaskCard } from '../../components/glass';
import { reviewCards, firstQuestion, decisionSub } from './model';
import { reviewAge } from './review-age';
import { cardKind, ReviewThumbnail, TaskThumbnail } from './ReviewThumbnail';
import { taskGameName, type TaskRowShared } from './TaskRowParts';
import { taskQuestionSession, type TaskQuestion } from './taskFeedRows';
import { isOriginal } from '../worker-builds/review-matrix-rows';
import { roundLabel } from '../worker-builds/review-card-model';

export function TaskDecisionRow({
  command,
  onOpen,
  onDismiss,
  ...shared
}: TaskRowShared & {
  command: TaskQuestion;
  onOpen(command: CreatorCommand): void;
  onDismiss(command: CreatorCommand): void;
}) {
  const gameDescription = useId();
  const key = `${command.game_id}:${command.decision_id}`;
  const swiping = shared.swipe?.key === key;
  const title = firstQuestion(command.question, 'Review this question');
  const game =
    shared.scope === 'all' ? taskGameName(command.game_id, shared.gameTitles, command.game_title) : undefined;
  const dismissable =
    !command.decision_id.startsWith('report:') && !shared.readOnlyReviewGames.includes(command.game_id);
  const card = reviewCards([], [command], [])[0]!;
  const work = shared.taskImages.get(`${command.game_id}:${command.ticket}`);
  // A question that waits for a voice talk shows the board's Voice tile and still needs the player (#4919).
  const voice = taskQuestionSession(command);
  const request = !command.report && !voice;
  return (
    <GlassTaskCard
      optionCount={request ? command.options.filter((option) => !isOriginal(option)).length : undefined}
      requestBadge={request || voice ? roundLabel(command.taskRound) : undefined}
      selected={shared.scope === 'chat'}
      data-decision-pending={!shared.readOnlyReviewGames.includes(command.game_id) ? '' : undefined}
      data-task-row-key={key}
      data-swipe={swiping || undefined}
      {...(dismissable ? shared.inboxSwipe(key, () => onDismiss(command)) : {})}
      kind={voice ? 'Voice' : cardKind(card, work)}
      media={
        voice ? (
          <TaskThumbnail cover={shared.gameCovers.get(command.game_id)} kind="Voice" />
        ) : (
          <ReviewThumbnail card={card} cover={shared.gameCovers.get(command.game_id)} work={work} />
        )
      }
      question={title}
      game={request ? undefined : game}
      gameId={gameDescription}
      age={reviewAge(command.opened_at, shared.now)}
      meta={request ? undefined : voice ? `Quick voice chat · ${decisionSub(command)}` : decisionSub(command)}
      openLabel={[
        title,
        shared.multipleGames ? game : undefined,
        command.title,
        command.ticket ? `task ${command.ticket}` : undefined,
        request ? decisionSub(command) : undefined,
      ]
        .filter(Boolean)
        .join(', ')}
      openDescribedBy={!request && game && !shared.multipleGames ? gameDescription : undefined}
      disabled={shared.busy}
      shift={swiping ? shared.swipe!.offset : undefined}
      onOpen={() => onOpen(command)}
      dismissLabel={`Dismiss: ${title}`}
      onDismiss={dismissable ? () => onDismiss(command) : undefined}
      dismissDisabled={shared.busy || shared.pending || shared.hasToast}
    />
  );
}

export function TaskSessionRow({
  session,
  onOpen,
  onDismiss,
  ...shared
}: TaskRowShared & {
  session: QuestionSession;
  onOpen(session: QuestionSession): void;
  onDismiss(session: QuestionSession): void;
}) {
  const gameDescription = useId();
  const key = `session:${session.game_id}`;
  const swiping = shared.swipe?.key === key;
  const game =
    shared.scope === 'all' ? taskGameName(session.game_id, shared.gameTitles, session.game_title) : undefined;
  const dismissable = Boolean(session.snapshot && !shared.readOnlyReviewGames.includes(session.game_id));
  return (
    <GlassTaskCard
      selected={shared.scope === 'chat'}
      data-decision-pending={!shared.readOnlyReviewGames.includes(session.game_id) ? '' : undefined}
      data-task-row-key={key}
      data-swipe={swiping || undefined}
      {...(dismissable ? shared.inboxSwipe(key, () => onDismiss(session)) : {})}
      kind="Voice"
      media={<TaskThumbnail cover={shared.gameCovers.get(session.game_id)} kind="Voice" />}
      question="Quick voice chat"
      game={game}
      gameId={gameDescription}
      age={reviewAge(session.opened_at, shared.now)}
      meta={`${session.count} questions`}
      openLabel={['Quick voice chat', shared.multipleGames ? game : undefined, `${session.count} questions`]
        .filter(Boolean)
        .join(', ')}
      openDescribedBy={game && !shared.multipleGames ? gameDescription : undefined}
      disabled={shared.busy}
      shift={swiping ? shared.swipe!.offset : undefined}
      onOpen={() => onOpen(session)}
      dismissLabel="Dismiss: Quick voice chat"
      onDismiss={dismissable ? () => onDismiss(session) : undefined}
      dismissDisabled={shared.busy || shared.pending || shared.hasToast}
    />
  );
}
