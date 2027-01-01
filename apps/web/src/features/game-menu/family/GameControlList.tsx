import type { ControlRow } from '../../../routes/game/game-control-rows';
import { GlassRow, GlassUserList } from '../../../components/glass';
import './game-control-list.css';

/* The board's .ulist of controls (GameControls.dc.html:40-44). */
export function GameControlList({ rows, label = 'Game controls' }: { rows: ControlRow[]; label?: string }) {
  if (!rows.length) return <p className="mf-note">No controls listed</p>;

  return (
    <GlassUserList label={label} className="ulist">
      {rows.map(({ action, label, glyphs }) => (
        <li key={action}>
          <GlassRow className="ogm-user-row game-control-row u">
            <span className="game-control-name grow t">{label}</span>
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
        </li>
      ))}
    </GlassUserList>
  );
}
