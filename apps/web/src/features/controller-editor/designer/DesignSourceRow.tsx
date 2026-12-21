import { useId } from 'react';

import { GlassRow, GlassSelect } from '../../../components/glass';
import { useSession } from '../../../lib/api/session';
import { useGames } from '../../../routes/games/useGames';
import { CUSTOM } from './design-layout';
import './controller-designer.css';

const COPY = 'copy:';

/**
 * The Edit row of the controller designer (core #3402). It always shows this game's name: the player's layout is this
 * game's (Kevin 2026-12-21). The other options are actions: Custom starts empty, and "Copy <game>" copies that game's
 * controls without their actions. Once a layout is saved, "Copy <this game>" goes back to this game's own controls.
 */
export function DesignSourceRow({
  game,
  saved,
  onChange,
  material,
  disabled,
}: {
  /** The game being played, listed even before the games list arrives. */
  game: { id: string; title: string };
  /** Whether the player has saved a layout, so this game's own controls can be copied back. */
  saved: boolean;
  onChange(source: string): void;
  material?: 'card';
  disabled?: boolean;
}) {
  const id = useId();
  /* Signed out there is no list to ask for, and a refused request would mark the catalogue's cache as denied. */
  const { data: session } = useSession();
  const { data: games = [] } = useGames(session ? 'player' : undefined);
  const titled = [
    /* This game's own name wins, so its row and its Copy option always agree. */
    ...new Map([...games.map((item) => [item.id, item.title] as const), [game.id, game.title]]).entries(),
  ].sort((a, b) => a[1].localeCompare(b[1]));
  return (
    <GlassRow
      material={material}
      className="settings-row on-screen-controls-row row"
      data-disabled={disabled || undefined}
    >
      <label htmlFor={id} className="on-screen-controls-label lbl">
        Edit
      </label>
      <GlassSelect
        id={id}
        className="ogm-design-source"
        value={game.id}
        disabled={disabled}
        onChange={(event) => {
          const source = event.target.value;
          if (source === CUSTOM) onChange(CUSTOM);
          else if (source.startsWith(COPY)) onChange(source.slice(COPY.length));
        }}
      >
        <option value={game.id}>{game.title}</option>
        <option value={CUSTOM}>Custom</option>
        {titled
          .filter(([gameId]) => saved || gameId !== game.id)
          .map(([gameId, name]) => (
            <option key={gameId} value={COPY + gameId}>
              {`Copy ${name}`}
            </option>
          ))}
      </GlassSelect>
    </GlassRow>
  );
}
