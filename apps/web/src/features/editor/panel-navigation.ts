import { createContext, useContext } from 'react';

/** The workspace owns the chat sheet; the editor rail can toggle it without duplicating the sheet. */
export const PanelNavigationContext = createContext<{
  chat(): void;
  openChat?(): void;
  /** Why the chat is switched off, if it is. */
  chatDisabledReason?: string;
  closeChat(): void;
  map(): void;
  closeMap(): void;
  /** Shows a task's chat in the panel. Without it, one opens in a window of its own. */
  openTask?(jobId: string): void;
  /** The id a task's chat gives its heading when it fills a window of its own, which that heading names. */
  windowTitleId?: string;
  chatOpen: boolean;
  chatVisible?: boolean;
}>({
  chat: () => {},
  closeChat: () => {},
  map: () => {},
  closeMap: () => {},
  chatOpen: false,
});
export const usePanelNavigation = () => useContext(PanelNavigationContext);
