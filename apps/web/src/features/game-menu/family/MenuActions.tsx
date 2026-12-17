import { Link } from 'react-router';

import { GlassPlayButton } from '../../../components/glass';
import { Icon } from '../../../components/Icon';
import type { EditMenuAction } from '../EditMenu';
import { LeaveGameButton } from './LeaveGameButton';

export function MenuActions({
  play,
  games,
  onClose,
}: {
  play?: EditMenuAction;
  games?: EditMenuAction;
  onClose(): void;
}) {
  return (
    <div className="mf-pair">
      {play ? (
        <GlassPlayButton
          wide
          data-part="play"
          disabled={play.disabled}
          onClick={() => {
            onClose();
            play.onSelect();
          }}
        />
      ) : null}
      {games ? (
        <LeaveGameButton
          disabled={games.disabled}
          onClick={() => {
            onClose();
            games.onSelect();
          }}
        />
      ) : (
        <Link className="ogm-glass-button ogm-tone-glass ogm-size-md ogm-block" to="/all" onClick={onClose}>
          <Icon name="games" />
          Games
        </Link>
      )}
    </div>
  );
}
