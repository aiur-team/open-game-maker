import { createContext, useContext, type RefObject } from 'react';

/** What the creator has open in the editor: the map scene and the panel beside it, by their ids. */
export type InView = { scene?: string; panel?: string };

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
  chatOpen: boolean;
  chatVisible?: boolean;
  /** A message sent beside the editor says what is open. */
  inView?: RefObject<InView | undefined>;
}>({
  chat: () => {},
  closeChat: () => {},
  map: () => {},
  closeMap: () => {},
  chatOpen: false,
});
export const usePanelNavigation = () => useContext(PanelNavigationContext);
