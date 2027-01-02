import type { AppDeps } from '../app/types.js';
import { startNoticeHandover } from '../notify/handover.js';
import { startPublishedDesigns } from '../published-design/store.js';
import { startPublishedCards } from './cards.js';
import { startGameListing } from './listing.js';
import { startPlayersVersions } from './players.js';

/**
 * Studio: what goes to prod by itself: the live designs, the cards, the list of games (#3723), live versions (#4519) and
 * notices for phones (#34). */
export function startProdFeed(deps: AppDeps): { stop: () => void } {
  const loops = [
    startPublishedDesigns(deps),
    startPublishedCards(deps),
    startGameListing(deps),
    startPlayersVersions(deps),
    startNoticeHandover(deps),
  ];
  return { stop: () => loops.forEach((loop) => loop.stop()) };
}
