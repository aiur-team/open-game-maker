import type { CSSProperties } from 'react';

import { GlassOrb, GlassPinnedNav, GlassProgress, GlassSegmented } from '../../components/glass';
import { Icon } from '../../components/Icon';
import './ticket-chat.css';

/**
 * The approved #3149 ticket chat header (docs/design/ux-canvas/project/TicketChat.dc.html lines 20-28): back, the
 * request's title with its progress, and the issue link, over the request image when there is one.
 */
export function TicketChatHeader({
  title,
  titleId,
  percent,
  image,
  issueUrl,
  onBack,
}: {
  title: string;
  titleId?: string;
  percent?: number;
  image?: string;
  issueUrl?: string;
  onBack(): void;
}) {
  const issue = issueUrl && /^https?:\/\//iu.test(issueUrl) ? issueUrl : undefined;
  return (
    <GlassPinnedNav
      className="ticket-chat-header"
      data-image={image ? '' : undefined}
      style={image ? ({ '--ticket-image': `url(${JSON.stringify(image)})` } as CSSProperties) : undefined}
    >
      <GlassOrb size="sm" aria-label="Back" onClick={onBack}>
        <Icon name="caretLeft" />
      </GlassOrb>
      <div className="ticket-chat-title">
        <div>
          <h2 id={titleId}>{title}</h2>
          {percent !== undefined && <b>{percent}%</b>}
        </div>
        {percent !== undefined && <GlassProgress value={percent} label="Ticket progress" />}
      </div>
      {issue && (
        <a className="ogm-glass-orb ogm-tone-glass ogm-size-sm" href={issue} aria-label="Open the issue">
          <Icon name="activityExternal" />
        </a>
      )}
    </GlassPinnedNav>
  );
}

/** The board's full-width Messages/Ticket switch under the header (TicketChat.dc.html line 29, `.chat-switch`). */
export function TicketChatTabs({ tab, onTab }: { tab: 'chat' | 'ticket'; onTab(tab: 'chat' | 'ticket'): void }) {
  return (
    <div className="ticket-chat-tabs">
      <GlassSegmented
        label="Conversation"
        value={tab}
        options={[
          { value: 'chat', label: 'Messages' },
          { value: 'ticket', label: 'Ticket' },
        ]}
        onValueChange={(value) => onTab(value === 'ticket' ? 'ticket' : 'chat')}
      />
    </div>
  );
}
