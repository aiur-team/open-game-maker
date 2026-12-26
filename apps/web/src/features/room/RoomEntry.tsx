import type { JoinRejection } from '@ogm/contracts';

import { GlassButton, GlassPane } from '../../components/glass';

import type { RoomStatus } from '../../net/room-store';
import type { RoomSessionSnapshot } from './session';

type RejectionAction = { message: string; label: string; reload: boolean };

const matchRunning: RejectionAction = {
  message: 'A match is running. You join when it ends.',
  label: 'Back to games',
  reload: false,
};

export function rejectionAction(rejection: JoinRejection): RejectionAction {
  switch (rejection.code) {
    case 'BUILD_MISMATCH':
      return { message: 'The game was updated', label: 'Reload', reload: true };
    case 'ROOM_FULL':
      return { message: `Room is full (${rejection.max})`, label: 'Back to games', reload: false };
    case 'PROTOCOL_MISMATCH':
      return { message: 'The game needs to reload', label: 'Reload', reload: true };
    case 'RULESET_MISMATCH':
      return { message: 'The game was updated', label: 'Reload', reload: true };
    case 'SEAT_TAKEN':
      return { message: 'That seat is taken', label: 'Back to games', reload: false };
    case 'ROOM_ENDED':
      return { message: 'Room ended', label: 'Back to games', reload: false };
    case 'GRANT_INVALID':
    case 'GRANT_EXPIRED':
    case 'GRANT_REVOKED':
      return { message: 'Ask for a new link', label: 'Back to games', reload: false };
  }
}

/** What a player reads who is refused or has to wait, with his way out. */
function entryAction(status: RoomStatus, rejection: JoinRejection | undefined): RejectionAction | undefined {
  if (status === 'waiting') return matchRunning;
  return status === 'rejected' && rejection !== undefined ? rejectionAction(rejection) : undefined;
}

/** What a player reads who is not in the room, or not yet. */
function entryMessage(status: RoomStatus, rejection: JoinRejection | undefined, gameTitle: string): string | undefined {
  if (status === 'connected' || status === 'ended' || status === 'idle') return undefined;
  const action = entryAction(status, rejection);
  if (action !== undefined) return action.message;
  if (status === 'reconnecting') return 'Reconnecting…';
  return status === 'desynced' ? 'Catching up…' : `Joining ${gameTitle}…`;
}

/** The line above Resume. The pause menu opens when a player leaves the page, and covers what the room says there. */
export function roomNote(room: RoomSessionSnapshot | undefined, gameTitle: string): string | undefined {
  if (room === undefined) return undefined;
  const without = room.matchPause?.without?.join(' and ');
  const pausedBy = room.matchPause && (without ? `Going on without ${without}` : `Paused by ${room.matchPause.name}`);
  return entryMessage(room.status, room.rejection, gameTitle) ?? pausedBy;
}

type RoomEntryProps = {
  gameTitle: string;
  onLeave(): void;
  onReload?: () => void;
  rejection?: JoinRejection;
  status: RoomStatus;
};

export function RoomEntry({
  gameTitle,
  onLeave,
  onReload = () => window.location.reload(),
  rejection,
  status,
}: RoomEntryProps) {
  const message = entryMessage(status, rejection, gameTitle);
  if (message === undefined) return null;

  const action = entryAction(status, rejection);
  if (action !== undefined) {
    return (
      <div className="room-entry" role="status" aria-live="polite">
        <GlassPane strong className="room-phase-card">
          <p>{message}</p>
          <GlassButton tone="go" size="lg" onClick={action.reload ? onReload : onLeave}>
            {action.label}
          </GlassButton>
        </GlassPane>
      </div>
    );
  }

  return (
    <div className="room-entry" role="status" aria-live="polite">
      <div className="room-phase-card">{message}</div>
    </div>
  );
}
