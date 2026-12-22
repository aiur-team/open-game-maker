import type { Client } from '@colyseus/core';
import type { RoomGrant } from '@ogm/contracts';

const userOf = (client: Client) => (client.auth as RoomGrant).sub;

/**
 * A page whose player has gone on to another one of his in the same room (#3988). A hidden page draws no frame, so its
 * game never reaches the tick where a match stops, and a pause that waits for it holds everybody up.
 */
export function isLeftBehind(client: Client, pages: readonly Client[]): boolean {
  return (
    client.userData?.away === true && pages.some((page) => !page.userData?.away && userOf(page) === userOf(client))
  );
}
