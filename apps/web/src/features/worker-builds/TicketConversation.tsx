import { useContext, useState, type ReactNode } from 'react';
import type { MemberJob } from '@ogm/contracts';
import { GlassDialog } from '../../components/glass';
import { ChatCovered } from '../build-chat/stop-composer-voice';
import { useTaskJob } from '../build-chat/useTaskJob';
import { conversationKey, type ConversationTarget } from './review-conversation-target';
import { TicketConversationBody } from './TicketConversationBody';
import type { TaskTab } from './TicketReviewLayout';
import { useActivityDesktop } from './useActivityDesktop';
import { LeaveWindow, useWindowMenu } from './window-menu';
import '../build-chat/conversation-modal.css';
import './review-sheet.css';
export type { ConversationTarget } from './review-conversation-target';

type TaskWindowProps = {
  ticket: ConversationTarget;
  creatorId?: string;
  /** Reads the task as Activity does, which also lets a maintainer open someone else's. */
  showArtifacts?: boolean;
  initialTab?: TaskTab;
  reviewVoice?: ReactNode;
  /** The builds the caller can see, when it knows more than the creator's own. */
  jobs?: readonly MemberJob[];
  jobsLoading?: boolean;
  onClose(): void;
};

/**
 * The one window for a task, wherever it is opened (Kevin 2026-12-22): its messages, its requests and its details. The
 * editor's own chat shows the same parts through useJobTicketViews. A related task opens over it, so it keeps its place
 * and any half-written message, and choosing a task that is already open goes back to its window.
 */
export function TicketConversation({ ticket, initialTab, onClose, ...shared }: TaskWindowProps) {
  const [related, setRelated] = useState<ConversationTarget[]>([]);
  const outer = useContext(LeaveWindow);
  const leave = () => {
    onClose();
    outer();
  };
  const open = [ticket, ...related];
  const openTask = (task: ConversationTarget) => {
    const at = open.findIndex((other) => conversationKey(other) === conversationKey(task));
    setRelated(at < 0 ? [...related, task] : related.slice(0, at));
  };
  return (
    <LeaveWindow value={leave}>
      {open.map((task, index) => (
        <ChatCovered key={conversationKey(task)} value={index < related.length}>
          <TaskWindow
            {...shared}
            ticket={task}
            initialTab={index ? 'ticket' : initialTab}
            onOpen={openTask}
            onClose={index ? () => setRelated(related.slice(0, index - 1)) : onClose}
          />
        </ChatCovered>
      ))}
    </LeaveWindow>
  );
}

function TaskWindow({
  ticket,
  creatorId,
  showArtifacts = false,
  initialTab = 'chat',
  reviewVoice,
  jobs,
  jobsLoading,
  onOpen,
  onClose,
}: TaskWindowProps & { onOpen(related: ConversationTarget): void }) {
  const core = 'source' in ticket;
  const covered = useContext(ChatCovered);
  const underMenu = useWindowMenu((state) => state.over !== undefined);
  // The approved desktop window (#3384) shows the details beside the messages, so it has no tabs.
  const desktop = useActivityDesktop() && !core;
  const { job, ready } = useTaskJob(core ? undefined : ticket, jobs, jobsLoading);
  return (
    <GlassDialog
      title={ticket.title}
      className={`conversation-dialog ticket-conversation-dialog ticket-chat${core ? '' : ' review-ticket-dialog'}${desktop ? ' ogm-board tkm' : ''}`}
      backdropClassName={`job-conversation-backdrop${desktop ? ' wide history-desk tk-scrim' : ''}`}
      closeOnBackdrop={desktop}
      inert={covered || underMenu}
      onClose={onClose}
      // What was chosen in the menu over it has the focus already.
      returnFocus={(invoker) => {
        if (!document.activeElement?.closest('.studio-menu-control')) invoker?.focus();
      }}
      renderHeading={(_title, titleId) => (
        <TicketConversationBody
          ticket={ticket}
          creatorId={creatorId}
          showArtifacts={showArtifacts}
          initialTab={initialTab}
          reviewVoice={reviewVoice}
          desktop={desktop}
          job={job}
          ready={ready}
          titleId={titleId}
          onOpen={onOpen}
          onClose={onClose}
        />
      )}
    />
  );
}
