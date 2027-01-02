import type { Client, ClientPrivate } from '@colyseus/core';
import type { RoomGrant } from '@ogm/contracts';

export const userOf = (page: Client) => (page.auth as RoomGrant).sub;
export const isOpen = (page: Client) => (page as Client & ClientPrivate).readyState === WebSocket.OPEN;

/** 0 is a page in use, 1 one that he has left, 2 one beside the page he plays on. */
const disuse = (page: Client) => (page.userData?.aside ? 2 : page.userData?.away ? 1 : 0);

/**
 * A page whose player has gone on to another one of his in the same room (#3988), or plays on another one (#4008). A
 * hidden page draws no frame, so its game never reaches the tick where a match stops, and a pause that waits for it holds
 * everybody up.
 */
export function isLeftBehind(client: Client, pages: readonly Client[]): boolean {
  return pages.some((page) => disuse(page) < disuse(client) && userOf(page) === userOf(client));
}

/**
 * One of the pages that remain when a player has closed another one, if he had left them all before: he is away now. A
 * page that the room is closing does not count: whoever is sent out loses all his pages, one after the other.
 */
export function awayFromAll(userId: string, pages: readonly Client[]): Client | undefined {
  const rest = pages.filter((page) => userOf(page) === userId && isOpen(page));
  return rest.every((page) => page.userData?.away === true) ? rest[0] : undefined;
}
