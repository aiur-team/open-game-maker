import type { JoinRejection } from '@ogm/contracts';

import { GlassButton, GlassPane } from '../../components/glass';

import type { RoomStatus } from '../../net/room-store';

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
  if (status === 'connected' || status === 'ended' || status === 'idle') return null;

  const refused = status === 'rejected' && rejection !== undefined ? rejectionAction(rejection) : undefined;
  const action = status === 'waiting' ? matchRunning : refused;
  if (action !== undefined) {
    return (
      <div className="room-entry" role="status" aria-live="polite">
        <GlassPane strong className="room-phase-card">
          <p>{action.message}</p>
          <GlassButton tone="go" size="lg" onClick={action.reload ? onReload : onLeave}>
            {action.label}
          </GlassButton>
        </GlassPane>
      </div>
    );
  }

  const message =
    status === 'reconnecting' ? 'Reconnecting…' : status === 'desynced' ? 'Catching up…' : `Joining ${gameTitle}…`;
  return (
    <div className="room-entry" role="status" aria-live="polite">
      <div className="room-phase-card">{message}</div>
    </div>
  );
}
