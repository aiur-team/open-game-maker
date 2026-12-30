import { useEffect, useLayoutEffect, useState, type ComponentProps } from 'react';
import { createPortal } from 'react-dom';

import { GlassTaskLoading } from '../components/glass';
import { forgetOpener, noteOpener } from '../components/dialog-opener';
import { LoadingLine } from '../components/LoadingLine';
import { lazyScreen } from './lazy-screen';

const script = () => import('./windows-script');

/** A window over the page, on the way: the page is already covered, as it will be. */
function WindowLoading() {
  // While rendering: whoever opened the window may be hidden once this is on the page.
  useState(noteOpener);
  // The window's own dialog has read it by then.
  useLayoutEffect(() => forgetOpener, []);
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

export const TicketConversation = lazyScreen(script, 'TicketConversation', overPage);
export const OpenPastRequest = lazyScreen(script, 'OpenPastRequest', inList);
export const GameTool = lazyScreen(script, 'GameTool', inPanel);
export const Chat = lazyScreen(script, 'Chat', inChat);
export const GameConversation = lazyScreen(script, 'GameConversation', inChat);
export const JobChat = lazyScreen(script, 'JobChat', inChat);

const InboxOverPage = lazyScreen(script, 'ReviewInbox', overPage);
const InboxInList = lazyScreen(script, 'ReviewInbox', inList);
/** A request opens in the list; a report, and the editor menu's requests, over the page. */
export function ReviewInbox(props: ComponentProps<typeof InboxOverPage>) {
  return props.inline ? <InboxInList {...props} /> : <InboxOverPage {...props} />;
}
ReviewInbox.load = () => Promise.all([InboxInList.load(), InboxOverPage.load()]).then(() => {});

/** Each window is told apart, so one whose script is there opens without a wait. */
export const sharedWindows = [
  TicketConversation,
  OpenPastRequest,
  ReviewInbox,
  GameTool,
  Chat,
  GameConversation,
  JobChat,
];
