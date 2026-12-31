import { readRoomCode } from '@ogm/contracts/browser';

export const isRoomCode = (reference: string): boolean => readRoomCode(reference) !== undefined;

/** The page of an invite link: `/join/<token or code>`, or a room's own `/<game>/join/<code>`. */
export const isInvitePath = (path: string): boolean => /^\/(?:[^/?#]+\/)?join\//u.test(path);

/** An app invite URL or a room code, safe to append to the shared join route. */
export function roomInviteReference(input: string): string | undefined {
  const value = input.trim();
  const code = readRoomCode(value);
  if (code) return code;
  try {
    const url = new URL(value, window.location.origin);
    if (url.origin !== window.location.origin || url.username || url.password || url.search || url.hash) return;
    const reference = /^\/(?:[^/]+\/)?join\/([A-Za-z0-9_-]+)$/u.exec(url.pathname)?.[1];
    return reference && (readRoomCode(reference) ?? reference);
  } catch {
    return undefined;
  }
}
