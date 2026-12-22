import { Fragment, useId, useState, type ReactNode } from 'react';
import { Icon } from '../Icon';
import './glass-task-section.css';

export type GlassTaskListRow = { key: string; open?: boolean; node: ReactNode };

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
      <Fragment key={run.key}>{run.rows[0]!.node}</Fragment>
    ) : (
      <div key={run.key} className={attention ? 'task-rows attention' : 'task-rows'}>
        {run.rows.map(({ key, node }) => (
          <Fragment key={key}>{node}</Fragment>
        ))}
      </div>
    ),
  );
}

/**
 * One list of requests or tasks: its heading and count, the rows still open, then the finished rows behind a button
 * that opens them in line underneath. A list whose groups carry their own headings leaves `heading` out.
 */
export function GlassTaskSection({
  label,
  heading = true,
  count,
  past,
  children,
}: {
  label: string;
  heading?: boolean;
  count?: number;
  past?: { label: string; count: number; rows: readonly GlassTaskListRow[] };
  children?: ReactNode;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const hasPast = past !== undefined && past.count > 0;
  return (
    <section className="task-section" aria-label={label}>
      {(heading || hasPast) && (
        <div className="task-heading">
          {heading && (
            <h2 className="cap">
              {label} {count === undefined ? null : <span className="cnt">{count}</span>}
            </h2>
          )}
          {hasPast && (
            <button
              type="button"
              className="past-toggle"
              aria-expanded={open}
              aria-controls={open ? id : undefined}
              onClick={() => setOpen(!open)}
            >
              {past.label} <span className="cnt">{past.count}</span>
              <Icon name="caretUp" />
            </button>
          )}
        </div>
      )}
      {children}
      {open && hasPast && (
        <div id={id} className="task-past" role="group" aria-label={past.label}>
          <GlassTaskRows rows={past.rows} />
        </div>
      )}
    </section>
  );
}
