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

/** What a game frame sends that the room code handles: the room's requests, and the frame's own net messages. */
export const FRAME_ROOM_MESSAGES = [
  ...ROOM_REQUESTS,
  'net.input',
  'net.snapshot',
  'net.event',
  'net.ready',
  'net.waiting',
  'net.room.create',
  'net.room.join',
  'net.room.leave',
] as const;

export function isRoomRequest(type: string): boolean {
  return (ROOM_REQUESTS as readonly string[]).includes(type);
}
