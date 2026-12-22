import { useEffect, useState, type ReactNode } from 'react';
import { Conversation } from '../build-chat/Conversation';
import { TicketModel } from '../energy/TicketModel';
import { ConversationReviews } from './ConversationReviews';
import { CoreMessages, Message } from './TicketConversationMessages';
import { TICKET_STATUS, TicketMedia } from './TicketDetail';
import { TicketChatHeader, TicketChatTabs } from './TicketChatHeader';
import { TicketComposerDock, type TicketReviewLayout } from './TicketReviewLayout';
import { TicketWorkflow } from './TicketWorkflow';
import { TicketHeading, TicketWindowSide } from './TicketWindow';
import type { useTicketConversationData } from './useTicketConversationData';
import { GlassStatus, GlassWorkCard } from '../../components/glass';
import { GlassReviewDesktopHeading } from '../../components/glass/GlassReviewThread';
import { useTicketReviewHeader } from './useTicketReviewHeader';
import type { ConversationTarget } from './review-conversation-target';
import type { TicketTaskDetails } from './TicketConversation';

function TicketTabTask({
  title,
  image,
  header,
  onSelect,
}: {
  title: string;
  image?: string;
  header: ReturnType<typeof useTicketConversationData>['header'];
  onSelect(): void;
}) {
  const { percent, detail } = header;
  const tone = percent === 100 ? 'done' : 'work';
  const status = detail?.status && TICKET_STATUS[detail.status];
  return (
    <GlassWorkCard
      variant="activity"
      className="ticket-review-task"
      title={detail?.title ?? title}
      image={image}
      progress={percent}
      onSelect={onSelect}
      progressTone={tone}
      status={status && <GlassStatus tone={tone}>{status}</GlassStatus>}
      detail={detail?.summary ?? detail?.activity ?? undefined}
    />
  );
}

