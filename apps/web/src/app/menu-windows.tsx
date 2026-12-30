import { useEffect, useState, type ComponentProps } from 'react';

import { useThreadStore } from '../features/executor-thread/thread';
import { picturesThere } from '../routes/games/pictures-there';
import { lazyScreen } from './lazy-screen';
import { inPanel, overPage, TicketConversation } from './windows';

const script = () => import('./menu-windows-script');

export const DecisionDeck = lazyScreen(script, 'DecisionDeck', overPage);
export const QuestionSession = lazyScreen(script, 'QuestionSession', overPage);
export const BuildPanel = lazyScreen(script, 'BuildPanel', inPanel);
const Thread = lazyScreen(script, 'ExecutorThread', overPage);

/** Kept from its first opening on: it holds the files of a message that is not sent yet. */
export function ExecutorThread(props: ComponentProps<typeof Thread>) {
  const open = useThreadStore((state) => state.open);
  const [kept, setKept] = useState(open);
  if (open && !kept) setKept(true);
  return kept ? <Thread {...props} /> : null;
}
ExecutorThread.load = Thread.load;

const fetchAhead = () => void Promise.all([TicketConversation.load(), BuildPanel.load()]).catch(() => {});

/** A creator's windows come after the list's pictures, or with the menu when that is opened first (#4977). */
export function useMenuWindowsAhead(open: boolean, creator: boolean): void {
  useEffect(() => {
    if (!creator) return;
    if (open) fetchAhead();
    else void picturesThere.then(fetchAhead);
  }, [open, creator]);
}
