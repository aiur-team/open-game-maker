import { useCallback, useState, type ReactNode } from 'react';
import type { MemberJob } from '@ogm/contracts';
import { GlassPlayButton, GlassTicketWindowHeader } from '../../components/glass';
import { Conversation } from '../build-chat/Conversation';
import { JobChat } from '../build-chat/JobChat';
import type { StreamedChatMessage } from '../build-chat/stream';
import type { ConversationTarget } from './review-conversation-target';
import { TaskDetails } from './TaskDetails';
import { TaskLinks } from './TaskLinks';
import { TaskScope } from './TaskScope';
import { TaskThread } from './TaskThread';
import { TicketChatHeader, TicketChatTabs } from './TicketChatHeader';
import { useTicketReviewLayout, type TaskTab } from './TicketReviewLayout';
import { useRequestsElsewhere, useTaskPicture } from './useTaskHeader';
import { shownTaskDetail } from './ticket-details-adapter';
import { useTaskDetail, useTaskRead } from './useTaskReads';
import { useTicketConversationData } from './useTicketConversationData';
import { WindowMenuLink } from './WindowMenuLink';

export function TicketConversationBody({
  ticket,
  creatorId,
  showArtifacts,
  initialTab,
  reviewVoice,
  desktop,
  job,
  ready,
  titleId,
  onOpen,
  onClose,
}: {
  ticket: ConversationTarget;
  creatorId?: string;
  showArtifacts: boolean;
  initialTab: TaskTab;
  reviewVoice?: ReactNode;
  desktop: boolean;
  job?: MemberJob;
  /** Whether `job` is final: until then the message bar waits, since the build brings its own. */
  ready: boolean;
  titleId: string;
  onOpen(related: ConversationTarget): void;
  onClose(): void;
}) {
  // Core tickets have messages only.
  const task = 'source' in ticket ? undefined : ticket;
  const [openTab, setTab] = useState<TaskTab>(ticket.reviewKey || ticket.replyTo ? 'chat' : initialTab);
  // A wide window shows the messages beside the details, so turning the tablet must not leave them, or end a call there.
  if (desktop && openTab !== 'chat') setTab('chat');
  const tab = desktop || !task ? 'chat' : openTab;
  const layout = useTicketReviewLayout(tab, setTab, ticket.reviewKey ?? ticket.replyTo?.key, ticket.replyTo);
  const data = useTicketConversationData(ticket, creatorId, tab === 'chat');
  const read = useTaskRead(task, creatorId, showArtifacts);
  const detail = shownTaskDetail(task, useTaskDetail(read), data.chat && data.history);
  const [rows, setRows] = useState<StreamedChatMessage[]>([]);
  const keepRows = useCallback((_job: string, messages: StreamedChatMessage[]) => setRows(messages), []);
  const count = useRequestsElsewhere(ticket, creatorId);
  const canRead = data.loading ? undefined : data.canReadReviews;
  const picture = useTaskPicture(ticket, creatorId, { read, detail, rows, canRead });
  const title = detail.data?.title ?? job?.plan.title ?? ticket.title;
  const game = task && `/g/${encodeURIComponent(task.gameId)}`;
  const details = task && (
    <TaskDetails
      task={task}
      creatorId={creatorId}
      read={read}
      detail={detail}
      refused={data.failed && !data.canReadReviews}
      onOpen={onOpen}
    >
      <div className="ogm-board ogm-task-links">
        <GlassPlayButton href={game!} />
        <a className="orb" href={`${game}?mode=edit`} aria-label="Open game conversation">
          {/* TicketChat.dc.html line 25's own bubble. */}
          <svg
            viewBox="0 0 24 24"
            width="20"
            height="20"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M4 5h16v11H9l-5 4V5z" />
          </svg>
        </a>
        <TaskLinks gameId={task.gameId} ticket={task.ticket} detail={detail.data} />
      </div>
    </TaskDetails>
  );
  return (
    <TaskScope
      keeps
      layout={layout}
      thread={{ target: ticket, creatorId, data, inCall: reviewVoice != null, settling: !ready }}
    >
      {/* TicketChatHistory.dc.html line 39; the desktop board has no glows. */}
      <div className="ogm-board history-part">
        <div className="glows" aria-hidden="true">
          <i />
          <i />
          <i />
          <i />
        </div>
      </div>
      {desktop ? (
        <GlassTicketWindowHeader
          titleId={titleId}
          title={title}
          {...picture}
          menu={<WindowMenuLink count={count} />}
          onClose={onClose}
        />
      ) : (
        <TicketChatHeader title={title} titleId={titleId} {...picture} requestsElsewhere={count} onBack={onClose} />
      )}
      {reviewVoice}
      {!desktop && task && <TicketChatTabs tab={tab} onTab={setTab} />}
      {/* One tree on both sizes, so a rotated tablet keeps its draft. */}
      <div className={desktop ? 'tkm-b rvs' : 'ticket-window-flat'}>
        {desktop && <aside className="tkm-side">{details}</aside>}
        {!desktop && tab === 'ticket' && <div className="tab-list">{details}</div>}
        <div
          key="chat"
          hidden={!desktop && tab !== 'chat'}
          className={desktop ? 'tkm-chat chat' : 'ticket-chat-column'}
        >
          {job ? (
            <JobChat job={job} title={title} onClose={onClose} onMessages={keepRows} />
          ) : (
            <Conversation composer={ready ? data.composer : undefined}>
              <TaskThread />
            </Conversation>
          )}
        </div>
      </div>
    </TaskScope>
  );
}
