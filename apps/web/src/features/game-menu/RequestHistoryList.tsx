import { useState } from 'react';
import { GlassTaskCard, GlassButton, GlassOrb } from '../../components/glass';
import { GlassReviewOutcome } from '../../components/glass/GlassReviewCard';
import { Icon } from '../../components/Icon';
import { HistoricalReviewCard } from '../worker-builds/HistoricalReviewCard';
import { ReviewCommandCard } from '../worker-builds/ReviewCommandCard';
import { useAnsweredReviews, type AnsweredScope } from '../worker-builds/useAnsweredReviews';
import { buildAnswerRows } from '../worker-builds/ReviewInboxAnswers';
import { TicketConversation, type ConversationTarget } from '../worker-builds/TicketConversation';
import { commandConversation } from '../worker-builds/review-conversation-target';
import { commandReviewKey } from '../worker-builds/review-row-key';
import { choiceLabel, ledgerChoice, ledgerSummary, pairLedgerAnswers } from '../worker-builds/decision-choice';
import { commandCardDraft, commandCardItems } from '../worker-builds/command-card-adapter';
import { reviewOutcome } from '../worker-builds/review-card-model';
import type { CommandReviewEntry } from '@ogm/contracts';
import type { SessionAnsweredCommand } from '../worker-builds/useAnsweredReviews';
import { TaskThumbnail } from './ReviewThumbnail';
import { reviewAge } from './review-age';

export function RequestHistoryList({
  scope,
  gameTitles,
  gameCovers,
}: {
  scope: AnsweredScope;
  gameTitles: ReadonlyMap<string, string | undefined>;
  gameCovers: ReadonlyMap<string, string | null | undefined>;
}) {
  const { savedCommands, sessionAnsweredCommands } = useAnsweredReviews([], [], { ...scope, includeAllGames: true });
  const rows = buildAnswerRows([], [], savedCommands, sessionAnsweredCommands);
  const paired = pairLedgerAnswers(
    savedCommands.map(({ review }) => review),
    sessionAnsweredCommands,
  );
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
            const session = row.kind === 'session-command' ? row.item : paired.get(row.item.review.id);
            const gameId =
              saved?.game_id ?? (session && 'game_id' in session.command ? session.command.game_id : 'core');
            const title = saved?.question ?? session?.command.question ?? 'Earlier request';
            const choice = saved ? ledgerChoice(saved) : session?.review?.choice;
            const presentation = earlierRequest(saved, session, choice);
            const target = earlierConversation(saved, session, scope.sessionId);
            const jump = () => target && setConversation(target);
            const reply = (itemId?: string) => setConversation(earlierReply(target, title, presentation, itemId));
            const toggle = () => setExpanded((current) => (current === row.key ? undefined : row.key));
            const canJump = Boolean(target);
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
                  {session?.review ? (
                    <ReviewCommandCard
                      command={session.command}
                      creatorId={scope.creatorId}
                      answer={session.review}
                      readOnly
                      actions={actions}
                      onAnswered={() => {}}
                      onReply={canJump ? reply : undefined}
                    />
                  ) : saved ? (
                    <HistoricalReviewCard
                      title={title}
                      rowKey={`answered:answer:${saved.id}`}
                      entry={saved}
                      choice={choice}
                      note={ledgerSummary(saved)}
                      actions={actions}
                      onReply={canJump ? reply : undefined}
                    />
                  ) : null}
                </div>
              );
            return (
              <GlassTaskCard
                key={row.key}
                kind="Image"
                question={title}
                optionCount={0}
                requestPast
                requestBadge={presentation.badge}
                media={<TaskThumbnail image={presentation.image} cover={gameCovers.get(gameId)} kind="Image" />}
                meta={
                  scope.scope === 'all'
                    ? gameTitles.get(gameId)
                    : [
                        session?.command.review_number ? `Round ${session.command.review_number}` : undefined,
                        reviewAge(saved?.at ?? session?.at),
                      ]
                        .filter(Boolean)
                        .join(' · ')
                }
                openLabel={`Open earlier request: ${title}`}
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

function earlierConversation(
  saved?: CommandReviewEntry,
  session?: SessionAnsweredCommand,
  sessionId?: string,
): ConversationTarget | undefined {
  if (session?.review) {
    const target = commandConversation(session.command, session.review, sessionId);
    if (target) return { ...target, reviewKey: commandReviewKey(session.command) };
  }
  if (saved?.ticket)
    return {
      gameId: saved.game_id,
      ticket: saved.ticket,
      title: saved.title,
      reviewKey: `answered:answer:${saved.id}`,
    };
}

function earlierRequest(saved?: CommandReviewEntry, session?: SessionAnsweredCommand, choice?: string) {
  const draft = session?.review && commandCardDraft(session.review);
  const verdict = draft
    ? reviewOutcome(draft)
    : saved?.dislikes.some(({ reason }) => reason?.startsWith('Needs changes'))
      ? 'changes'
      : saved?.likes.length
        ? 'up'
        : saved?.dislikes.length
          ? 'down'
          : undefined;
  const picked = choice && choiceLabel(choice);
  const badge =
    verdict === 'up' && picked && !/^(?:[A-Z]|Option [A-Z]|Looks right|Approved)$/i.test(picked) ? (
      picked
    ) : (
      <GlassReviewOutcome verdict={verdict} />
    );
  const items = session && commandCardItems(session.command);
  const chosen = items?.find((item) => item.id === (session?.review?.optionId ?? session?.review?.likes[0]));
  return { badge, items, image: chosen?.image ?? items?.find((item) => item.image)?.image };
}

function earlierReply(
  target: ConversationTarget | undefined,
  title: string,
  presentation: ReturnType<typeof earlierRequest>,
  itemId?: string,
): ConversationTarget | undefined {
  if (target?.reviewKey)
    return {
      ...target,
      replyTo: {
        key: target.reviewKey,
        text: title,
        image: presentation.items?.find((item) => item.id === itemId)?.image ?? presentation.image,
      },
    };
}
