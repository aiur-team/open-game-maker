import type { ReactNode, Ref } from 'react';
import { GlassOrb } from './Glass';
import { apiMediaProps } from '../../lib/api/origin';
import './glass-review-thread.css';

export type GlassReplyQuote = { key: string; text: string; image?: string };

function ReplyArrow() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M9 14 4 9l5-5" />
      <path d="M4 9h10a6 6 0 0 1 6 6v4" />
    </svg>
  );
}

/** Round 2 of the approved review-everywhere mock: the arrow always shows on the source row. */
export function GlassReplyButton({ review, onReply }: { review?: boolean; onReply(): void }) {
  return (
    <button
      className="reb"
      type="button"
      aria-label={review ? 'Reply to this review' : 'Reply to this message'}
      onClick={onReply}
    >
      <ReplyArrow />
    </button>
  );
}

function QuoteContent({ quote }: { quote: GlassReplyQuote }) {
  return (
    <>
      {quote.image && <img {...apiMediaProps(quote.image)} alt="" />}
      <span className="re-t">{quote.text}</span>
    </>
  );
}

export function GlassReplyDraft({ quote, onCancel }: { quote: GlassReplyQuote; onCancel(): void }) {
  return (
    <div className="re-q">
      <span className="re-l">
        <QuoteContent quote={quote} />
      </span>
      <GlassOrb material="canvas" size="sm" aria-label="Cancel reply" onClick={onCancel}>
        <svg
          viewBox="0 0 24 24"
          width="18"
          height="18"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <path d="M6 6l12 12M18 6 6 18" />
        </svg>
      </GlassOrb>
    </div>
  );
}

export function GlassReplyMessage({
  quote,
  onSource,
  children,
}: {
  quote: GlassReplyQuote;
  onSource(): void;
  children: ReactNode;
}) {
  return (
    <div className="re">
      <button type="button" className="re-l" aria-label="Show what this answers" onClick={onSource}>
        <QuoteContent quote={quote} />
      </button>
      {children}
    </div>
  );
}

/** The fixed bar's two bodies trade heights on the curve in the approved mock. */
export function GlassReviewDock({
  active,
  open,
  hidden,
  dockRef,
  children,
}: {
  active: boolean;
  open: boolean;
  hidden?: boolean;
  dockRef: Ref<HTMLDivElement>;
  children: ReactNode;
}) {
  return (
    <div className={`fixbar${active ? ' on' : ''}${open ? ' open' : ''}`} hidden={hidden}>
      <div className="review-dock-inner" ref={dockRef} />
      <div className="cfold" inert={open} aria-hidden={open || undefined}>
        <div className="cclip">{children}</div>
      </div>
    </div>
  );
}

/** The approved review mock's menu orb leads back to requests outside this ticket's context. */
export function GlassReviewMenuLink({ count, compact = false }: { count: number; compact?: boolean }) {
  const size = compact ? 'sm' : 'md';
  return (
    <a
      href="/all?menu=reviews"
      className={[
        'orb',
        size,
        'ogm-glass-orb',
        'ogm-orb-canvas',
        'ogm-tone-glass',
        'ogm-size-' + size,
        'review-menu-link',
      ].join(' ')}
      aria-label={count ? 'Menu, ' + count + ' requests' : 'Menu'}
    >
      <svg
        viewBox="0 0 24 24"
        width={22}
        height={22}
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        aria-hidden="true"
      >
        <path d="M4 7h16M4 12h16M4 17h16" />
      </svg>
      {count > 0 && (
        <span className="dot" aria-hidden="true">
          {count}
        </span>
      )}
    </a>
  );
}

export function GlassReviewDesktopHeading({
  title,
  titleId,
  accessibleTitle,
  image,
  count,
  onClose,
}: {
  title: string;
  titleId: string;
  accessibleTitle?: string;
  image?: string;
  count: number;
  onClose(): void;
}) {
  return (
    <header className="tkm-h">
      {image && <img className="th" src={image} alt="" />}
      <div className="tt">
        <h2 className="h2" id={titleId} aria-label={accessibleTitle}>
          {title}
        </h2>
      </div>
      <div className="tkm-act">
        <GlassReviewMenuLink count={count} />
        <GlassOrb aria-label="Close" onClick={onClose}>
          <svg
            viewBox="0 0 24 24"
            width="20"
            height="20"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <path d="M6 6l12 12M18 6 6 18" />
          </svg>
        </GlassOrb>
      </div>
    </header>
  );
}
