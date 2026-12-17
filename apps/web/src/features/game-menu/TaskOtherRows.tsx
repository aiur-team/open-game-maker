import { useId } from 'react';
import type { CreatorCommand, QuestionSession } from '@ogm/contracts/browser';
import { GlassMenuItem, GlassOrb } from '../../components/glass';
import { reviewCards, firstQuestion, decisionSub } from './model';
import { reviewAge } from './review-age';
import { ReviewThumbnail, TaskThumbnail } from './ReviewThumbnail';
import { DismissIcon, taskGameName, WaitAge, type TaskRowShared } from './TaskRowParts';

export function TaskDecisionRow({
  command,
  onOpen,
  onDismiss,
  ...shared
}: TaskRowShared & {
  command: CreatorCommand;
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
  return (
    <div
      className="studio-review-row"
      data-decision-pending={!shared.readOnlyReviewGames.includes(command.game_id) ? '' : undefined}
      data-task-row-key={key}
      data-swipe={swiping || undefined}
      {...(dismissable ? shared.inboxSwipe(key, () => onDismiss(command)) : {})}
    >
      <GlassMenuItem
        type="button"
        className="game-menu-rev"
        disabled={shared.busy}
        style={swiping ? { transform: `translateX(${shared.swipe!.offset}px)` } : undefined}
        aria-label={[
          title,
          shared.multipleGames ? game : undefined,
          command.title,
          command.ticket ? `ticket ${command.ticket}` : undefined,
          `Command ${command.decision_id}`,
        ]
          .filter(Boolean)
          .join(', ')}
        aria-describedby={game && !shared.multipleGames ? gameDescription : undefined}
        onClick={() => onOpen(command)}
      >
        <ReviewThumbnail
          card={reviewCards([], [command], [])[0]!}
          cover={shared.gameCovers.get(command.game_id)}
          work={shared.taskImages.get(`${command.game_id}:${command.ticket}`)}
        />
        <span className="game-menu-rev-text">
          <span className="game-menu-rev-title">{title}</span>
          <span className="game-menu-rev-sub">
            {game && <span id={gameDescription}>{game}</span>}
            <WaitAge age={reviewAge(command.opened_at, shared.now)} />
            {decisionSub(command)}
            {command.ticket && (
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
          disabled={shared.busy || shared.pending || shared.hasToast}
          aria-label={`Dismiss: ${title}`}
          onClick={() => onDismiss(command)}
        >
          <DismissIcon />
        </GlassOrb>
      )}
    </div>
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
    <div
      className="studio-review-row"
      data-decision-pending={!shared.readOnlyReviewGames.includes(session.game_id) ? '' : undefined}
      data-task-row-key={key}
      data-swipe={swiping || undefined}
      {...(dismissable ? shared.inboxSwipe(key, () => onDismiss(session)) : {})}
    >
      <GlassMenuItem
        type="button"
        className="game-menu-rev"
        disabled={shared.busy}
        style={swiping ? { transform: `translateX(${shared.swipe!.offset}px)` } : undefined}
        aria-label={['Quick voice chat', shared.multipleGames ? game : undefined, `${session.count} questions`]
          .filter(Boolean)
          .join(', ')}
        aria-describedby={game && !shared.multipleGames ? gameDescription : undefined}
        onClick={() => onOpen(session)}
      >
        <TaskThumbnail cover={shared.gameCovers.get(session.game_id)} fallbackIcon="mic" />
        <span className="game-menu-rev-text">
          <span className="game-menu-rev-title">Quick voice chat</span>
          <span className="game-menu-rev-sub">
            {game && <span id={gameDescription}>{game}</span>}
            <WaitAge age={reviewAge(session.opened_at, shared.now)} />
            {session.count} questions
          </span>
        </span>
      </GlassMenuItem>
      {dismissable && (
        <GlassOrb
          tone="quiet"
          className="studio-review-dismiss"
          disabled={shared.busy || shared.pending || shared.hasToast}
          aria-label="Dismiss: Quick voice chat"
          onClick={() => onDismiss(session)}
        >
          <DismissIcon />
        </GlassOrb>
      )}
    </div>
  );
}