export function TicketConversationBody({
  ticket,
  creatorId,
  showArtifacts,
  reviewVoice,
  modal,
  onClose,
  desktop,
  tab,
  setTab,
  layout,
  data,
  id,
}: {
  ticket: ConversationTarget;
  creatorId?: string;
  showArtifacts: boolean;
  reviewVoice?: ReactNode;
  modal?: TicketTaskDetails;
  onClose(): void;
  desktop: boolean;
  tab: 'chat' | 'ticket' | 'reviews';
  setTab(tab: 'chat' | 'ticket' | 'reviews'): void;
  layout: TicketReviewLayout;
  data: ReturnType<typeof useTicketConversationData>;
  id: string;
}) {
  const {
    header,
    latestImage,
    canReadReviews,
    artifacts,
    chat,
    history,
    messages,
    composer,
    conversation,
    sending,
    sendError,
    resend,
    showConversationError,
  } = data;
  const { game, count } = useTicketReviewHeader(ticket, creatorId);
  const [showDetails, setShowDetails] = useState(false);
  useEffect(() => {
    if (
      layout.jump &&
      layout.tab === 'chat' &&
      !document.getElementById(layout.sourceId(layout.jump)) &&
      history.hasOlder &&
      !history.loadingOlder
    )
      void history.loadOlder();
  }, [layout.jump, layout.tab, layout.sourceId, history.hasOlder, history.loadingOlder, history.loadOlder]);
  return (
    <>
      {/* TicketChatHistory.dc.html line 39; the desktop board has no glows. */}
      <div className="ogm-board history-part">
        <div className="glows" aria-hidden="true">
          <i />
          <i />
          <i />
          <i />
        </div>
      </div>
      {game ? (
        desktop ? (
          <GlassReviewDesktopHeading
            title={game.title}
            accessibleTitle={ticket.title}
            titleId={id}
            image={game.coverUrl ?? latestImage}
            count={count}
            onClose={onClose}
          />
        ) : (
          <TicketChatHeader
            title={game.title}
            accessibleTitle={ticket.title}
            titleId={id}
            image={game.coverUrl ?? latestImage}
            requestsElsewhere={count}
            onBack={onClose}
          />
        )
      ) : (
        <TicketHeading
          ticket={ticket}
          titleId={id}
          creatorId={creatorId}
          header={header}
          image={latestImage}
          desktop={desktop}
          onClose={onClose}
        />
      )}
      {reviewVoice}
      {!desktop && !('source' in ticket) && <TicketChatTabs tab={tab === 'chat' ? 'chat' : 'ticket'} onTab={setTab} />}
      {/* One tree on both sizes, so a rotated tablet keeps its draft. */}
      <div className={desktop ? 'tkm-b rvs' : 'ticket-window-flat'}>
        {desktop && !('source' in ticket) && (
          <aside className="tkm-side">
            <TicketTabTask
              title={ticket.title}
              image={latestImage ?? game?.coverUrl ?? undefined}
              header={header}
              onSelect={() => setShowDetails((current) => !current)}
            />
            {showDetails && modal && (
              <div className="activity-ticket-details">{modal(id + '-task', () => setShowDetails(false))}</div>
            )}
            {showDetails && !modal && game && (
              <TicketHeading
                ticket={ticket}
                titleId={id + '-task'}
                creatorId={creatorId}
                header={header}
                image={latestImage}
                desktop
                onClose={() => setShowDetails(false)}
                closeLabel="Close ticket details"
              />
            )}
            {showDetails && !modal && (
              <>
                {creatorId && <TicketModel {...ticket} activity={showArtifacts} />}
                <TicketWindowSide gameId={ticket.gameId} ticket={ticket.ticket} creatorId={creatorId} header={header} />
              </>
            )}
            <div ref={layout.setList} />
          </aside>
        )}
        {!desktop && tab !== 'chat' && !('source' in ticket) && (
          <div className="tab-list task-content">
            <TicketTabTask
              title={ticket.title}
              image={latestImage ?? game?.coverUrl ?? undefined}
              header={header}
              onSelect={() => setShowDetails((current) => !current)}
            />
            {showConversationError && <p role="alert">Could not load this conversation.</p>}
            {tab === 'ticket' && showDetails && game && (
              <TicketHeading
                ticket={ticket}
                titleId={id + '-task'}
                creatorId={creatorId}
                header={header}
                image={latestImage}
                desktop={false}
                onClose={() => setShowDetails(false)}
                closeLabel="Close ticket details"
              />
            )}
            {tab === 'ticket' && showDetails && (
              <TicketWorkflow {...ticket} creatorId={creatorId} activity={showArtifacts} />
            )}
            <div ref={layout.setList} />
            {showArtifacts &&
              tab === 'reviews' &&
              canReadReviews &&
              artifacts.isFetchedAfterMount &&
              artifacts.isSuccess && <TicketMedia media={artifacts.data.media} />}
          </div>
        )}
        <div
          key="chat"
          hidden={!desktop && tab !== 'chat'}
          className={desktop ? 'tkm-chat chat' : 'ticket-chat-column'}
        >
          <Conversation
            firstKey={tab === 'chat' ? `${history.loadingOlder}:${messages[0]?.id}` : undefined}
            latestRequest={layout.latestRequest}
            jumpTarget={tab === 'chat' && layout.jump ? layout.sourceId(layout.jump) : undefined}
            onJumpResolved={layout.clearJump}
            onNearTop={tab === 'chat' && history.hasOlder ? () => void history.loadOlder() : undefined}
            beforeComposer={<TicketComposerDock composer={composer} />}
            logClassName="build-chat-messages thread history-thread"
          >
            {tab === 'chat' &&
              chat &&
              !('source' in ticket) &&
              !canReadReviews &&
              messages.map((message, index) => (
                <Message
                  key={message.id ?? index}
                  message={message}
                  sending={sending}
                  onRetry={(failed) => void resend(failed)}
                />
              ))}
            {tab === 'chat' && chat && 'source' in ticket && (
              <CoreMessages
                messages={messages}
                ticket={ticket}
                creatorId={creatorId}
                sending={sending}
                onRetry={(message) => void resend(message)}
                onAnswered={() => void conversation.refetch()}
              />
            )}
            {tab !== 'ticket' && !conversation.isFetchedAfterMount && <p role="status">Loading conversation…</p>}
            {tab === 'chat' && showConversationError && <p role="alert">Could not load this conversation.</p>}
            {tab === 'chat' && history.loadingOlder && <p role="status">Loading earlier messages…</p>}
            {tab === 'chat' && chat?.workerUnavailable && <p role="alert">Worker updates are unavailable.</p>}
            {tab === 'chat' && chat && messages.length === 0 && <p>No messages yet.</p>}
            {!('source' in ticket) && canReadReviews && (
              <div style={{ display: 'contents' }}>
                <ConversationReviews
                  gameId={ticket.gameId}
                  ticket={ticket.ticket}
                  creatorId={creatorId}
                  recentAnswer={ticket.recentAnswer}
                  messages={messages}
                  renderMessage={(message) => (
                    <Message message={message} sending={sending} onRetry={(failed) => void resend(failed)} />
                  )}
                  onAnswered={() => {
                    setTab('chat');
                    void conversation.refetch();
                  }}
                  inline
                  visible
                  showEmpty={tab === 'reviews'}
                />
              </div>
            )}
          </Conversation>
        </div>
      </div>
      {tab === 'chat' && !conversation.isError && sendError && (
        <p role="alert">Message delivery could not be confirmed. Try again.</p>
      )}
    </>
  );
}
