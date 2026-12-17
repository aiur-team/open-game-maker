import type { ReactNode } from 'react';

import { GlassChatStep, GlassPinnedNav, GlassSegmented } from '../../components/glass';

/** A ticket conversation's pinned head: title, review voice, Chat/Reviews tabs and the working step. */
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
  tab: 'chat' | 'reviews';
  onTabChange(tab: 'chat' | 'reviews'): void;
  working: boolean;
}) {
  return (
    <GlassPinnedNav className="conversation-dialog-head">
      <h2 id={id}>{heading}</h2>
      {reviewVoice}
      {hasReviews && (
        <GlassSegmented
          label="Conversation"
          value={tab}
          options={[
            { value: 'chat', label: 'Chat' },
            { value: 'reviews', label: 'Reviews' },
          ]}
          onValueChange={(value) => onTabChange(value === 'reviews' ? 'reviews' : 'chat')}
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
