import { lazyScreen } from './lazy-screen';
import { inPanel, overPage, TicketConversation } from './windows';

const script = () => import('./menu-windows-script');

export const DecisionDeck = lazyScreen(script, 'DecisionDeck', overPage);
export const ExecutorThread = lazyScreen(script, 'ExecutorThread', overPage);
export const QuestionSession = lazyScreen(script, 'QuestionSession', overPage);
export const BuildPanel = lazyScreen(script, 'BuildPanel', inPanel);

/** Fetches ahead what the menu and its lists open; opening a window asks again when that fails. */
export const loadWindows = () => Promise.all([TicketConversation.load(), BuildPanel.load()]).then(() => {});
