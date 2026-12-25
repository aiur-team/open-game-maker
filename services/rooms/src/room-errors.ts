import { ServerError, type Client } from '@colyseus/core';
import type { RoomGrant } from '@ogm/contracts';

export function rejection(code: object, status: number): never {
  throw new ServerError(status, JSON.stringify(code));
}

export function clientGrant(client: Client): RoomGrant {
  return client.auth as RoomGrant;
}
