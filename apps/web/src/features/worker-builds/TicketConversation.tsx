import { useState, type ReactNode } from 'react';
import { ReviewLayoutContext, useTicketReviewLayout } from './TicketReviewLayout';
import { useActivityDesktop } from './useActivityDesktop';
import { useTicketConversationData } from './useTicketConversationData';
import '../build-chat/conversation-modal.css';
import './review-sheet.css';
import { GlassDialog } from '../../components/glass';
import { TicketConversationBody } from './TicketConversationBody';
import type { ConversationTarget } from './review-conversation-target';
export type { ConversationTarget } from './review-conversation-target';

export type TicketTaskDetails = (titleId: string, onCloseDetails?: () => void) => ReactNode;

export function TicketConversation({
  ticket,
  creatorId,
  showArtifacts = false,
  initialTab = 'chat',
  reviewVoice,
  modal,
  onClose,
}: {
  ticket: ConversationTarget;
  creatorId?: string;
  showArtifacts?: boolean;
  initialTab?: 'chat' | 'reviews';
  reviewVoice?: ReactNode;
  /** Activity's ticket details, revealed through the review screen's existing task row. */
  modal?: TicketTaskDetails;
  onClose(): void;
}) {
  const [openTab, setTab] = useState<'chat' | 'ticket' | 'reviews'>(
    ticket.reviewKey || ticket.replyTo ? 'chat' : initialTab,
  );
  // The approved desktop window (#3384) has no Ticket tab: its side column shows the ticket beside the messages.
  const desktop = useActivityDesktop() && !('source' in ticket);
  const tab = desktop && openTab === 'ticket' ? 'chat' : openTab;
  const layout = useTicketReviewLayout(tab, setTab, ticket.reviewKey ?? ticket.replyTo?.key, ticket.replyTo);
  const data = useTicketConversationData(ticket, creatorId, tab, showArtifacts, reviewVoice);
  return (
    <ReviewLayoutContext.Provider value={layout}>
      <GlassDialog
        title={ticket.title}
        className={`conversation-dialog ticket-conversation-dialog ticket-chat${'source' in ticket ? '' : ' review-ticket-dialog'}${desktop ? ' ogm-board tkm' : ''}`}
        backdropClassName={`job-conversation-backdrop${desktop ? ' wide history-desk tk-scrim' : ''}`}
        closeOnBackdrop={desktop}
        onClose={onClose}
        renderHeading={(_heading, id) => (
          <TicketConversationBody
            {...{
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
            }}
          />
        )}
      />
    </ReviewLayoutContext.Provider>
  );
}
