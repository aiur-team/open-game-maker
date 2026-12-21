import type { CSSProperties } from 'react';

import { GlassOrb, GlassPinnedNav, GlassProgress, GlassSegmented } from '../../components/glass';
import { GlassReviewMenuLink } from '../../components/glass/GlassReviewThread';
import { ReviewGlyph } from '../../components/glass/GlassReviewCard';
import { Icon } from '../../components/Icon';
import './ticket-chat.css';

/**
 * The approved #3149 ticket chat header (docs/design/ux-canvas/project/TicketChat.dc.html lines 20-28): back, the
 * request's title with its progress, the game conversation and the issue link, over the request image when there is one.
 */
export function TicketChatHeader({
  title,
  titleId,
  accessibleTitle,
  percent,
  image,
  conversationUrl,
  conversationSlot = false,
  issueUrl,
  requestsElsewhere,
  backLabel = 'Back',
  onBack,
}: {
  title: string;
  titleId?: string;
  accessibleTitle?: string;
  percent?: number;
  image?: string;
  conversationUrl?: string;
  /** Keep the conversation orb's place with nothing in it: the Edit pane is that conversation. */
  conversationSlot?: boolean;
  issueUrl?: string;
  requestsElsewhere?: number;
  backLabel?: string;
  onBack(): void;
}) {
  const issue = issueUrl && /^https?:\/\//iu.test(issueUrl) ? issueUrl : undefined;
  return (
    <GlassPinnedNav
      className="ticket-chat-header top pinned-nav ticket-image-nav"
      data-image={image ? '' : undefined}
      style={image ? ({ '--ticket-image': `url(${JSON.stringify(image)})` } as CSSProperties) : undefined}
    >
      <GlassOrb
        size="sm"
        material={requestsElsewhere === undefined ? undefined : 'canvas'}
        className="orb sm"
        aria-label={backLabel}
        onClick={onBack}
      >
        {requestsElsewhere === undefined ? <Icon name="caretLeft" /> : <ReviewGlyph name="back" />}
      </GlassOrb>
      <div className="ticket-chat-title ticket-title request-card">
        <div className="wk-t">
          <h2 id={titleId} className="h3 t" aria-label={accessibleTitle}>
            {title}
          </h2>
          {percent !== undefined && <b className="num">{percent}%</b>}
        </div>
        {percent !== undefined && <GlassProgress className="bar thin" value={percent} label="Ticket progress" />}
      </div>
      {requestsElsewhere !== undefined && <GlassReviewMenuLink count={requestsElsewhere} compact />}
      {conversationUrl && (
        <a
          className="orb sm ogm-glass-orb ogm-tone-glass ogm-size-sm"
          href={conversationUrl}
          aria-label="Open game conversation"
        >
          {/* TicketChat.dc.html line 25's own bubble. */}
          <svg
            viewBox="0 0 24 24"
            width="18"
            height="18"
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
      )}
      {!conversationUrl && conversationSlot && (
        <span className="orb sm ogm-glass-orb ogm-tone-glass ogm-size-sm ticket-chat-orb-slot" aria-hidden="true" />
      )}
      {issue && (
        <a className="orb sm ogm-glass-orb ogm-tone-glass ogm-size-sm" href={issue} aria-label="Open the issue">
          <Icon name="activityExternal" />
        </a>
      )}
    </GlassPinnedNav>
  );
}

/** The board's full-width Messages/Ticket switch under the header (TicketChat.dc.html line 29, `.chat-switch`). */
export function TicketChatTabs({ tab, onTab }: { tab: 'chat' | 'ticket'; onTab(tab: 'chat' | 'ticket'): void }) {
  return (
    <div className="ticket-chat-tabs chat-switch">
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
