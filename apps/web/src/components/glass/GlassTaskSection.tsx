import { Fragment, useId, useState, type ReactNode } from 'react';
import { Icon } from '../Icon';
import { GlassButton } from './Glass';
import './glass-task-section.css';

export type GlassTaskListRow = {
  key: string;
  open?: boolean;
  /** Names the rows from this one on: their game, in a list of every game's. */
  group?: string;
  node: ReactNode;
};

const listRow = ({ key, group, node }: GlassTaskListRow) => (
  <Fragment key={key}>
    {group && <h3 className="cap">{group}</h3>}
    {node}
  </Fragment>
);

/**
 * Rows that follow each other are one card with divided rows, as in Activity. `attention` marks rows that wait on the
 * creator: orange behind the whole list, on its rim and in its glow. An opened row stands on its own between them.
 */
export function GlassTaskRows({ attention, rows }: { attention?: boolean; rows: readonly GlassTaskListRow[] }) {
  const runs: { key: string; rows: GlassTaskListRow[] }[] = [];
  /* A run is known by the opened row above it, so its rows stay as they are when another arrives or goes. */
  for (const row of rows) {
    const last = runs.at(-1);
    if (last && !row.open && !last.rows[0]!.open) last.rows.push(row);
    else runs.push({ key: row.open ? row.key : `below ${last?.key ?? ''}`, rows: [row] });
  }
  return runs.map((run) =>
    run.rows[0]!.open ? (
      listRow(run.rows[0]!)
    ) : (
      <div key={run.key} className={attention ? 'task-rows attention' : 'task-rows'}>
        {run.rows.map(listRow)}
      </div>
    ),
  );
}

/**
 * One list of requests or tasks: its heading and count, the rows still open, and the finished rows, which a button in
 * the heading's row opens in line underneath.
 */
export function GlassTaskSection({
  label,
  attention,
  count,
  past,
  children,
}: {
  label: string;
  /** The rows wait on the creator: their count is orange. */
  attention?: boolean;
  count?: number;
  /** `below` puts the button under the open rows, as on a task's own page. */
  past?: { label: string; count: number; rows: readonly GlassTaskListRow[]; below?: boolean };
  children?: ReactNode;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const hasPast = past !== undefined && past.count > 0;
  const toggle = {
    'aria-expanded': open,
    'aria-controls': open ? id : undefined,
    onClick: () => setOpen(!open),
  };
  return (
    <section className="task-section" aria-label={label}>
      <div className="task-heading">
        <h2 className="cap">
          {label} {count ? <span className={attention ? 'cnt ask' : 'cnt'}>{count}</span> : null}
        </h2>
        {hasPast && !past.below && (
          <button type="button" className="past-toggle" {...toggle}>
            {past.label} <span className="cnt">{past.count}</span>
            <Icon name="caretUp" />
          </button>
        )}
      </div>
      {children}
      {hasPast && past.below && (
        <GlassButton tone="ghost" rim="tone" size="sm" className="past-below" {...toggle}>
          {past.label} <span className="cnt">{past.count}</span>
        </GlassButton>
      )}
      {open && hasPast && (
        <div id={id} className="task-past" role="group" aria-label={past.label}>
          <GlassTaskRows rows={past.rows} />
        </div>
      )}
    </section>
  );
}
