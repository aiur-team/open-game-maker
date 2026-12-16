import type { ReactNode } from 'react';

import { GlassChatStep, GlassPinnedNav, GlassSegmented } from '../../components/glass';

/** A ticket conversation's pinned head: title, review voice, Messages/Ticket tabs and the working step. */
export function TicketHeading({
  id,
  heading,
  reviewVoice,
  hasReviews,
  tab,
  onTabChange,
  working,
}: {
  id: string;
  heading: ReactNode;
  reviewVoice?: ReactNode;
  hasReviews: boolean;
  tab: 'chat' | 'ticket' | 'reviews';
  onTabChange(tab: 'chat' | 'ticket'): void;
  working: boolean;
}) {
  return (
    <GlassPinnedNav className="conversation-dialog-head">
      <h2 id={id}>{heading}</h2>
      {reviewVoice}
      {hasReviews && (
        <GlassSegmented
          label="Conversation"
          value={tab === 'chat' ? 'chat' : 'ticket'}
          options={[
            { value: 'chat', label: 'Messages' },
            { value: 'ticket', label: 'Ticket' },
          ]}
          onValueChange={(value) => onTabChange(value === 'ticket' ? 'ticket' : 'chat')}
        />
      )}
      {working && (
        <GlassChatStep state="working" role="status">
          Working
        </GlassChatStep>
      )}
    </GlassPinnedNav>
  );
}
