import { clockText } from '../../features/energy/LimitReached';
import { isRoomCode } from '../../features/room/invite-reference';
import { ApiError } from '../../lib/api/client';

export interface JoinRefusal {
  message: string;
  /** What to join with once the message is done: it stands in the field already. */
  retry?: string;
  /** No code works until then (epoch ms); without a time the API did not name one. */
  codesLocked?: { until?: number };
}

/** After ten wrong codes in an hour the API takes none, so the page says when the next one works (#3958). */
function tooManyCodes(resetsAt?: string): JoinRefusal {
  const until = resetsAt ? Date.parse(resetsAt) : undefined;
  // The clock shows no seconds: the next full minute, or a try at that time could still be too early.
  const again = until ? `at ${clockText(new Date(Math.ceil(until / 60_000) * 60_000))}` : 'in an hour';
  return {
    message: `Too many wrong codes. Use the invite link, or a code again ${again}.`,
    codesLocked: { until },
  };
}

/** What the Join page says when the API refuses a room code or an invite link. */
export function joinRefusal(error: unknown, reference: string): JoinRefusal {
  if (!(error instanceof ApiError)) return { message: 'Could not join right now' };
  const { error: code, details } = (error.body ?? {}) as { error?: unknown; details?: { resetsAt?: string } };
  if (error.status === 410 && code === 'room_ended') return { message: 'Room ended' };
  if (error.status === 410)
    return { message: isRoomCode(reference) ? 'Room code expired or invalid' : 'Link expired or already used' };
  if (error.status === 403 && code === 'invite_unopened')
    return {
      message: 'Open the invite in your email first.',
      retry: isRoomCode(reference) ? reference : `${window.location.origin}/join/${reference}`,
    };
  if (error.status === 403) return { message: 'Not allowed' };
  if (error.status === 429) return tooManyCodes(details?.resetsAt);
  return { message: 'Could not join right now' };
}
