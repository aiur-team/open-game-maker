import { GlassBoardButton } from '../../components/glass';
import { createContext, useContext, useState, type ReactNode } from 'react';
import type { ResourceShare, ResourceTask } from '@ogm/contracts/browser';
import { FreshSignIn, needsFreshSignIn } from '../../routes/admin/AdminError';
import { shareText } from './resource-format';

// Rows below follow docs/design/ux-canvas/project/Resources.dc.html (task row: line 50; drill heading: lines 84-87).
export const RESOURCE_ICONS = { minerals: '/resources/minerals.svg', gas: '/resources/gas.svg' } as const;

// How much of the Minerals allowance this period has used. A row's Minerals share is of recorded use, so it is shown
// as that share of the used allowance (the board's 17.7% of 38% used); unknown when the meter is unknown.
export const MineralsUsed = createContext<number | null>(null);

export function BackIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M15 5l-7 7 7 7" />
    </svg>
  );
}

/** The boards' .meter: a name, what is left of it with its bar, and a note under it. */
export function Meter({
  label,
  icon,
  left,
  tone,
  note,
}: {
  label: string;
  icon?: string;
  left: number | null;
  tone: 'min' | 'gas';
  note: string;
}) {
  return (
    <div className="meter">
      <div className="hd">
        {icon && <img src={icon} alt="" style={{ width: 20, height: 20 }} />}
        {label}
        <b>{left === null ? '—' : `${left}% left`}</b>
      </div>
      <div className={`bar ${tone}`}>
        <b style={{ width: `${left ?? 0}%` }} />
      </div>
      {note && <div className="r">{note}</div>}
    </div>
  );
}

function Value({ resource, percent, dim }: { resource: 'minerals' | 'gas'; percent: number | null; dim?: boolean }) {
  return (
    <span className={dim ? 'rs-v none' : 'rs-v'}>
      <img src={RESOURCE_ICONS[resource]} alt={resource === 'minerals' ? 'Minerals' : 'Gas'} />
      {shareText(percent)}
    </span>
  );
}

/** A row's Minerals and Gas shares; `dimEmpty` greys an empty Gas value, as task rows do on the board. */
export function ResourceValues({
  share,
  minerals = true,
  dimEmpty = false,
  stacked = true,
}: {
  share: Partial<ResourceShare>;
  minerals?: boolean;
  dimEmpty?: boolean;
  stacked?: boolean;
}) {
  const used = useContext(MineralsUsed);
  const mineral = share.mineralsPercent ?? null;
  const values = (
    <>
      {minerals && (
        <Value resource="minerals" percent={mineral === null || used === null ? null : (mineral * used) / 100} />
      )}
      <Value resource="gas" percent={share.gasPercent ?? null} dim={dimEmpty && !share.gasPercent} />
    </>
  );
  return stacked ? <div className="rs-vals">{values}</div> : values;
}

// No still: a gradient from the work card palette, fixed per task (workcard.css .wk-ph g0..g11).
function placeholder(id: string) {
  let hash = 0;
  for (let index = 0; index < id.length; index += 1) hash = (hash * 31 + id.charCodeAt(index)) % 997;
  return `wk-img wk-ph g${hash % 12}`;
}

export function TaskRow({ task }: { task: ResourceTask }) {
  return (
    <div className="row wk pic">
      {task.imageUrl ? (
        <img className="wk-img" src={task.imageUrl} alt="" />
      ) : (
        <span className={placeholder(task.id)} aria-hidden="true" />
      )}
      <div className="grow wk-t">
        <div className="t">{task.title}</div>
        <div className="s">{task.detail}</div>
      </div>
      <ResourceValues share={task} dimEmpty />
    </div>
  );
}

/** One game's tasks in one column: Working now, then Previous work. */
export function TaskSections({ active, previous }: { active: ResourceTask[]; previous: ResourceTask[] }) {
  return (
    <>
      <WorkingNow tasks={active} />
      <PreviousWork tasks={previous} />
    </>
  );
}

export function WorkingNow({ tasks }: { tasks: ResourceTask[] }) {
  return (
    <section className="sec" aria-label="Working now">
      <div className="cap">
        Working now <span className="cnt">{tasks.length}</span>
      </div>
      {tasks.length === 0 && (
        <div className="sub" style={{ padding: '2px 6px' }}>
          No agents working
        </div>
      )}
      {tasks.map((task) => (
        <TaskRow key={task.id} task={task} />
      ))}
    </section>
  );
}

/** The Previous work accordion, closed until opened. */
export function PreviousWork({ tasks }: { tasks: ResourceTask[] }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <GlassBoardButton className="rs-more" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="grow">Previous work</span>
        <span className="cnt">{tasks.length}</span>
        <svg
          viewBox="0 0 24 24"
          width="20"
          height="20"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M6 9l6 6 6-6" />
        </svg>
      </GlassBoardButton>
      {/* The board puts these rows straight in the column, so they join like any other list. */}
      {open && tasks.map((task) => <TaskRow key={task.id} task={task} />)}
    </>
  );
}

/** The drill-down heading: on a phone a back orb returns to the list. */
export function DrillHeading({
  title,
  backLabel,
  onBack,
  children,
}: {
  title: string;
  backLabel: string;
  onBack?: () => void;
  children?: ReactNode;
}) {
  return (
    <div className="rs-crumb">
      {onBack && (
        <GlassBoardButton className="orb sm" aria-label={backLabel} onClick={onBack}>
          <BackIcon />
        </GlassBoardButton>
      )}
      <span className="h3">{title}</span>
      {children}
    </div>
  );
}

export function ResourcesError({ error }: { error: unknown }) {
  return needsFreshSignIn(error) ? <FreshSignIn /> : <p role="alert">Resources unavailable</p>;
}
