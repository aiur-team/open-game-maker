import { useState } from 'react';
import { GlassTaskCard, GlassOrb, type GlassTaskListRow } from '../../components/glass';
import { GlassReviewOutcome, ReviewGlyph } from '../../components/glass/GlassReviewCard';
import { HistoricalReviewCard } from '../worker-builds/HistoricalReviewCard';
import { ReviewCommandCard } from '../worker-builds/ReviewCommandCard';
import { useAnsweredReviews, type AnsweredCommand, type AnsweredScope } from '../worker-builds/useAnsweredReviews';
import { buildAnswerRows } from '../worker-builds/ReviewInboxAnswers';
import { TicketConversation, type ConversationTarget } from '../worker-builds/TicketConversation';
import { commandConversation } from '../worker-builds/review-conversation-target';
import { commandReviewKey } from '../worker-builds/review-row-key';
import { roundAsks } from '../worker-builds/ticket-rounds';
import { choiceLabel, ledgerChoice, ledgerSummary, pairLedgerAnswers } from '../worker-builds/decision-choice';
import { commandCardDraft, commandCardItems } from '../worker-builds/command-card-adapter';
import { reviewOutcome } from '../worker-builds/review-card-model';
import type { CommandReviewEntry } from '@ogm/contracts';
import type { Round } from '../../routes/review/RoundReviews';
import type { SessionAnsweredCommand } from '../worker-builds/useAnsweredReviews';
import { TaskThumbnail } from './ReviewThumbnail';
import { reviewAge } from './review-age';
import { RequestChatButton } from '../worker-builds/request-row-actions';

type PastAnswer = {
  key: string;
  at?: string;
  saved?: CommandReviewEntry;
  session?: SessionAnsweredCommand;
  choice?: string;
};

/** The answered requests of one game or of all of them, newest first, and the chat that one of them opened. */
export function usePastRequests({
  scope,
  gameTitles,
  gameCovers,
  rounds,
}: {
  scope: AnsweredScope;
  gameTitles: ReadonlyMap<string, string | undefined>;
  gameCovers: ReadonlyMap<string, string | null | undefined>;
  rounds?: readonly Round[];
}) {
  const { savedCommands, sessionAnsweredCommands } = useAnsweredReviews([], [], { ...scope, includeAllGames: true });
  const [expanded, setExpanded] = useState<string>();
  const [conversation, setConversation] = useState<ConversationTarget>();
  const rows = pastAnswers(savedCommands, sessionAnsweredCommands).map((answer): GlassTaskListRow => {
    const { key, at, saved, session } = answer;
    const title = saved?.question ?? session?.command.question ?? 'Past request';
    const presentation = pastRequest(answer);
    const toggle = () => setExpanded((current) => (current === key ? undefined : key));
    if (expanded === key) {
      const target = pastConversation(answer, scope.sessionId);
      return {
        key,
        open: true,
        node: (
          <OpenPastRequest
            answer={answer}
            title={title}
            scope={scope}
            onCollapse={toggle}
            onChat={target && (() => setConversation(target))}
            onReply={
              target?.reviewKey
                ? (itemId) =>
                    setConversation({
                      ...target,
                      replyTo: {
                        key: target.reviewKey!,
                        text: title,
                        image: presentation.items?.find((item) => item.id === itemId)?.image ?? presentation.image,
                      },
                    })
                : undefined
            }
          />
        ),
      };
    }
    const gameId = saved?.game_id ?? (session && 'game_id' in session.command ? session.command.game_id : 'core');
    const decision = saved?.decision_id ?? session?.command.decision_id ?? '';
    const round = session?.command.taskRound ?? rounds?.find((item) => roundAsks(item, decision))?.round;
    return {
      key,
      node: (
        <GlassTaskCard
          kind="Image"
          question={title}
          optionCount={0}
          requestPast
          requestBadge={presentation.badge}
          media={<TaskThumbnail image={presentation.image} cover={gameCovers.get(gameId)} kind="Image" />}
          meta={
            scope.scope === 'all'
              ? gameTitles.get(gameId)
              : [round ? `Round ${round}` : undefined, reviewAge(at)].filter(Boolean).join(' · ')
          }
          openLabel={`Open past request: ${title}`}
          onOpen={toggle}
        />
      ),
    };
  });
  return {
    past: { label: 'Past Requests', count: rows.length, rows },
    conversation: conversation && (
      <TicketConversation
        ticket={conversation}
        creatorId={scope.creatorId}
        onClose={() => setConversation(undefined)}
      />
    ),
  };
}

function pastAnswers(saved: AnsweredCommand[], sent: SessionAnsweredCommand[]): PastAnswer[] {
  const paired = pairLedgerAnswers(
    saved.map(({ review }) => review),
    sent,
  );
  return buildAnswerRows([], [], saved, sent)
    .flatMap((row): PastAnswer[] => {
      if (row.kind === 'saved-command') {
        const entry = row.item.review;
        // An answer sent from here names every option it picked; the ledger's own words stand in for the others.
        const choice = row.choice === null ? undefined : (row.choice ?? ledgerChoice(entry));
        return [{ key: row.key, at: entry.at, saved: entry, session: paired.get(entry.id), choice }];
      }
      if (row.kind !== 'session-command') return [];
      return [{ key: row.key, at: row.item.at, session: row.item, choice: row.item.review?.choice }];
    })
    .sort((a, b) => (b.at ?? '').localeCompare(a.at ?? ''));
}

function OpenPastRequest({
  answer: { saved, session, choice },
  title,
  scope,
  onCollapse,
  onChat,
  onReply,
}: {
  answer: PastAnswer;
  title: string;
  scope: AnsweredScope;
  onCollapse(): void;
  onChat?(): void;
  onReply?(itemId?: string): void;
}) {
  const everyGame = scope.scope === 'all';
  const chat = onChat && <RequestChatButton iconOnly={!everyGame} onClick={onChat} />;
  const actions = (
    <>
      {!everyGame && chat}
      <GlassOrb size="sm" aria-label="Collapse" onClick={onCollapse}>
        <ReviewGlyph name="collapse" />
      </GlassOrb>
    </>
  );
  return (
    <div className="review-request-frame">
      {everyGame && chat}
      {session?.review ? (
        <ReviewCommandCard
          command={session.command}
          creatorId={scope.creatorId}
          answer={session.review}
          readOnly
          actions={actions}
          onAnswered={() => {}}
          onReply={onReply}
        />
      ) : saved ? (
        <HistoricalReviewCard
          title={title}
          rowKey={`answered:answer:${saved.id}`}
          entry={saved}
          choice={choice}
          note={ledgerSummary(saved)}
          actions={actions}
          onReply={onReply}
        />
      ) : null}
    </div>
  );
}

function pastConversation({ saved, session }: PastAnswer, sessionId?: string): ConversationTarget | undefined {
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

function pastRequest({ saved, session, choice }: PastAnswer) {
  const draft = session?.review && commandCardDraft(session.review);
  const picked = choice && choiceLabel(choice);
  const judged = draft
    ? reviewOutcome(draft)
    : saved?.dislikes.some(({ reason }) => reason?.startsWith('Needs changes'))
      ? 'changes'
      : saved?.likes.length
        ? 'up'
        : saved?.dislikes.length
          ? 'down'
          : undefined;
  const verdict = picked === 'Needs changes' ? 'changes' : judged;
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
