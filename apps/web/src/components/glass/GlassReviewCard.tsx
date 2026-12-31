import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { Link } from 'react-router';
import { Icon } from '../Icon';
import { GlassBoardButton } from './GlassBoard';
import { GlassDialog } from './GlassDialog';
import './glass-ticket.css';
import './glass-review-card.css';

export type ReviewVerdict = 'up' | 'down' | 'changes';
const verdictName = { up: 'thumbs up', down: 'thumbs down', changes: 'needs changes' };

export function ReviewGlyph({
  name,
  size = 18,
  strokeWidth = name === 'send' || name === 'changes' ? 2.4 : name === 'mic' || name === 'play' ? 2 : 2.2,
}: {
  name:
    | 'up'
    | 'down'
    | 'changes'
    | 'recycle'
    | 'send'
    | 'fold'
    | 'collapse'
    | 'reply'
    | 'play'
    | 'mic'
    | 'back'
    | 'next'
    | 'close'
    | 'chat';
  size?: number;
  strokeWidth?: number;
}) {
  if (name === 'up' || name === 'down') return <Icon name={name === 'up' ? 'thumbsUp' : 'thumbsDown'} size={size} />;
  const paths = {
    changes: (
      <>
        <path d="M4 20l1-4L16 5l3 3L8 19z" />
        <path d="M13.5 7.5l3 3" />
      </>
    ),
    recycle: (
      <>
        <path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" />
        <path d="M21 3v5h-5" />
        <path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16" />
        <path d="M8 16H3v5" />
      </>
    ),
    send: <path d="M12 19V5M6 11l6-6 6 6" />,
    fold: <path d="M6 9l6 6 6-6" />,
    collapse: <path d="M6 15l6-6 6 6" />,
    reply: (
      <>
        <path d="M9 14 4 9l5-5" />
        <path d="M4 9h10a6 6 0 0 1 6 6v4" />
      </>
    ),
    play: <path d="M7 4.5v15L19 12Z" fill="currentColor" />,
    mic: (
      <>
        <rect x="9" y="3" width="6" height="11" rx="3" />
        <path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21" />
      </>
    ),
    back: <path d="M15 5l-7 7 7 7" />,
    next: <path d="M9 5l7 7-7 7" />,
    close: <path d="M6 6l12 12M18 6 6 18" />,
    chat: <path d="M5 5h14a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H10l-5 4v-4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Z" />,
  };
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[name]}
    </svg>
  );
}

export function GlassReviewOutcome({ verdict }: { verdict?: ReviewVerdict }) {
  if (verdict === 'up' || verdict === 'down') {
    return (
      <span className={`pill ${verdict === 'up' ? 'done' : 'fail'}`} role="img" aria-label={verdictName[verdict]}>
        <ReviewGlyph name={verdict} size={14} />
      </span>
    );
  }
  return <span className="pill wait">{verdict === 'changes' ? 'Needs changes' : 'Note'}</span>;
}

export function GlassReviewOrb({
  children,
  className = '',
  large,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { large?: boolean }) {
  return (
    <GlassBoardButton {...props} className={`orb ${large ? '' : 'sm'} ${className}`}>
      {children}
    </GlassBoardButton>
  );
}

/** Play goes to a page of the app (`to`), to a page the server answers (`href`), or starts the build in the card. */
export function GlassReviewPlay({ to, href, onPlay }: { to?: string; href?: string; onPlay?(): void }) {
  const label = <ReviewGlyph name="play" />;
  if (to !== undefined) {
    return (
      <Link className="btn sm" to={to} aria-label="Play" onClick={onPlay}>
        {label}
      </Link>
    );
  }
  if (href !== undefined) {
    return (
      <a className="btn sm" href={href} aria-label="Play">
        {label}
      </a>
    );
  }
  return (
    <GlassBoardButton className="btn sm" aria-label="Play" onClick={onPlay}>
      {label}
    </GlassBoardButton>
  );
}

export function GlassReviewFrame({
  title,
  heading,
  actions,
  collapsed,
  answered,
  covered,
  children,
}: {
  title: string;
  heading: ReactNode;
  actions?: ReactNode;
  collapsed?: boolean;
  answered?: boolean;
  covered?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className="history-part ogm-board review-card-root"
      data-ogm-theme="dark"
      inert={covered}
      aria-hidden={covered || undefined}
    >
      <article
        className={`rv pane strong ${answered ? 'sent' : ''}`}
        aria-label={title}
        data-review-card=""
        data-decision-pending={!answered ? '' : undefined}
      >
        <div className="rv-hd">
          <div className="rv-tt">
            {heading}
            <b>{title}</b>
          </div>
          <div className="rv-acts">{actions}</div>
        </div>
        <div className="rv-body" data-collapsed={collapsed || undefined} inert={collapsed}>
          <div className="rv-clip">
            <div className="rv-in">{children}</div>
          </div>
        </div>
      </article>
    </div>
  );
}

export function GlassReviewChoice({
  letter,
  label,
  verdict,
  answered,
  original,
  disabled,
  voteDisabled,
  single,
  children,
  onOpen,
  onPick,
}: {
  letter: string;
  label: string;
  verdict?: ReviewVerdict;
  answered?: boolean;
  original?: boolean;
  disabled?: boolean;
  voteDisabled?: boolean;
  single?: boolean;
  children: ReactNode;
  /** `choice`: the picture that was pressed. */
  onOpen(choice: HTMLElement): void;
  onPick(): void;
}) {
  const face = verdict ? (
    <ReviewGlyph name={verdict} size={verdict === 'changes' ? 17 : 18} />
  ) : single ? (
    <ReviewGlyph name="up" />
  ) : (
    letter
  );
  return (
    <div className={`cell ${verdict ?? ''}`}>
      <GlassBoardButton
        className="choice"
        aria-label={`Open ${letter}: ${label}`}
        onClick={({ currentTarget }) => onOpen(currentTarget)}
      >
        {children}
      </GlassBoardButton>
      {original ? (
        <span className="k original" role="img" aria-label="Original">
          {letter}
        </span>
      ) : answered ? (
        /* A lone picture answered with only a note got no thumb to show. */
        (verdict || !single) && (
          <span
            className={`k ${verdict ?? ''}`}
            role={verdict ? 'img' : undefined}
            aria-label={verdict ? `${letter}, ${verdictName[verdict]}` : undefined}
          >
            {face}
          </span>
        )
      ) : (
        <GlassBoardButton
          className={`k ${verdict ?? ''}`}
          aria-label={`${letter}, thumbs up`}
          aria-description={verdict && verdict !== 'up' ? `Current vote: ${verdictName[verdict]}` : undefined}
          aria-pressed={verdict === 'up'}
          disabled={disabled || voteDisabled}
          onClick={onPick}
        >
          {face}
        </GlassBoardButton>
      )}
    </div>
  );
}

export function GlassReviewViewer({
  title,
  onClose,
  backdropClassName,
  children,
}: {
  title: string;
  onClose(): void;
  backdropClassName?: string;
  children: ReactNode;
}) {
  return (
    <GlassDialog
      backdropClassName={backdropClassName}
      title={title}
      onClose={onClose}
      placement="fullscreen"
      className="ogm-board history-part review-viewer-root"
      theme="dark"
      heading={(titleId) => (
        <div className="vw-x">
          <span id={titleId} className="review-visually-hidden">
            {title}
          </span>
          <GlassReviewOrb large aria-label="Close" onClick={onClose}>
            <ReviewGlyph name="close" size={20} />
          </GlassReviewOrb>
        </div>
      )}
    >
      {children}
    </GlassDialog>
  );
}
