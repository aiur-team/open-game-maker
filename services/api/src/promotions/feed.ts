import type { AppDeps } from '../app/types.js';
import { startPublishedDesigns } from '../published-design/store.js';
import { startPublishedCards } from './cards.js';
import { startGameListing } from './listing.js';

/** Studio: what goes to prod by itself, without a promotion (#3723): the live designs, the cards and the list of games. */
export function startProdFeed(deps: AppDeps): { stop: () => void } {
  const loops = [startPublishedDesigns(deps), startPublishedCards(deps), startGameListing(deps)];
  return { stop: () => loops.forEach((loop) => loop.stop()) };
}
