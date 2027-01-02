import type { ReactNode } from 'react';

import { GlassOrb, GlassPinnedNav, GlassSegmented, headerPicture, type HeaderPicture } from '../../components/glass';
import { ReviewGlyph } from '../../components/glass/GlassReviewCard';
import type { TaskTab } from './TicketReviewLayout';
import { WindowMenuLink } from './WindowMenuLink';
import './ticket-chat.css';

/**
 * A task's chat header (TicketChat.dc.html lines 20-28; Kevin 2026-12-22): back, the task's title in the middle over the
 * picture of its work and, where the chat covers the page's own menu, the menu with the requests that wait elsewhere.
 */
export function TicketChatHeader({
  title,
  titleId,
  image,
  logo,
  requestsElsewhere,
  onBack,
  children,
}: HeaderPicture & {
  title: string;
  titleId?: string;
  requestsElsewhere?: number;
  onBack(): void;
  /** What stands beside the title, such as a request's cost. */
  children?: ReactNode;
}) {
  return (
    <GlassPinnedNav className="ticket-chat-header top pinned-nav ticket-image-nav" {...headerPicture({ image, logo })}>
      <GlassOrb size="sm" className="orb sm" aria-label="Back" onClick={onBack}>
        <ReviewGlyph name="back" />
      </GlassOrb>
      <div className="ticket-chat-heading">
        <h2 id={titleId} className="ticket-chat-title h3">
          <span>{title}</span>
        </h2>
        {children}
      </div>
      {requestsElsewhere !== undefined && <WindowMenuLink count={requestsElsewhere} compact />}
    </GlassPinnedNav>
  );
}

/** The board's full-width switch under the header (TicketChat.dc.html line 29, `.chat-switch`). */
export function TicketChatTabs({
  tab,
  onTab,
  names = ['Messages', 'Task'],
}: {
  tab: TaskTab;
  onTab(tab: TaskTab): void;
  /** What the chat and its other side are called: a game's own chat has more than one task. */
  names?: readonly [string, string];
}) {
  return (
    <div className="ticket-chat-tabs chat-switch">
      <GlassSegmented
        label="Conversation"
        value={tab}
        options={[
          { value: 'chat', label: names[0] },
          { value: 'ticket', label: names[1] },
        ]}
        onValueChange={(value) => onTab(value === 'ticket' ? 'ticket' : 'chat')}
      />
    </div>
  );
}
