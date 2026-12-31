import { useState } from 'react';

import { GlassButton, GlassDialog } from '../../components/glass';
import { api } from '../../lib/api/client';
import { canAskForPush, requestPushPermission, subscribePush } from '../../lib/notify';
import './limit-reached.css';

// "09:00", on the creator's own clock.
export const clockText = (at: Date): string =>
  at.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

// "Thu 09:00": the reset the refusal named, in the creator's own clock (artboard LimitReached).
export function agentsStartText(resetsAt: string): string {
  const at = new Date(resetsAt);
  return `${at.toLocaleDateString(undefined, { weekday: 'short' })} ${clockText(at)}`;
}

/**
 * The one sheet a creator sees when a request is refused at zero Minerals (#2255, docs/design/ux-canvas/project/LimitReached.dc.html):
 * when agents start again, that hand edits stay free, the refused request kept, and Remind me / Edit by hand.
 */
export function LimitReachedSheet({
  resetsAt,
  request,
  remindUrl,
  onEditByHand,
  onClose,
}: {
  resetsAt: string;
  request?: string;
  /** Where the reminder opens; defaults to the current page. */
  remindUrl?: string;
  onEditByHand?(): void;
  onClose(): void;
}) {
  const [remind, setRemind] = useState<'idle' | 'sending' | 'set' | 'failed'>('idle');
  const remindMe = async () => {
    setRemind('sending');
    // Asked only from this tap; a refused or failed push still leaves the in-app notice.
    if (canAskForPush())
      await requestPushPermission()
        .then((permission) => (permission === 'granted' ? subscribePush() : undefined))
        .catch(() => undefined);
    try {
      await api('/energy/reminders', {
        method: 'POST',
        json: {
          at: resetsAt,
          ...(request ? { request: request.slice(0, 300) } : {}),
          url: remindUrl ?? `${window.location.pathname}${window.location.search}`,
        },
      });
      setRemind('set');
    } catch {
      setRemind('failed');
    }
  };
  return (
    <GlassDialog
      title="Out of Minerals"
      onClose={onClose}
      className="limit-reached"
      backdropClassName="ogm-scrim-behind ogm-scrim-screen limit-reached-scrim"
    >
      <img className="limit-reached-art" src="/resources/minerals.svg" alt="" />
      <p className="limit-reached-when">
        Agents start again <b>{agentsStartText(resetsAt)}</b>.
        <br />
        Playing and editing by hand stay free.
      </p>
      {request ? (
        <div className="limit-reached-saved">
          <svg
            viewBox="0 0 24 24"
            width="20"
            height="20"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M5 5h14a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H10l-5 4v-4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z" />
          </svg>
          <span>“{request}” is saved</span>
        </div>
      ) : null}
      {remind === 'failed' ? (
        <p className="limit-reached-error" role="alert">
          The reminder could not be set. Try again.
        </p>
      ) : null}
      <div className="limit-reached-actions">
        <GlassButton
          material="canvas"
          labelStyle="body"
          disabled={remind === 'sending' || remind === 'set'}
          onClick={() => void remindMe()}
        >
          {remind === 'set' ? 'Reminder set' : 'Remind me'}
        </GlassButton>
        {onEditByHand ? (
          <GlassButton material="canvas" labelStyle="display" tone="go" onClick={onEditByHand}>
            Edit by hand
          </GlassButton>
        ) : null}
      </div>
    </GlassDialog>
  );
}
