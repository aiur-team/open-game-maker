import { Fragment, useEffect } from 'react';
import { GlassButton } from '../../components/glass';
import { MessageRows } from '../build-chat/MessageList';
import type { StreamedChatMessage } from '../build-chat/stream';
import { ConversationReviews } from './ConversationReviews';
import { useTaskThread } from './TaskScope';
import { joinBuildChat, orderThread } from './ticket-thread';
import { CoreMessages, Message, type TicketMessage } from './TicketConversationMessages';
import { useReviewLayout } from './TicketReviewLayout';

/** What was said and decided on a task, oldest first: its own thread together with the rows of its build chat. */
export function TaskThread({
  jobId,
  rows = [],
  thinking,
}: {
  jobId?: string;
  rows?: StreamedChatMessage[];
  /** An answer to the creator's last message is on its way. */
  thinking?: boolean;
}) {
  const layout = useReviewLayout();
  const thread = useTaskThread();
  const jump = layout?.jump;
  const sourceId = layout?.sourceId;
  const history = thread?.data.history;
  // A jump to a line that is not read yet pages back until it is.
  useEffect(() => {
    if (!jump || !sourceId || !history?.hasOlder || history.loadingOlder) return;
    if (!document.getElementById(sourceId(jump))) void history.loadOlder();
  }, [jump, sourceId, history?.hasOlder, history?.loadingOlder, history?.loadOlder]);
  if (!thread || !history) return <MessageRows messages={rows} thinking={thinking} />;

  const { target, creatorId, data } = thread;
  const { chat, sending, loading, failed, canReadReviews } = data;
  const messages = joinBuildChat(data.messages, rows, history.hasOlder);
  const onRetry = (message: { text: string; id: string }) => {
    layout?.followLatest();
    void data.resend(message);
  };
  const line = (message: TicketMessage) => (
    <Message message={message} rows={rows} sending={sending} onRetry={onRetry} />
  );
  return (
    <>
      {'source' in target ? (
        chat && (
          <CoreMessages
            messages={messages}
            ticket={target}
            creatorId={creatorId}
            sending={sending}
            onRetry={onRetry}
            onAnswered={data.refetch}
          />
        )
      ) : canReadReviews ? (
        <ConversationReviews
          gameId={target.gameId}
          ticket={target.ticket}
          creatorId={creatorId}
          jobId={jobId}
          recentAnswer={target.recentAnswer}
          messages={messages}
          renderMessage={line}
          onAnswered={data.refetch}
        />
      ) : (
        orderThread<never>(messages, []).map((entry) => <Fragment key={entry.key}>{line(entry.item)}</Fragment>)
      )}
      <MessageRows messages={[]} thinking={thinking} />
      {loading && <p role="status">Loading conversation…</p>}
      {failed && (
        <p role="alert">
          {messages.length ? 'Some messages could not be loaded.' : 'Could not load this conversation.'}
        </p>
      )}
      {data.reloadOlder && (
        <div role="alert">
          <p>Earlier messages could not be loaded.</p>
          <GlassButton size="sm" aria-label="Reload earlier messages" onClick={data.reloadOlder}>
            Reload
          </GlassButton>
        </div>
      )}
      {history.loadingOlder && <p role="status">Loading earlier messages…</p>}
      {chat?.workerUnavailable && <p role="alert">Worker updates are unavailable.</p>}
      {chat && messages.length === 0 && <p>No messages yet.</p>}
      {data.sendError && <p role="alert">Message delivery could not be confirmed. Try again.</p>}
    </>
  );
}
