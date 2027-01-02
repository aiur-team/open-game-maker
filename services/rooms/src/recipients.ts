import type { Client } from '@colyseus/core';
import type { NetClientMessage } from '@ogm/contracts';

import { clientGrant } from './room-errors.js';
import { type RoutingResult, recipientsFor } from './routing.js';
import { seatRecords } from './seats.js';
import type { GameRoomState } from './state.js';

/** The connections of one account. */
export function sessionsOf(clients: readonly Client[], userId: string): string[] {
  return clients.filter((client) => clientGrant(client).sub === userId).map((client) => client.sessionId);
}

/** Which of the room's connections get this message from a seat. */
export function roomRecipients(
  state: GameRoomState,
  clients: readonly Client[],
  message: NetClientMessage,
  sender: { sessionId: string; seat: number },
): RoutingResult {
  return recipientsFor({
    message,
    senderSessionId: sender.sessionId,
    senderSeat: sender.seat,
    seats: seatRecords(state, (userId) => sessionsOf(clients, userId)),
    spectators: [...state.spectators].map((userId) => ({ userId, sessions: sessionsOf(clients, userId) })),
    primarySeat: state.primarySeat,
  });
}
