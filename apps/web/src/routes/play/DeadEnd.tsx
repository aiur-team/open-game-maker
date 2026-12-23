import type { ReactNode } from 'react';
import { Link } from 'react-router';

import './dead-end.css';

/** An address that leads nowhere for this person: what is wrong in plain words, and the way to their games. */
export function DeadEnd({ children }: { children: ReactNode }) {
  return (
    <div className="screen-error dead-end" role="status">
      <p>{children}</p>
      <Link className="ogm-glass-button ogm-tone-go ogm-size-md" to="/all">
        Your games
      </Link>
    </div>
  );
}
