import type { RefObject } from 'react';

import { GlassButton, GlassTag } from '../../components/glass';
import { openConversation } from '../build-chat/conversation';

/** Where a report stands after Send: on its way, stored, or not confirmed and ready to send again. */
export function BugDelivery({
  state,
  unconfirmed,
  retryDisabled,
  sendingStatus,
  onRetry,
  onDiscard,
}: {
  state: 'compose' | 'sending' | 'failed' | 'sent';
  /** The report may have been stored already, so Retry sends the same one. */
  unconfirmed: boolean;
  retryDisabled: boolean;
  sendingStatus: RefObject<HTMLParagraphElement | null>;
  onRetry(): void;
  onDiscard?(): void;
}) {
  if (state === 'compose') return null;
  if (state === 'failed')
    return (
      <div className="game-menu-stat">
        {unconfirmed ? 'Delivery unconfirmed' : 'Not sent'}
        <GlassButton tone="ghost" size="sm" autoFocus aria-disabled={retryDisabled} onClick={onRetry}>
          Retry
        </GlassButton>
        {onDiscard && (
          <GlassButton tone="ghost" size="sm" onClick={onDiscard}>
            Discard
          </GlassButton>
        )}
      </div>
    );
  return (
    <p ref={sendingStatus} className="play-bug-status" role="status">
      {state === 'sending' ? 'Sending…' : 'Report sent. Thank you!'}
    </p>
  );
}

export function BugSentActions({ jobId, onBack }: { jobId?: string; onBack(): void }) {
  return (
    <div className="game-menu-choice">
      {jobId && (
        <GlassButton
          block
          onClick={() => {
            openConversation(jobId);
            onBack();
          }}
        >
          Keep talking to the agent
        </GlassButton>
      )}
      <GlassButton tone="go" block autoFocus onClick={onBack}>
        Close
      </GlassButton>
    </div>
  );
}

export function PrivateIssueTag() {
  return (
    <GlassTag>
      <svg
        viewBox="0 0 24 24"
        width="14"
        height="14"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        aria-hidden="true"
      >
        <rect x="5" y="11" width="14" height="10" rx="2" />
        <path d="M8 11V8a4 4 0 0 1 8 0v3" />
      </svg>
      Private issue
    </GlassTag>
  );
}

/** The board's keyboard on Type instead (BugReport.dc.html). */
export function KeyboardIcon() {
  return (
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
      <rect x="3" y="6" width="18" height="12" rx="2" />
      <path d="M7 10h.01M11 10h.01M15 10h.01M7 14h10" />
    </svg>
  );
}
