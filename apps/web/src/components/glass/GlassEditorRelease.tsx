import { useEffect, useRef, type ReactNode } from 'react';
import { Link } from 'react-router';
import { GlassBoardButton } from './GlassBoard';
import { ReviewGlyph } from './GlassReviewCard';
import './glass-editor-change.css';

const Glyph = ({ size, strokeWidth = 2.6, children }: { size: number; strokeWidth?: number; children: ReactNode }) => (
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
    {children}
  </svg>
);
const Check = () => (
  <Glyph size={16}>
    <path d="M5 12.5l4.5 4.5L19 7.5" />
  </Glyph>
);
const Alert = () => (
  <Glyph size={14}>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 7.5v5.5M12 16.5v.01" />
  </Glyph>
);
const Bug = () => (
  <Glyph size={18} strokeWidth={2}>
    <rect x="7" y="7" width="10" height="13" rx="5" />
    <path d="M9 7V5a3 3 0 0 1 6 0v2M3 12h4M17 12h4M4 7l3 2M20 7l-3 2M4 19l3-2M20 19l-3-2" />
  </Glyph>
);

function ReleaseCard(props: {
  title: string;
  pill: ReactNode;
  you?: boolean;
  takesFocus?: boolean;
  children: ReactNode;
}) {
  const card = useRef<HTMLElement>(null);
  const { takesFocus } = props;
  useEffect(() => {
    if (takesFocus && document.activeElement === document.body) card.current?.focus();
  }, [takesFocus]);
  return (
    <section
      ref={card}
      tabIndex={-1}
      className={`pane strong rl ${props.you ? 'you' : ''}`}
      aria-label="Your change"
      aria-live="polite"
    >
      <div className="rl-hd">
        <span className="pill work">{props.pill}</span>
        <b>{props.title}</b>
      </div>
      {props.children}
    </section>
  );
}

/** The board's "Going live": its steps, the first `done` of them behind it and the next one under way. */
export function GlassEditorGoingLive({
  title,
  steps,
  done,
  takesFocus,
}: {
  title: string;
  steps: string[];
  done: number;
  /** It took the place of a button that was pressed. */
  takesFocus?: boolean;
}) {
  const percent = Math.round((done / steps.length) * 100);
  return (
    <ReleaseCard title={title} pill="Going live" takesFocus={takesFocus}>
      <ol className="rl-steps">
        {steps.map((step, index) => (
          <li
            key={step}
            className={index < done ? 'done' : index === done ? 'now' : undefined}
            aria-current={index === done ? 'step' : undefined}
          >
            <span className="rl-dot">
              <Check />
            </span>
            <span>{step}</span>
          </li>
        ))}
      </ol>
      <div
        className="bar thin"
        role="progressbar"
        aria-label="Going live"
        aria-valuenow={percent}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <b style={{ width: `${percent}%` }} />
      </div>
    </ReleaseCard>
  );
}

/**
 * The board's "Live": the version players have and since when. Play opens that version, as players get it. A private
 * game has no players, so there the change is `Ready`.
 */
export function GlassEditorLive({
  title,
  version,
  playUrl,
  own,
}: {
  title: string;
  version: string;
  playUrl: string;
  own?: boolean;
}) {
  const pill = (
    <>
      <Check />
      {own ? 'Ready' : 'Live'}
    </>
  );
  return (
    <ReleaseCard title={title} pill={pill}>
      <div className="rl-row">
        <span className="sub">{version}</span>
        <div className="sp" />
        <a className="orb sm send" href={playUrl} aria-label={own ? 'Play' : 'Play on prod'}>
          <ReviewGlyph name="play" size={20} />
        </a>
      </div>
    </ReleaseCard>
  );
}

/** The board's "Not live": what stopped, and the two things to do about it. */
export function GlassEditorNotLive({
  title,
  reason,
  retrying,
  onRetry,
  reportTo,
}: {
  title: string;
  reason: string;
  retrying?: boolean;
  /** Left out for somebody who may not release. */
  onRetry?(): void;
  reportTo: string;
}) {
  const pill = (
    <>
      <Alert />
      Not live
    </>
  );
  return (
    <ReleaseCard title={title} pill={pill} you>
      <div className="rl-alert" role="alert">
        <Alert />
        {reason}
      </div>
      <div className="rl-row">
        {onRetry && (
          <GlassBoardButton
            className="btn info sm"
            aria-busy={retrying || undefined}
            onClick={retrying ? undefined : onRetry}
          >
            Try again
          </GlassBoardButton>
        )}
        <div className="sp" />
        <Link className="orb sm" to={reportTo} aria-label="Report it">
          <Bug />
        </Link>
      </div>
    </ReleaseCard>
  );
}
