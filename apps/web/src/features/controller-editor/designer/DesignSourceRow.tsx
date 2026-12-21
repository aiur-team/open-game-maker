import { useId } from 'react';

import { GlassRow, GlassSelect } from '../../../components/glass';
import { useSession } from '../../../lib/api/session';
import { useGames } from '../../../routes/games/useGames';
import { CUSTOM } from './design-layout';
import './controller-designer.css';

/**
 * The Edit row of the controller designer (core #3402): Custom first, then every game on this OGM instance by name,
 * this one included. Picking another game copies its controls into the designer without their actions; picking this
 * game goes back to its own controls.
 */
export function DesignSourceRow({
  value,
  title,
  game,
  onChange,
  material,
  disabled,
}: {
  value: string;
  /** The chosen game's name, kept as an option if a later list no longer has it. */
  title: string;
  /** The game being played, listed even before the games list arrives. */
  game: { id: string; title: string };
  onChange(value: string, title: string): void;
  material?: 'card';
  disabled?: boolean;
}) {
  const id = useId();
  /* Signed out there is no list to ask for, and a refused request would mark the catalogue's cache as denied. */
  const { data: session } = useSession();
  const { data: games = [] } = useGames(session ? 'player' : undefined);
  const titled = [
    ...new Map([[game.id, game.title], ...games.map((item) => [item.id, item.title] as const)]).entries(),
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
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value, event.target.selectedOptions[0]?.text ?? '')}
      >
        <option value={CUSTOM}>Custom</option>
        {value !== CUSTOM && !titled.some(([gameId]) => gameId === value) && <option value={value}>{title}</option>}
        {titled.map(([gameId, name]) => (
          <option key={gameId} value={gameId}>
            {name}
          </option>
        ))}
      </GlassSelect>
    </GlassRow>
  );
}
