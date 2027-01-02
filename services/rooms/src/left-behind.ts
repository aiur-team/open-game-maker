import type { Client, ClientPrivate } from '@colyseus/core';
import type { RoomGrant } from '@ogm/contracts';

const userOf = (page: Client) => (page.auth as RoomGrant).sub;
const isOpen = (page: Client) => (page as Client & ClientPrivate).readyState === WebSocket.OPEN;

/**
 * A page whose player has gone on to another one of his in the same room (#3988). A hidden page draws no frame, so its
 * game never reaches the tick where a match stops, and a pause that waits for it holds everybody up.
 */
export function isLeftBehind(client: Client, pages: readonly Client[]): boolean {
  return (
    client.userData?.away === true && pages.some((page) => !page.userData?.away && userOf(page) === userOf(client))
  );
}

/**
 * One of the pages that remain when a player has closed another one, if he had left them all before: he is away now. A
 * page that the room is closing does not count: whoever is sent out loses all his pages, one after the other.
 */
export function awayFromAll(userId: string, pages: readonly Client[]): Client | undefined {
  const rest = pages.filter((page) => userOf(page) === userId && isOpen(page));
  return rest.every((page) => page.userData?.away === true) ? rest[0] : undefined;
}

/** The player plays on with `client`, so those of his other pages that stand still count as left. */
export function leaveFrozen(client: Client, silent: readonly Client[]): void {
  for (const page of silent)
    if (page !== client && userOf(page) === userOf(client))
      page.userData = { ...page.userData, away: true, frozen: true };
}

/** Its game runs again. It had only counted as left because it stood still. */
export function unfreeze(page: Client): void {
  if (page.userData?.frozen) page.userData = { ...page.userData, away: false, frozen: false };
}
