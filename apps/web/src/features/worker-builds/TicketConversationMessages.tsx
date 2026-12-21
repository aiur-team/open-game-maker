import { createPortal } from 'react-dom';
import { useEffect, useRef } from 'react';
import { GlassButton, GlassChatMessage, GlassChatStep, GlassStatus } from '../../components/glass';
import { useSession } from '../../lib/api/session';
import { blobUrl } from '../../lib/blob-url';
import { apiMediaProps } from '../../lib/api/origin';
import { useCoreReviewCommands } from '../commands-inbox/commands';
import { withoutLinks } from '../commands-inbox/review';
import { DecisionRow } from './ConversationReviewRows';
import { choiceLabel } from './decision-choice';
import { HistoryCommandCard } from './HistoryCommandCard';
import { commandSource, type CoreReviewCommand, type ReviewCommand } from './review-command';
import type { ConversationTarget } from './review-conversation-target';
import { decisionImage } from './ticket-thread';
import { readSessionCommands, rememberScopedAnswer, scopedAnswerKey, type SentReview } from './useAnsweredReviews';
import { GlassReplyButton, GlassReplyMessage } from '../../components/glass/GlassReviewThread';
import { useReviewLayout } from './TicketReviewLayout';
import { decodeReply } from './ticket-reply';
import { commandReviewKey } from './review-row-key';
import { decisionIdentity, historySendScope, sameDecision, useHistorySending, withSending } from './useHistorySending';

export type TicketMessage = {
  text: string;
  actor?: 'creator';
  /** Worker run history uses steps for non-message actions. */
  kind?: 'step';
  pending?: boolean;
  id?: string;
  images?: { name: string; id: string }[];
  review?: { decisionId: string; version: number; selectedLabel?: string };
  at?: string;
  /** The decision this message repeats; its row replaces everything but the creator's own words. */
  decision?: { id: string; notes?: string };
};
type CoreTicket = Extract<ConversationTarget, { source: 'core' }>;
type MessageProps = {
  messages: TicketMessage[];
  sending: boolean;
  onRetry(message: { text: string; id: string }): void;
};

export function CoreMessages({
  ticket,
  creatorId,
  onAnswered,
  ...props
}: MessageProps & { ticket: CoreTicket; creatorId?: string; onAnswered(): void }) {
  const layout = useReviewLayout();
  const { data: session } = useSession();
  const allowed = Boolean(creatorId && session?.user?.id === creatorId);
  const sessionId = session?.session?.id;
  const { commands } = useCoreReviewCommands(allowed ? creatorId : undefined, sessionId);
  const scope = JSON.stringify(['core', creatorId, session?.user?.id, sessionId, ticket.daemon, ticket.ticket]);
  const lockScope = historySendScope(creatorId, sessionId, ticket.daemon === 'pc' ? 'core:pc' : 'core', ticket.ticket);
  const currentScope = useRef(scope);
  currentScope.current = scope;
  const { sending, answers: completed, retain, release, complete } = useHistorySending<CoreReviewCommand>(lockScope);
  const scoped = (command: ReviewCommand) =>
    'source' in command &&
    commandSource(command) === (ticket.daemon === 'pc' ? 'core:pc' : 'core') &&
    command.ticket === ticket.ticket;
  const recent = ticket.recentAnswer;
  const answers = allowed
    ? readSessionCommands(scopedAnswerKey(creatorId!, sessionId)).filter(({ command }) => scoped(command))
    : [];
  if (allowed)
    for (const answer of completed)
      if (scoped(answer.command) && !answers.some(({ command }) => sameCommand(command, answer.command)))
        answers.push(answer);
  if (allowed && recent?.kind === 'command' && recent.sessionId === sessionId && scoped(recent.command)) {
    if (!answers.some(({ command }) => sameCommand(command, recent.command))) answers.push(recent);
  }
  const answerFor = (review: NonNullable<TicketMessage['review']>) =>
    answers.find(({ command }) => command.decision_id === review.decisionId && command.version === review.version);
  const isAnswered = (command: CoreReviewCommand) =>
    answers.some((answer) => sameCommand(answer.command, command)) ||
    props.messages.some(
      ({ review }) => review?.decisionId === command.decision_id && review.version === command.version,
    );
  const pending = withSending(commands.filter(scoped), sending).filter(
    (command) => sending.some((held) => sameDecision(held, command)) || !isAnswered(command),
  );
  const visible = pending.filter((command) => !isAnswered(command));
  const active = visible.find((command) => commandReviewKey(command) === layout?.activeKey) ?? visible[0];
  const setCount = layout?.setRequestCount;
  useEffect(() => {
    setCount?.(visible.length);
    return () => setCount?.(0);
  }, [setCount, visible.length]);
  const remember = (command: CoreReviewCommand, review: SentReview, ledgerPending = false) => {
    if (!allowed) return;
    rememberScopedAnswer(creatorId!, sessionId, command, review, ledgerPending);
    complete({ command, review, ...(ledgerPending ? { localChoice: true, awaitingLedger: true } : {}) });
    if (currentScope.current !== scope) return;
    onAnswered();
  };
  return (
    <>
      {props.messages.map((message, index) => {
        const label = allowed && message.review?.selectedLabel ? withoutLinks(message.review.selectedLabel) : '';
        const choice =
          allowed && message.review
            ? answerFor(message.review)?.review?.choice || (label ? `Picked ${label}` : undefined)
            : undefined;
        return <Message key={message.id ?? index} message={message} choice={choice} {...props} />;
      })}
      {answers
        .filter(
          ({ command, review }) =>
            review?.choice &&
            !props.messages.some(
              (message) =>
                message.review?.decisionId === command.decision_id && message.review.version === command.version,
            ),
        )
        .map(({ command, review, at }) => (
          <DecisionRow
            key={`${command.decision_id}:${command.version}`}
            rowKey={commandReviewKey(command)}
            title={command.question}
            choice={review?.choice && choiceLabel(review.choice)}
            facts={['You', review?.notes]}
            at={at}
            image={decisionImage({ command, review, at }, undefined)}
          />
        ))}
      {(layout ? (active ? [active] : []) : pending).map((command) => {
        const card = (
          <div
            id={layout?.sourceId(commandReviewKey(command))}
            key={JSON.stringify([scope, ...decisionIdentity(command).slice(0, -1)])}
            hidden={isAnswered(command)}
          >
            <fieldset
              disabled={sending.some((held) => sameDecision(held, command))}
              style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }}
            >
              <HistoryCommandCard
                command={command}
                creatorId={creatorId}
                {...layout?.draftProps(scope, commandReviewKey(command))}
                collapsed={layout?.collapsed}
                onToggleCollapsed={layout ? () => layout.setCollapsed(!layout.collapsed) : undefined}
                pendingCount={visible.length}
                onSend={(current) => ({
                  start: () => retain(current as CoreReviewCommand),
                  settled: () => release(current as CoreReviewCommand),
                  result: (review, pending) => remember(current as CoreReviewCommand, review, pending),
                })}
                onAnswered={() => {}}
              />
            </fieldset>
          </div>
        );
        return layout?.dock ? createPortal(card, layout.dock) : card;
      })}
    </>
  );
}

