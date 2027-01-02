import { createContext, type MouseEvent, type PointerEvent } from 'react';

import type { AssetBrowserItem } from './types';

/** Carries an asset's picture out of the browser, such as into a room of the game. */
export type AssetBrowserCarry = {
  press(item: AssetBrowserItem, event: PointerEvent): void;
  /** False for the click that ends a drag. */
  tapped(event: MouseEvent): boolean;
};

/** What the screen around the browser gives its cards. */
export const AssetBrowserCarryContext = createContext<AssetBrowserCarry | undefined>(undefined);
