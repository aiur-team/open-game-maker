import type { NetServerMessage } from '@ogm/contracts/browser';

/** The room is heard at least once a second while a match is on: its tick, and its answers to the page's ping. */
const SILENT_MS = 1_500;
/** The game is told this long before it would go on by itself. */
const AHEAD_MS = 200;

type Resume = Extract<NetServerMessage, { t: 'net.resume' }>;

/**
 * Keeps the game at the common stop when the page cannot hear whether a countdown still runs (#4008).
 *
 * The room announces a resume seconds ahead, and somebody may break the countdown off. A page that has no network at that
 * time would run past the stop, and nobody can come back from there.
 */
export function unheardResume(tellGame: (t: string, payload: unknown) => void, roomNow: () => number) {
  let heardAt = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** The resume that the game does not know about. */
  let held: Omit<Resume, 't' | 'at'> | undefined;
  const forget = () => {
    clearTimeout(timer);
    held = undefined;
  };
  return {
    heard(message?: NetServerMessage): void {
      heardAt = Date.now();
      if (message?.t === 'net.tick') {
        // A broken countdown would have been heard of before this.
        if (held && message.epoch === held.epoch) tellGame('net.resume', held);
        held = undefined;
      }
      // Each of them says anew where the match stands.
      if (message && /^net\.(start|pause|resume|epoch)/.test(message.t)) forget();
      if (message?.t !== 'net.resume' || message.at === undefined) return;
      const { epoch, tick, startAt, at } = message;
      const check = () => {
        if (Date.now() - heardAt < SILENT_MS) return;
        held = { epoch, tick, startAt };
        tellGame('net.pause', held);
      };
      timer = setTimeout(check, Math.max(0, at - AHEAD_MS - roomNow()));
    },
    forget,
  };
}
