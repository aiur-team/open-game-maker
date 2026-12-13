import { createContext, useContext } from 'react';

/** The workspace owns the chat sheet and picks panel; editor tools can open or close them. */
export const PanelNavigationContext = createContext<{
  openChat?(): void;
  closeChat(): void;
  map(): void;
  closeMap(): void;
  mapOpen: boolean;
  chatOpen: boolean;
  bottomControlsHeight?: number;
}>({
  closeChat: () => {},
  map: () => {},
  closeMap: () => {},
  mapOpen: false,
  chatOpen: false,
});
export const usePanelNavigation = () => useContext(PanelNavigationContext);
