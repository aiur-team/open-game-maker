import { createPortal } from 'react-dom';
import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { GlassButton, GlassChatMessage, GlassChatStep, GlassStatus } from '../../components/glass';
import { useSession } from '../../lib/api/session';
import { blobUrl } from '../../lib/blob-url';
import { apiMediaProps } from '../../lib/api/origin';
import { rowFor } from '../build-chat/rows';
import { AttachmentNames } from '../build-chat/rows/TextRow';
import type { StreamedChatMessage } from '../build-chat/stream';
import { useCoreReviewCommands } from '../commands-inbox/commands';
import { withoutLinks } from '../commands-inbox/review';
import { CoreAnswerRow } from './CoreAnswerRow';
import { choiceLabel, choiceTone } from './decision-choice';
import { HistoryCommandCard } from './HistoryCommandCard';
import { commandSource, type CoreReviewCommand, type ReviewCommand } from './review-command';
import type { ConversationTarget } from './review-conversation-target';
import { readSessionCommands, rememberScopedAnswer, scopedAnswerKey, type SentReview } from './useAnsweredReviews';
import { GlassReplyButton, GlassReplyMessage, type GlassReplyQuote } from '../../components/glass/GlassReviewThread';
import { useReviewLayout } from './TicketReviewLayout';
import { decodeReply, plainWords } from './ticket-reply';
import { commandReviewKey, sameRequestKey } from './review-row-key';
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
  /** The line of the task's build chat this message is, when it came from there. */
  row?: StreamedChatMessage;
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
  const active = visible.find((command) => sameRequestKey(layout?.activeKey, commandReviewKey(command))) ?? visible[0];
  const setCount = layout?.setRequestCount;
  // Before the paint that shows the request, as in ConversationReviews.
  useLayoutEffect(() => {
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
        const answered = allowed && message.review ? answerFor(message.review) : undefined;
        if (answered?.review)
          return <CoreAnswerRow key={commandReviewKey(answered.command)} answer={answered} creatorId={creatorId} />;
        const choice = allowed && message.review ? (label ? `Picked ${label}` : undefined) : undefined;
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
        .map((answer) => (
          <CoreAnswerRow key={commandReviewKey(answer.command)} answer={answer} creatorId={creatorId} />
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

/** The creator's reply, under the message or request it quotes; a tap shows that source in the chat. */
export function QuotedReply({ quote, children }: { quote: GlassReplyQuote; children: ReactNode }) {
  const layout = useReviewLayout();
  return (
    <GlassReplyMessage quote={quote} onSource={() => layout?.showInChat(quote.key)}>
      {children}
    </GlassReplyMessage>
  );
}

export function Message({
  message,
  choice,
  sending,
  rows = [],
  onRetry,
}: Omit<MessageProps, 'messages'> & {
  message: TicketMessage;
  choice?: string;
  /** The build chat this message's row came from: a request's row finds its pictures there. */
  rows?: StreamedChatMessage[];
}) {
  const layout = useReviewLayout();
  const { row } = message;
  const media = row?.media;
  const Row = row && (row.kind !== 'text' || row.actor === 'system') ? rowFor(row.kind) : undefined;
  const reply = message.actor === 'creator' ? decodeReply(message.text) : undefined;
  const key = `message:${message.id ?? message.at ?? message.text}`;
  if (Row && !media) return <Row message={row!} messages={rows} />;
  if (message.kind === 'step')
    return (
      <GlassChatStep state="done" className="build-chat-row step">
        {message.text}
      </GlassChatStep>
    );
  const bubble = Row ? (
    <Row message={row!} messages={rows} />
  ) : (
    <GlassChatMessage
      tone={message.actor === 'creator' ? 'self' : 'agent'}
      className={`build-chat-row text msg ${message.actor === 'creator' ? 'me' : 'a'}`}
      text={reply?.text ?? message.text}
      data-optimistic={row?.optimistic || undefined}
    >
      {choice && (
        <GlassStatus tone={choiceTone(choice)} title={choiceLabel(choice)}>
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
      <AttachmentNames attachments={row?.attachments} hideImages={Boolean(message.images?.length)} />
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
  if (message.actor === 'creator') return reply ? <QuotedReply quote={reply.quote}>{bubble}</QuotedReply> : bubble;
  return (
    <div className="mrow" id={layout.sourceId(key)}>
      {bubble}
      <GlassReplyButton
        onReply={() =>
          layout.beginReply({
            key,
            text: plainWords(message.text) || 'Picture',
            image: blobUrl(message.images?.[0]?.id ?? (row?.kind === 'clip' ? media?.poster_id : media?.id)),
          })
        }
      />
    </div>
  );
}
