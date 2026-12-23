import type { ReactNode } from 'react';
import { Link } from 'react-router';

import { GlassButton } from '../../components/glass';
import './dead-end.css';

/**
 * An address that leads nowhere for this person, or a screen that crashed and can be tried again (`onRetry`): what is
 * wrong in plain words, and the way to their games.
 */
export function DeadEnd({ children, onRetry }: { children: ReactNode; onRetry?(): void }) {
  return (
    <div className="screen-error dead-end" role={onRetry ? 'alert' : 'status'}>
      <p>{children}</p>
      {onRetry && (
        <GlassButton tone="go" onClick={onRetry}>
          Try again
        </GlassButton>
      )}
      <Link
        className={`ogm-glass-button ogm-tone-${onRetry ? 'glass' : 'go'} ogm-size-md`}
        to="/all"
        // After a crash the games page does not open its first game by itself: that game may be what crashed.
        state={onRetry && { spotlightDismissed: true }}
      >
        Your games
      </Link>
    </div>
  );
}
