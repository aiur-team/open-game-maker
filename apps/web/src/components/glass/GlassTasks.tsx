import {
  forwardRef,
  type ButtonHTMLAttributes,
  type CSSProperties,
  type HTMLAttributes,
  type ReactNode,
  type Ref,
} from 'react';
import './glass-tasks.css';
import './glass-task-list.css';
import './glass-request-list.css';
import { Icon } from '../Icon';
import { apiMediaProps } from '../../lib/api/origin';

/* The Tasks screen's parts, copied from docs/design/ux-canvas/project/AppTaskScopes.dc.html (markup 75-109). */

const join = (...names: (string | false | undefined)[]) => names.filter(Boolean).join(' ');

/** AppTaskScopes 80-81: the back orb. */
export const GlassTaskBack = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement>>(
  function GlassTaskBack({ className, ...props }, ref) {
    return (
      <button ref={ref} type="button" {...props} className={join('orb', className)}>
        <svg
          viewBox="0 0 24 24"
          width="20"
          height="20"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M15 5l-7 7 7 7" />
        </svg>
      </button>
    );
  },
);

/** AppTaskScopes 83: the menu orb with its agents' progress ring and the needs-you dot. */
export function GlassTaskMenu({
  percent,
  badge,
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { percent?: number; badge?: ReactNode }) {
  return (
    <button type="button" {...props} className={join('orb', className)}>
      {percent === undefined ? null : (
        <span
          className="ring"
          aria-hidden="true"
          style={{ '--p': `${Math.round(Math.min(100, Math.max(0, percent)))}%` } as CSSProperties}
        />
      )}
      <svg
        viewBox="0 0 24 24"
        width="22"
        height="22"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M4 7h16M4 12h16M4 17h16" />
      </svg>
      {badge ? <span className="dot">{badge}</span> : null}
    </button>
  );
}

/** AppTaskScopes 86: the scope switch. */
export function GlassTaskScope<T extends string>({
  label,
  value,
  options,
  onValueChange,
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: ReactNode; disabled?: boolean }[];
  onValueChange(value: T): void;
}) {
  return (
    <div className="seg scope" role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={option.value === value}
          disabled={option.disabled}
          onClick={() => onValueChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

/** The board draws Image, Video and Voice; Question is the build's text-only Command. */
export type GlassTaskKind = 'Image' | 'Video' | 'Voice' | 'Question';

/** The preview tile's placeholder: the kind's icon over its name. */
export function GlassTaskKindTile({ kind }: { kind: GlassTaskKind }) {
  return (
    <>
      <KindIcon kind={kind} />
      {kind}
    </>
  );
}

function KindIcon({ kind }: { kind: GlassTaskKind }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="24"
      height="24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {kind === 'Image' ? (
        <>
          <rect x="3" y="4" width="18" height="16" rx="3" />
          <circle cx="8" cy="9" r="1.5" />
          <path d="m4 17 5-5 3 3 3-4 5 6" />
        </>
      ) : kind === 'Video' ? (
        <>
          <circle cx="12" cy="12" r="9" />
          <path d="M10 8l6 4-6 4z" />
        </>
      ) : kind === 'Question' ? (
        <path d="M4 5h16v11H10l-5 4v-4H4z" />
      ) : (
        <>
          <rect x="9" y="3" width="6" height="11" rx="3" />
          <path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21" />
        </>
      )}
    </svg>
  );
}

