import { useId } from 'react';

import { GlassRow, GlassSelect } from '../../../components/glass';
import { useGames } from '../../../routes/games/useGames';
import './controller-design-mock.css';

export const CUSTOM = 'custom';

/**
 * The Edit row of the round-5 controller mock (core #3402): Custom first, then every game on this OGM instance by
 * name. Picking a game copies its controls into the designer without their actions.
 */
export function DesignSourceRow({
  value,
  onChange,
  material,
  disabled,
}: {
  value: string;
  onChange(value: string, title: string): void;
  material?: 'card';
  disabled?: boolean;
}) {
  const id = useId();
  const { data: games = [] } = useGames('player');
  const titled = [...new Map(games.map((game) => [game.id, game.title])).entries()].sort((a, b) =>
    a[1].localeCompare(b[1]),
  );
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
        {titled.map(([gameId, title]) => (
          <option key={gameId} value={gameId}>
            {title}
          </option>
        ))}
      </GlassSelect>
    </GlassRow>
  );
}
