import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { GlowBackdrop } from '../../features/commands-inbox/GlowBackdrop';
import { Icon } from '../../components/Icon';
import { GlassButton, GlassOrb, GlassPinnedNav } from '../../components/glass';
import { ReviewGlyph } from '../../components/glass/GlassReviewCard';

// The glossy review surface: the games screen's drifting glows behind glass, with the app's own header for
// getting around.
export function ReviewFrame({
  head,
  headClass,
  children,
}: {
  head?: ReactNode;
  headClass?: string;
  children?: ReactNode;
}) {
  return (
    <div className="review-screen">
      <GlowBackdrop presentation="canvas" />
      {head && (
        <GlassPinnedNav className={['review-screen-head ogm-pinned-nav-column', headClass].filter(Boolean).join(' ')}>
          {head}
        </GlassPinnedNav>
      )}
      {children}
    </div>
  );
}

export function CloseButton({ onClose, size }: { onClose(): void; size?: 'sm' }) {
  return (
    <GlassOrb size={size} className="review-screen-close" material="canvas" onClick={onClose} aria-label="Close">
      <Icon name="canvasClose" size={18} />
    </GlassOrb>
  );
}

/** A question's header (Review.dc.html): close, its title in the middle with its place among the others, then the chat. */
export function ReviewHead({
  title,
  place,
  onClose,
  onChat,
  children,
}: {
  title: string;
  /** Such as "1 of 2". */
  place?: string;
  onClose(): void;
  onChat?(): void;
  children?: ReactNode;
}) {
  return (
    <>
      <CloseButton size="sm" onClose={onClose} />
      <div className="review-screen-title">
        <h1>{title}</h1>
        {place && <span>{place}</span>}
      </div>
      <div className="review-screen-head-end">
        {children}
        {onChat && (
          <GlassOrb size="sm" material="canvas" aria-label="Show in chat" onClick={onChat}>
            <ReviewGlyph name="chat" strokeWidth={2} />
          </GlassOrb>
        )}
      </div>
    </>
  );
}

/** The question isn't open: still loading, failed, or answered and gone. */
export function ReviewNotOpen({
  failed,
  loading,
  onRetry,
  onClose,
}: {
  failed: boolean;
  loading: boolean;
  onRetry(): void;
  onClose(): void;
}) {
  return (
    <ReviewFrame head={<ReviewHead title="Review" onClose={onClose} />}>
      {failed ? (
        <div className="review-screen-state">
          <p role="alert">The review could not be loaded.</p>
          <GlassButton onClick={onRetry}>Retry</GlassButton>
        </div>
      ) : (
        <p className="review-screen-state" role="status">
          {loading ? 'Loading the review…' : 'Nothing to review here.'}
        </p>
      )}
    </ReviewFrame>
  );
}

const STEP = 'ogm-glass-orb ogm-tone-glass review-screen-step tap-secondary';

// Previous and next walk the game's questions without closing the deck; each keeps its own draft.
export function StepLink({
  to,
  label,
  icon,
}: {
  to: string | undefined;
  label: string;
  icon: 'caretLeft' | 'caretRight';
}) {
  if (to === undefined) {
    return (
      <span aria-hidden="true" className={`${STEP} review-screen-step-off`}>
        <Icon name={icon} />
      </span>
    );
  }
  return (
    <Link aria-label={label} className={STEP} replace to={to}>
      <Icon name={icon} />
    </Link>
  );
}
