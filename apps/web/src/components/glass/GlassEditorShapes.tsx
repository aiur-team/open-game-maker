import type { ReactNode } from 'react';

import { GlassBoardButton } from './GlassBoard';
import './glass-editor-shapes.css';

const isFilled = (mark: string) => mark !== '.' && mark !== ' ';

/** A shape as its rows say it, `size` pixels at its longest: every character but '.' and a space is filled. */
export function GlassEditorSilhouette({ rows, size = 44 }: { rows: readonly string[]; size?: number }) {
  const across = Math.max(...rows.map((row) => row.length));
  const one = size / Math.max(across, rows.length);
  return (
    <svg
      className="silhouette"
      width={across * one}
      height={rows.length * one}
      shapeRendering="crispEdges"
      aria-hidden="true"
    >
      {rows.flatMap((row, y) =>
        [...row].map((mark, x) =>
          isFilled(mark) ? (
            <rect key={`${x},${y}`} x={x * one} y={y * one} width={one + 0.3} height={one + 0.3} />
          ) : null,
        ),
      )}
    </svg>
  );
}

/** What something new can start from: nothing, or one of the shapes (the boards' "starts" of editor-map-checks). */
export function GlassEditorShapes({
  shapes,
  disabled,
  onPick,
}: {
  shapes: readonly { id: string; label: string; rows: readonly string[] }[];
  disabled?: boolean;
  /** Without an id it is the empty one. */
  onPick(id?: string): void;
}) {
  const choice = (key: string, label: string, picture: ReactNode, id?: string) => (
    <div key={key} className="ab-cell">
      <GlassBoardButton className="tile ab-asset" aria-label={label} disabled={disabled} onClick={() => onPick(id)}>
        <span className="im">{picture}</span>
        <span className="nm">{label}</span>
      </GlassBoardButton>
    </div>
  );
  return (
    <div className="shapes" role="group" aria-label="Start with">
      {choice(
        '',
        'Empty',
        <svg className="empty" width="40" height="40" fill="none" strokeWidth="2" strokeDasharray="5 5" aria-hidden>
          <rect x="2" y="2" width="36" height="36" rx="6" />
        </svg>,
      )}
      {shapes.map(({ id, label, rows }) => choice(id, label, <GlassEditorSilhouette rows={rows} />, id))}
    </div>
  );
}
