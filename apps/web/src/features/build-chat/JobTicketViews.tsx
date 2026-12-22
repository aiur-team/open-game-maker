import { useEffect, useState, type ReactNode } from 'react';
import type { MemberJob } from '@ogm/contracts';

import { GlassPinnedNav } from '../../components/glass';
import { useSession } from '../../lib/api/session';
import { usePanelNavigation } from '../editor/panel-navigation';
import { TaskDetails } from '../worker-builds/TaskDetails';
import { TaskLinks } from '../worker-builds/TaskLinks';
import { useTaskThread, type TaskThreadData } from '../worker-builds/TaskScope';
import { TicketChatHeader, TicketChatTabs } from '../worker-builds/TicketChatHeader';
import { useReviewLayout, useTicketReviewLayout, type TaskTab } from '../worker-builds/TicketReviewLayout';
import { useTaskPicture } from '../worker-builds/useTaskHeader';
import { useTaskDetail, useTaskRead } from '../worker-builds/useTaskReads';
import { useTicketConversationData } from '../worker-builds/useTicketConversationData';
import { openTask } from './conversation';
import type { StreamedChatMessage } from './stream';

/**
 * The task a build chat belongs to, in the editor and the dock: the same thread, requests and details as its window.
 * Inside that window the task is already shown, so the chat keeps the window's.
 */
export function useJobTicketViews(
  job: MemberJob | undefined,
  heading: boolean,
  headerActions: ReactNode,
  visible: boolean | undefined,
  messages: readonly StreamedChatMessage[],
) {
  const outerLayout = useReviewLayout();
  const outerThread = useTaskThread();
  const { closeChat } = usePanelNavigation();
  const { data: session } = useSession();
  const creatorId = session?.user?.id;
  const editorHeader = !heading && visible !== undefined;
  // Closed, the panel editor still shows the chat's composer (#3329): no ticket header, and the thread's tab counts.
  const closed = editorHeader && !visible;
  const task =
    outerLayout || closed || !job || job.aiurIssueNumber == null
      ? undefined
      : { gameId: job.gameId, ticket: String(job.aiurIssueNumber), title: job.plan.title };
  const [tab, setTab] = useState<TaskTab>('chat');
  const layout = useTicketReviewLayout(task ? tab : 'chat', setTab);
  const data = useTicketConversationData(task, creatorId, tab === 'chat');
  const read = useTaskRead(task, creatorId);
  const detail = useTaskDetail(read);
  const picture = useTaskPicture(task, creatorId, {
    detail: detail.data,
    rows: messages,
    canRead: data.canReadReviews,
  });
  const scope = JSON.stringify([creatorId, session?.session?.id, job?.gameId, job?.aiurIssueNumber, job?.id]);
  const { setReply } = layout;
  useEffect(() => {
    setTab('chat');
    setReply(undefined);
  }, [scope, setReply]);

  const thread: TaskThreadData | undefined = task && { target: task, creatorId, data };
  const tabs = task && <TicketChatTabs tab={tab} onTab={setTab} />;
  const navigation =
    task && editorHeader ? (
      <>
        <TicketChatHeader title={detail.data?.title ?? task.title} {...picture} onBack={closeChat} />
        {tabs}
      </>
    ) : (
      !closed &&
      (tabs || (!heading && headerActions)) && (
        <GlassPinnedNav className="build-chat-tabs">
          {tabs}
          {!heading && headerActions}
        </GlassPinnedNav>
      )
    );
  return {
    layout: outerLayout ?? layout,
    thread: outerThread ?? thread,
    navigation,
    content: task && tab === 'ticket' && (
      <div className="tab-list">
        <TaskDetails
          key={scope}
          task={task}
          creatorId={creatorId}
          read={read}
          detail={detail}
          refused={data.failed && !data.canReadReviews}
          onOpen={(related) => openTask(related, creatorId, 'ticket')}
        >
          <div className="ogm-board ogm-task-links">
            <TaskLinks gameId={task.gameId} ticket={task.ticket} detail={detail.data} />
          </div>
        </TaskDetails>
      </div>
    ),
    showChat: !task || tab === 'chat',
    ticketChat: Boolean(editorHeader && task),
  };
}
