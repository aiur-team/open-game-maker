import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { GlowBackdrop } from '../../features/commands-inbox/GlowBackdrop';
import { Icon } from '../../components/Icon';
import { GlassButton, GlassOrb, GlassPinnedNav } from '../../components/glass';

// The glossy review surface: the games screen's drifting glows behind glass, with the app's own header for
// getting around.
export function ReviewFrame({
  head,
  headClass,
  glow,
  children,
}: {
  head?: ReactNode;
  headClass?: string;
  glow?: 'studio' | 'canvas';
  children?: ReactNode;
}) {
  return (
    <div className="review-screen">
      <GlowBackdrop presentation={glow ?? (head ? 'studio' : 'canvas')} />
      {head && (
        <GlassPinnedNav className={['review-screen-head', headClass].filter(Boolean).join(' ')}>{head}</GlassPinnedNav>
      )}
      {children}
    </div>
  );
}

export function CloseButton({ onClose }: { onClose(): void }) {
  return (
    <GlassOrb className="review-screen-close" material="canvas" onClick={onClose} aria-label="Close">
      <Icon name="canvasClose" size={18} />
    </GlassOrb>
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
    <ReviewFrame
      head={
        <>
          <h1>Review</h1>
          <CloseButton onClose={onClose} />
        </>
      }
    >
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
      <span aria-hidden="true" className="review-screen-step review-screen-step-off tap-secondary">
        <Icon name={icon} />
      </span>
    );
  }
  return (
    <Link aria-label={label} className="review-screen-step tap-secondary" replace to={to}>
      <Icon name={icon} />
    </Link>
  );
}
