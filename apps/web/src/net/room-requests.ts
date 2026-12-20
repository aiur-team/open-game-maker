/** Protocol-2 messages a game sends and the room takes as they are. */
export const ROOM_REQUESTS = [
  'net.inputs',
  'net.state',
  'net.checksum',
  'net.timing',
  'net.recovery.request',
  'net.recovery',
  'net.start.request',
  'net.end.request',
  'net.pause.ack',
  'net.pause.late',
  'net.pause.position',
] as const;

export function isRoomRequest(type: string): boolean {
  return (ROOM_REQUESTS as readonly string[]).includes(type);
}
