import { useEffect } from 'react';
import { createPortal } from 'react-dom';

import { GlassTaskLoading } from '../components/glass';
import { LoadingLine } from '../components/LoadingLine';
import { lazyScreen } from './lazy-screen';

const script = () => import('./windows-script');

/** A window over the page, on the way: the page is already covered, as it will be. */
function WindowLoading() {
  return createPortal(
    <div className="ogm-glass-scrim">
      <LoadingLine />
    </div>,
    document.body,
  );
}

/** The opened request stands in for the row that had the focus, so its first button gets it (`focusInto`). */
function RequestLoading() {
  useEffect(
    () => () => {
      requestAnimationFrame(() => {
        if (document.activeElement === document.body)
          document.querySelector<HTMLElement>('.review-request-frame button:not(:disabled)')?.focus();
      });
    },
    [],
  );
  return <GlassTaskLoading label="Loading request…" />;
}

export const overPage = <WindowLoading />;
const inList = <RequestLoading />;
export const inPanel = <p className="mf-note">Loading…</p>;
const inChat = <p role="status">Loading build conversation…</p>;

export const ReviewInbox = lazyScreen(script, 'ReviewInbox', overPage);
export const TicketConversation = lazyScreen(script, 'TicketConversation', overPage);
export const OpenPastRequest = lazyScreen(script, 'OpenPastRequest', inList);
export const RequestInbox = lazyScreen(script, 'ReviewInbox', inList);
export const GameTool = lazyScreen(script, 'GameTool', inPanel);
export const Chat = lazyScreen(script, 'Chat', inChat);
export const GameConversation = lazyScreen(script, 'GameConversation', inChat);
export const JobChat = lazyScreen(script, 'JobChat', inChat);
