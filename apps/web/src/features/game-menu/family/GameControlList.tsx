import type { ControlRow } from '../../../routes/game/game-control-rows';
import { GlassRow } from '../../../components/glass';
import './game-control-list.css';

export function GameControlList({ rows }: { rows: ControlRow[] }) {
  if (!rows.length) return <p className="mf-note">No controls listed</p>;

  return (
    <div className="mf-rows" role="list" aria-label="Game controls">
      {rows.map(({ action, label, glyphs }) => (
        <GlassRow key={action} material="card" className="game-control-row" role="listitem">
          <span>{label}</span>
          {glyphs.length > 0 && (
            <span className="game-control-glyphs">
              {glyphs.map((glyph) =>
                glyph.svg ? (
                  <span
                    key={glyph.label}
                    className="game-control-icon"
                    role="img"
                    aria-label={glyph.label}
                    dangerouslySetInnerHTML={{ __html: glyph.svg }}
                  />
                ) : (
                  <kbd key={glyph.label} aria-label={glyph.label}>
                    {glyph.key}
                  </kbd>
                ),
              )}
            </span>
          )}
        </GlassRow>
      ))}
    </div>
  );
}