/** AppTaskScopes 89: a task card. `media` fills the preview tile; without it the tile shows the kind. */
export function GlassTaskCard({
  selected,
  optionCount,
  requestBadge,
  requestPast,
  kind,
  media,
  question,
  game,
  gameId,
  age,
  meta,
  openLabel,
  openDescribedBy,
  openRef,
  onOpen,
  dismissLabel,
  onDismiss,
  disabled,
  dismissDisabled,
  shift,
  className,
  ...props
}: HTMLAttributes<HTMLElement> & {
  selected?: boolean;
  /** Approved round-two request rows use Activity-style art and letter pills. */
  optionCount?: number;
  requestBadge?: ReactNode;
  requestPast?: boolean;
  kind: GlassTaskKind;
  media?: ReactNode;
  question: ReactNode;
  game?: string;
  gameId?: string;
  age?: string;
  meta?: ReactNode;
  openLabel: string;
  openDescribedBy?: string;
  openRef?: Ref<HTMLButtonElement>;
  onOpen(opener: HTMLButtonElement): void;
  dismissLabel?: string;
  onDismiss?(): void;
  disabled?: boolean;
  dismissDisabled?: boolean;
  /** Swipe offset in pixels. */
  shift?: number;
}) {
  const style = shift === undefined ? undefined : { transform: `translateX(${shift}px)` };
  return (
    <article
      {...props}
      className={join(
        'task-card',
        optionCount !== undefined && 'request-card',
        requestPast && 'request-past',
        selected && 'selected',
        className,
      )}
      data-task-card
    >
      <button
        ref={openRef}
        className="task-open"
        type="button"
        aria-label={openLabel}
        aria-describedby={openDescribedBy}
        aria-expanded={optionCount !== undefined ? false : undefined}
        disabled={disabled}
        style={style}
        onClick={(event) => onOpen(event.currentTarget)}
      >
        <span className="task-preview" aria-hidden="true">
          {media ?? <GlassTaskKindTile kind={kind} />}
        </span>
        <span className="task-copy">
          <span className="task-question">{question}</span>
          <span className="task-meta">
            {requestBadge !== undefined &&
              (typeof requestBadge === 'string' ? (
                <span className={join('pill', requestPast ? 'done' : 'you')}>{requestBadge}</span>
              ) : (
                requestBadge
              ))}
            {game ? (
              <span data-game-name id={gameId}>
                {game}
              </span>
            ) : null}
            {age ? <span className={optionCount === undefined ? 'task-age' : 'request-age'}>{age}</span> : null}
            {meta ? <span>{meta}</span> : null}
          </span>
        </span>
        {optionCount !== undefined && optionCount > 0 && (
          <span className="request-options" aria-hidden="true">
            {optionCount === 1 ? (
              <span>
                <Icon name="thumbsUp" />
              </span>
            ) : (
              Array.from({ length: optionCount }, (_, i) => <span key={i}>{String.fromCharCode(65 + i)}</span>)
            )}
          </span>
        )}
      </button>
      {onDismiss ? (
        <button
          className="task-dismiss"
          type="button"
          aria-label={dismissLabel}
          disabled={dismissDisabled}
          style={style}
          onClick={onDismiss}
        >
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
        </button>
      ) : null}
    </article>
  );
}

/** AppTaskScopes 91: an earlier round. */
export function GlassTaskPast({
  question,
  verdict,
  verdictTone = 'done',
  when,
  image,
  onOpen,
  expanded,
}: {
  question: ReactNode;
  verdict?: ReactNode;
  verdictTone?: 'done' | 'fail' | 'wait';
  when?: string;
  /** The picked still (TicketChatHistory.dc.html lines 60 and 62) in place of the tick. */
  image?: string;
  onOpen?(): void;
  expanded?: boolean;
}) {
  const content = (
    <>
      <span className="past-icon" aria-hidden="true">
        {image ? (
          <img {...apiMediaProps(image)} alt="" />
        ) : (
          <svg
            viewBox="0 0 24 24"
            width="20"
            height="20"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M5 12.5l4.5 4.5L19 7.5" />
          </svg>
        )}
      </span>
      <span className="past-copy">
        <b>{question}</b>
        <span className="past-meta">
          {verdict ? <span className={`pill ${verdictTone}`}>{verdict}</span> : null}
          {when ? <span>{when}</span> : null}
        </span>
      </span>
    </>
  );
  return onOpen ? (
    <button type="button" className="past well" aria-expanded={Boolean(expanded)} onClick={onOpen}>
      {content}
    </button>
  ) : (
    <div className="past well">{content}</div>
  );
}

/** AppTaskScopes 94 and 96: the empty and error panes. */
export function GlassTaskMessage({
  title,
  detail,
  alert,
  onRetry,
}: {
  title: string;
  detail: string;
  alert?: boolean;
  onRetry?(): void;
}) {
  return (
    <section className="pane task-message" role={alert ? 'alert' : undefined}>
      <h2 className="h3">{title}</h2>
      <p>{detail}</p>
      {onRetry ? (
        <button className="btn sm" type="button" onClick={onRetry}>
          Try again
        </button>
      ) : null}
    </section>
  );
}

/** AppTaskScopes 95: loading. */
export function GlassTaskLoading({ label }: { label: string }) {
  return (
    <section className="task-section" role="status">
      <p className="sub">{label}</p>
      {[0, 1].map((index) => (
        <div key={index} className="task-skeleton" aria-hidden="true">
          <div />
          <section>
            <span />
            <span />
          </section>
        </div>
      ))}
    </section>
  );
}

/** AppTaskScopes 101: the dismissed toast. */
export const GlassTaskToast = forwardRef<HTMLButtonElement, { label: string; onUndo(): void }>(function GlassTaskToast(
  { label, onUndo },
  ref,
) {
  return (
    <div className="pane task-toast" role="status">
      <span>{label}</span>
      <button ref={ref} type="button" onClick={onUndo}>
        Undo
      </button>
    </div>
  );
});
