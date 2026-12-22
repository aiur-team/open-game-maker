import { useState, type ReactNode } from 'react';
import type { MemberJob } from '@ogm/contracts';
import { GlassDialog } from '../../components/glass';
import { useAgentModelSettings } from '../build-chat/AgentModelSettings';
import { useTaskJob } from '../build-chat/useTaskJob';
import type { ConversationTarget } from './review-conversation-target';
import { TicketConversationBody } from './TicketConversationBody';
import type { TaskTab } from './TicketReviewLayout';
import { useActivityDesktop } from './useActivityDesktop';
import '../build-chat/conversation-modal.css';
import './review-sheet.css';
export type { ConversationTarget } from './review-conversation-target';

/**
 * The one window for a task, wherever it is opened (Kevin 2026-12-22): its messages, its requests and its details. The
 * editor's own chat shows the same parts through useJobTicketViews.
 */
export function TicketConversation({
  ticket,
  creatorId,
  showArtifacts = false,
  initialTab = 'chat',
  reviewVoice,
  job: given,
  onClose,
}: {
  ticket: ConversationTarget;
  creatorId?: string;
  /** Reads the task as Activity does, which also lets a maintainer open someone else's. */
  showArtifacts?: boolean;
  initialTab?: TaskTab;
  reviewVoice?: ReactNode;
  /** The build behind the task, when the caller already has it. */
  job?: MemberJob;
  onClose(): void;
}) {
  const core = 'source' in ticket;
  // The approved desktop window (#3384) shows the details beside the messages, so it has no tabs.
  const desktop = useActivityDesktop() && !core;
  const { job, ready } = useTaskJob(core ? undefined : ticket, given);
  const { settingsOpen, settingsButton, settingsSheet } = useAgentModelSettings(job);
  // A related task opens over this one, which keeps its place and any half-written message.
  const [related, setRelated] = useState<ConversationTarget>();
  return (
    <>
      <GlassDialog
        title={ticket.title}
        className={`conversation-dialog ticket-conversation-dialog ticket-chat${core ? '' : ' review-ticket-dialog'}${desktop ? ' ogm-board tkm' : ''}`}
        backdropClassName={`job-conversation-backdrop${desktop ? ' wide history-desk tk-scrim' : ''}`}
        closeOnBackdrop={desktop}
        inert={settingsOpen || related !== undefined}
        onClose={onClose}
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
            settingsOpen={settingsOpen}
            settingsButton={settingsButton}
            titleId={titleId}
            onOpen={setRelated}
            onClose={onClose}
          />
        )}
      />
      {settingsSheet}
      {related && (
        <TicketConversation
          ticket={related}
          creatorId={creatorId}
          showArtifacts={showArtifacts}
          initialTab="ticket"
          reviewVoice={reviewVoice}
          onClose={() => setRelated(undefined)}
        />
      )}
    </>
  );
}
