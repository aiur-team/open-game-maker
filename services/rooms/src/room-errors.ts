import { ServerError, type Client } from '@colyseus/core';
import type { DesignTx, RoomGrant } from '@ogm/contracts';

export function rejection(code: object, status: number): never {
  throw new ServerError(status, JSON.stringify(code));
}

export function clientGrant(client: Client): RoomGrant {
  return client.auth as RoomGrant;
}

/** Who may not edit hears only that there is a newer revision, as when the host leaves the changes out. */
export function sendDesign(clients: Iterable<Client>, from: Client, type: string, tx: DesignTx): void {
  for (const peer of clients)
    if (peer !== from) peer.send(type, { tx: clientGrant(peer).edits ? tx : { ...tx, patches: [] } });
}
