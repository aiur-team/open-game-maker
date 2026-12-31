import type { GameFault } from '@ogm/contracts/browser';

/* The game's end reports at most one loss a second, so this quiet covers the whole rush. */
const QUIET_MS = 1_500;
/* A game that cannot read something that is said again reports a loss again: this bounds that. */
const BETWEEN_MS = 10_000;

type Match = { epoch: string; seats?: unknown; primarySeat?: number };

/**
 * The game says when it threw messages away, because too many arrived at once (#3861). One of them may have been a
 * resume or a match's start, so once it is quiet the app says once more where things stand: the match that is on,
 * whether it waits, and whether the game is paused.
 */
export function sayAgain() {
  let match: { told: Match; send: (told: Match) => void } | undefined;
  let waits: (() => void) | undefined;
  let lifecycle: (() => void) | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let saidAt = -Infinity;
  const repeat = (gone: () => boolean) => {
    if (gone()) return;
    saidAt = Date.now();
    match?.send(match.told);
    waits?.();
    lifecycle?.();
  };
  return {
    /** Every message that says where things stand, with the way to send it. */
    said(type: string, payload: unknown, send: (type: string, payload: unknown) => void): void {
      const epoch = (payload as { epoch?: string }).epoch;
      if (type === 'lifecycle.pause' || type === 'lifecycle.resume') lifecycle = () => send(type, payload);
      else if (type === 'net.start') {
        match = { told: payload as Match, send: (told) => send(type, told) };
        waits = undefined;
      } else if (type === 'net.pause' || type === 'net.pause.prepare' || type === 'net.resume') {
        waits = () => send(type, payload);
      } else if (type === 'net.seats' && match && match.told.epoch === epoch) {
        match.told = { ...match.told, seats: (payload as Match).seats };
      } else if (type === 'net.primary' && match && match.told.epoch === epoch) {
        match.told = { ...match.told, primarySeat: (payload as { seat: number }).seat };
      } else if (type === 'net.epoch.end' || type === 'net.start.cancel' || type === 'net.room.detached') {
        match = undefined;
        waits = undefined;
      }
    },
    /** The frame's fault listener, in front of the app's own: a loss to a rush is answered until the frame is gone. */
    faultsTo(listener: ((fault: GameFault) => void) | undefined, gone: () => boolean) {
      return (fault: GameFault): void => {
        listener?.(fault);
        const { message } = fault;
        if (!message.startsWith('dropped:') || !message.includes('rateLimited')) return;
        clearTimeout(timer);
        timer = setTimeout(() => repeat(gone), Math.max(QUIET_MS, saidAt + BETWEEN_MS - Date.now()));
      };
    },
  };
}
