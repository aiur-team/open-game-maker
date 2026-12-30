import { useSyncExternalStore, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

import type { AdminAllowedUser } from './types';

const landscapeQuery = '(orientation: landscape) and (max-height: 600px)';
function subscribeLandscape(onChange: () => void) {
  const media = window.matchMedia?.(landscapeQuery);
  media?.addEventListener('change', onChange);
  return () => media?.removeEventListener('change', onChange);
}
function landscapeSnapshot() {
  return window.matchMedia?.(landscapeQuery).matches ?? false;
}

/** The boards' plus (Admin.dc.html, Users.dc.html `.acts`). */
export function PlusIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

export function MailIcon() {
  return (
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
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="M3 7l9 6 9-6" />
    </svg>
  );
}

const sentDate = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });

/** When the invite went out: adding a user sends it at once, and Resend sends it again. */
export function sentText(user: AdminAllowedUser, resent: boolean): string {
  const added = new Date(user.addedAt);
  if (resent || added.toDateString() === new Date().toDateString()) return 'Sent today';
  return Number.isNaN(added.getTime()) ? 'Invited' : `Sent ${sentDate.format(added)}`;
}

/** Over the whole page, the Menu button included, as on UserType.dc.html. */
export function UserSheetHost({ landscape, children }: { landscape: boolean; children: ReactNode }) {
  return createPortal(
    <div className="glass-users glass-users-overlay" data-landscape={landscape || undefined}>
      {children}
    </div>,
    document.body,
  );
}

/** The boards' sideways layout, with the invite form beside the list. */
export const useLandscapeUsers = () => useSyncExternalStore(subscribeLandscape, landscapeSnapshot, () => false);

/** Escape closes the sheet; Tab goes round its buttons. */
export function keepKeysInSheet(event: KeyboardEvent<HTMLElement>, close: () => void) {
  if (event.key === 'Escape') {
    event.preventDefault();
    close();
  }
  if (event.key !== 'Tab') return;
  const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
  if (!buttons.length) {
    event.preventDefault();
    return;
  }
  if (event.target === event.currentTarget) {
    event.preventDefault();
    (event.shiftKey ? buttons.at(-1) : buttons[0])?.focus();
    return;
  }
  if (event.shiftKey && document.activeElement === buttons[0]) {
    event.preventDefault();
    buttons.at(-1)?.focus();
  } else if (!event.shiftKey && document.activeElement === buttons.at(-1)) {
    event.preventDefault();
    buttons[0]?.focus();
  }
}
