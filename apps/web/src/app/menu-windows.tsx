import { useEffect, useState, type ComponentProps } from 'react';

import { useThreadStore } from '../features/executor-thread/thread';
import { picturesThere } from '../routes/games/pictures-there';
import { lazyScreen } from './lazy-screen';
import { inPanel, overPage, sharedWindows } from './windows';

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

const ownWindows = [DecisionDeck, QuestionSession, BuildPanel, ExecutorThread];

/** Fetches every window ahead, those of the menu and those that the lists and chats open. */
export async function loadWindows(): Promise<void> {
  await Promise.all([...ownWindows, ...sharedWindows].map((window) => window.load()));
}
const fetchAhead = () => void loadWindows().catch(() => {});

/**
 * Whether this menu has the creator's windows. Their scripts come after the list's pictures, or with the menu when that
 * is opened first (#4977).
 */
export function useCreatorWindows(open: boolean, creatorId: string | undefined): boolean {
  const creator = creatorId !== undefined;
  useEffect(() => {
    if (!creator) return;
    if (open) fetchAhead();
    else void picturesThere.then(fetchAhead);
  }, [open, creator]);
  return creator;
}
