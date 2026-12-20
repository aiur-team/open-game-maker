import { useState } from 'react';
import { GlassTaskPast, GlassButton, GlassOrb } from '../../components/glass';
import { Icon } from '../../components/Icon';
import { HistoricalReviewCard } from '../worker-builds/HistoricalReviewCard';
import { ReviewCommandCard } from '../worker-builds/ReviewCommandCard';
import { useAnsweredReviews, type AnsweredScope } from '../worker-builds/useAnsweredReviews';
import { buildAnswerRows } from '../worker-builds/ReviewInboxAnswers';
import { TicketConversation, type ConversationTarget } from '../worker-builds/TicketConversation';
import { commandConversation } from '../worker-builds/review-conversation-target';
import { commandReviewKey } from '../worker-builds/review-row-key';
import { ledgerChoice, ledgerSummary } from '../worker-builds/decision-choice';
import { reviewAge } from './review-age';

export function RequestHistoryList({
  scope,
  gameTitles,
}: {
  scope: AnsweredScope;
  gameTitles: ReadonlyMap<string, string | undefined>;
}) {
  const { savedCommands, sessionAnsweredCommands } = useAnsweredReviews([], [], { ...scope, includeAllGames: true });
  const rows = buildAnswerRows([], [], savedCommands, sessionAnsweredCommands);
  const [expanded, setExpanded] = useState<string>();
  const [conversation, setConversation] = useState<ConversationTarget>();
  return (
    <>
      {rows.length > 0 && (
        <section className="task-section" aria-label="Earlier requests">
          <h2 className="cap">
            Earlier requests <span className="cnt">{rows.length}</span>
          </h2>
          {rows.map((row) => {
            if (row.kind !== 'saved-command' && row.kind !== 'session-command') return null;
            const saved = row.kind === 'saved-command' ? row.item.review : undefined;
            const session = row.kind === 'session-command' ? row.item : undefined;
            const gameId =
              saved?.game_id ?? (session && 'game_id' in session.command ? session.command.game_id : 'core');
            const title = saved?.question ?? session?.command.question ?? 'Earlier request';
            const choice = saved ? ledgerChoice(saved) : session?.review?.choice;
            const jump = () => {
              if (saved?.ticket)
                setConversation({
                  gameId: saved.game_id,
                  ticket: saved.ticket,
                  title: saved.title,
                  reviewKey: `answered:answer:${saved.id}`,
                });
              else if (session?.review) {
                const target = commandConversation(session.command, session.review, scope.sessionId);
                if (target) setConversation({ ...target, reviewKey: commandReviewKey(session.command) });
              }
            };
            const toggle = () => setExpanded((current) => (current === row.key ? undefined : row.key));
            const canJump = Boolean(saved?.ticket || session?.command.ticket);
            const chat =
              canJump &&
              (scope.scope === 'all' ? (
                <div className="review-request-bar">
                  <GlassButton size="sm" onClick={jump}>
                    <Icon name="chat" />
                    Show in chat
                  </GlassButton>
                </div>
              ) : (
                <GlassOrb size="sm" aria-label="Show in chat" onClick={jump}>
                  <Icon name="chat" />
                </GlassOrb>
              ));
            const collapse = (
              <GlassOrb size="sm" aria-label="Collapse" onClick={toggle}>
                <Icon name="caretUp" />
              </GlassOrb>
            );
            const actions = (
              <>
                {scope.scope !== 'all' && chat}
                {collapse}
              </>
            );
            if (expanded === row.key)
              return (
                <div key={row.key} className="review-request-frame">
                  {scope.scope === 'all' && chat}
                  {saved ? (
                    <HistoricalReviewCard
                      title={title}
                      rowKey={`answered:answer:${saved.id}`}
                      entry={saved}
                      choice={choice}
                      note={ledgerSummary(saved)}
                      actions={actions}
                      onReply={canJump ? jump : undefined}
                    />
                  ) : (
                    session?.review && (
                      <ReviewCommandCard
                        command={session.command}
                        creatorId={scope.creatorId}
                        answer={session.review}
                        readOnly
                        actions={actions}
                        onAnswered={() => {}}
                      />
                    )
                  )}
                </div>
              );
            return (
              <GlassTaskPast
                key={row.key}
                question={title}
                when={[scope.scope === 'all' ? gameTitles.get(gameId) : undefined, reviewAge(saved?.at ?? session?.at)]
                  .filter(Boolean)
                  .join(' · ')}
                verdict={
                  choice === 'Looks right' || choice === 'Approved' ? (
                    <span role="img" aria-label="Thumbs up">
                      <Icon name="thumbsUp" />
                    </span>
                  ) : (
                    choice
                  )
                }
                onOpen={toggle}
              />
            );
          })}
        </section>
      )}
      {conversation && (
        <TicketConversation
          ticket={conversation}
          creatorId={scope.creatorId}
          onClose={() => setConversation(undefined)}
        />
      )}
    </>
  );
}
