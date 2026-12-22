import type { CSSProperties } from 'react';

import { GlassOrb, GlassPinnedNav, GlassSegmented } from '../../components/glass';
import { GlassReviewMenuLink } from '../../components/glass/GlassReviewThread';
import { ReviewGlyph } from '../../components/glass/GlassReviewCard';
import type { TaskTab } from './TicketReviewLayout';
import './ticket-chat.css';

/**
 * A task's chat header (TicketChat.dc.html lines 20-28; Kevin 2026-12-22): back, the task's title over the picture of its
 * work and, outside the editor, the menu with the requests that wait elsewhere. The game's cover stands beside the title
 * instead, since its logo is words too.
 */
export function TicketChatHeader({
  title,
  titleId,
  image,
  cover,
  requestsElsewhere,
  onBack,
}: {
  title: string;
  titleId?: string;
  image?: string;
  /** `image` is the game's cover. */
  cover?: boolean;
  requestsElsewhere?: number;
  onBack(): void;
}) {
  return (
    <GlassPinnedNav
      className="ticket-chat-header top pinned-nav ticket-image-nav"
      data-image={image && !cover ? '' : undefined}
      style={image ? ({ '--ticket-image': `url(${JSON.stringify(image)})` } as CSSProperties) : undefined}
    >
      <GlassOrb size="sm" material="canvas" className="orb sm" aria-label="Back" onClick={onBack}>
        <ReviewGlyph name="back" />
      </GlassOrb>
      <h2 id={titleId} className="ticket-chat-title h3">
        <span>{title}</span>
      </h2>
      {image && cover && <span className="ticket-chat-cover" />}
      {requestsElsewhere !== undefined && <GlassReviewMenuLink count={requestsElsewhere} compact />}
    </GlassPinnedNav>
  );
}

/** The board's full-width switch under the header (TicketChat.dc.html line 29, `.chat-switch`). */
export function TicketChatTabs({ tab, onTab }: { tab: TaskTab; onTab(tab: TaskTab): void }) {
  return (
    <div className="ticket-chat-tabs chat-switch">
      <GlassSegmented
        label="Conversation"
        value={tab}
        options={[
          { value: 'chat', label: 'Messages' },
          { value: 'ticket', label: 'Task' },
        ]}
        onValueChange={(value) => onTab(value === 'ticket' ? 'ticket' : 'chat')}
      />
    </div>
  );
}