function sameCommand(left: ReviewCommand, right: ReviewCommand): boolean {
  return commandSource(left) === commandSource(right) && sameDecision(left, right);
}

export function Message({
  message,
  choice,
  sending,
  onRetry,
}: Omit<MessageProps, 'messages'> & { message: TicketMessage; choice?: string }) {
  const layout = useReviewLayout();
  const reply = message.actor === 'creator' ? decodeReply(message.text) : undefined;
  const key = `message:${message.id ?? message.at ?? message.text}`;
  if (message.kind === 'step')
    return (
      <GlassChatStep state="done" className="build-chat-row step">
        {message.text}
      </GlassChatStep>
    );
  const bubble = (
    <GlassChatMessage
      tone={message.actor === 'creator' ? 'self' : 'agent'}
      className={`build-chat-row text msg ${message.actor === 'creator' ? 'me' : 'a'}`}
    >
      {reply?.text ?? message.text}
      {choice && (
        <GlassStatus tone="done" title={choiceLabel(choice)}>
          {choiceLabel(choice)}
        </GlassStatus>
      )}
      {message.images?.map((image) => (
        <img
          key={image.id}
          className="ticket-conversation-image"
          {...apiMediaProps(blobUrl(image.id))}
          alt={image.name}
        />
      ))}
      {message.pending && (
        <>
          {' '}
          (delivery unconfirmed){' '}
          {message.id && (
            <GlassButton size="sm" disabled={sending} onClick={() => onRetry({ text: message.text, id: message.id! })}>
              Retry
            </GlassButton>
          )}
        </>
      )}
    </GlassChatMessage>
  );
  if (!layout) return bubble;
  if (message.actor === 'creator')
    return reply ? (
      <GlassReplyMessage quote={reply.quote} onSource={() => layout.showInChat(reply.quote.key)}>
        {bubble}
      </GlassReplyMessage>
    ) : (
      bubble
    );
  return (
    <div className="mrow" id={layout.sourceId(key)}>
      {bubble}
      <GlassReplyButton
        onReply={() => layout.beginReply({ key, text: message.text, image: blobUrl(message.images?.[0]?.id) })}
      />
    </div>
  );
}
