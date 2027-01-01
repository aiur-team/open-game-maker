import type { ReactNode } from 'react';

import './glass-editor-plan.css';

/** The colours of the marked parts, in turn. */
const COLOURS = ['var(--acc)', 'var(--purple-b)', 'var(--green-b)', 'var(--yellow-b)', 'var(--aqua-b)'];
export const planColour = (index: number) => COLOURS[index % COLOURS.length]!;

const CELL = 10;
const MARGIN = 6;

/**
 * A plan from rows of cells with some parts in colour, a name under it and what is missing (the board "roll" of
 * editor-map-checks). `#` and a space are left dark, `S` and `E` are its ends. Without rows the parts are named instead.
 */
export function GlassEditorPlan({
  label,
  rows,
  parts,
  gaps = [],
  onPick,
}: {
  label: string;
  rows?: readonly string[];
  parts: readonly { id: string; name: string; cells?: readonly { x: number; y: number }[] }[];
  gaps?: readonly string[];
  onPick(id: string): void;
}) {
  const names = parts.map(({ name }) => name);
  const rect = (x: number, y: number, key: string, more: object) => (
    <rect key={key} x={x * CELL} y={y * CELL} width={CELL + 0.3} height={CELL + 0.3} {...more} />
  );
  const text = names.length ? `${label}: ${names.join(', ')}` : `${label}: none of your scenes`;
  const size = rows && {
    across: Math.max(...rows.map((row) => row.length)) * CELL + 2 * MARGIN,
    down: rows.length * CELL + 2 * MARGIN,
  };
  const colours = new Map(
    parts.flatMap(({ id, cells = [] }, index) =>
      cells.map(({ x, y }) => [`${x},${y}`, { id, fill: planColour(index) }] as const),
    ),
  );
  let picture: ReactNode = null;
  if (rows && size)
    picture = (
      <svg
        className="plan"
        viewBox={`${-MARGIN} ${-MARGIN} ${size.across} ${size.down}`}
        shapeRendering="crispEdges"
        role="img"
        aria-label={text}
      >
        {rows.flatMap((row, y) =>
          [...row].map((mark, x) => {
            const part = colours.get(`${x},${y}`);
            const isEnd = mark === 'S' || mark === 'E';
            if (part && !isEnd)
              return rect(x, y, `${x},${y}`, { fill: part.fill, className: 'part', onClick: () => onPick(part.id) });
            return mark === '#' || mark === ' ' ? null : rect(x, y, `${x},${y}`, { className: isEnd ? 'end' : 'open' });
          }),
        )}
      </svg>
    );
  return (
    <div className="roll">
      {picture}
      <div className="under" role="status">
        <span>{rows ? label : text}</span>
        {gaps.length > 0 ? (
          <span className="gaps">
            {gaps.map((gap) => (
              <span key={gap} className="gap">
                <svg
                  viewBox="0 0 24 24"
                  width={18}
                  height={18}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M12 4l9.5 16h-19z" />
                  <path d="M12 10v4.5M12 17.4v.1" />
                </svg>
                {gap}
              </span>
            ))}
          </span>
        ) : null}
      </div>
    </div>
  );
}
