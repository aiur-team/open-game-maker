import { createContext, useContext, useId, useState, type ReactNode } from 'react';
import type { ResourceShare, ResourceTask } from '@ogm/contracts/browser';
import { Icon } from '../../components/Icon';
import { GlassMenuItem, GlassOrb, GlassWorkCard } from '../../components/glass';
import { FreshSignIn, needsFreshSignIn } from '../../routes/admin/AdminError';
import { shareText } from './resource-format';

// How much of the Minerals allowance this period has used. A row's Minerals share is of recorded use, so it is shown
// as that share of the used allowance (the board's 17.7% of 38% used); unknown when the meter is unknown.
export const MineralsUsed = createContext<number | null>(null);

/** A row's Minerals and Gas shares of the allowance, stacked at its right edge. */
export function ResourceValues({ share, minerals = true }: { share: Partial<ResourceShare>; minerals?: boolean }) {
  return (
    <span className="resources-values">
      {minerals && <MineralsValue share={share.mineralsPercent} />}
      <ResourceValue resource="gas" percent={share.gasPercent} />
    </span>
  );
}

function MineralsValue({ share }: { share: number | null | undefined }) {
  const used = useContext(MineralsUsed);
  const percent = share === null || share === undefined || used === null ? null : (share * used) / 100;
  return <ResourceValue resource="minerals" percent={percent} />;
}

function ResourceValue({ resource, percent }: { resource: 'minerals' | 'gas'; percent: number | null | undefined }) {
  const name = resource === 'minerals' ? 'Minerals' : 'Gas';
  return (
    <span className="resources-value" data-empty={percent ? undefined : 'true'}>
      <img src={`/resources/${resource}.svg`} width="16" height="16" alt={name} />
      {shareText(percent)}
    </span>
  );
}

export function TaskCard({ task }: { task: ResourceTask }) {
  return (
    <GlassWorkCard
      variant="game"
      title={task.title}
      detail={task.detail}
      image={task.imageUrl}
      fallbackKey={task.id}
      metrics={<ResourceValues share={task} />}
    />
  );
}

/** Working now, then the Previous work accordion (closed until opened). */
export function TaskSections({ active, previous }: { active: ResourceTask[]; previous: ResourceTask[] }) {
  const [open, setOpen] = useState(false);
  const listId = useId();
  return (
    <>
      <section className="resources-section" aria-label="Working now">
        <h3 className="resources-cap">
          Working now <span className="resources-count">{active.length}</span>
        </h3>
        {active.length === 0 && <p className="resources-empty">No agents working</p>}
        <div className="ogm-work-card-list">
          {active.map((task) => (
            <TaskCard key={task.id} task={task} />
          ))}
        </div>
      </section>
      <GlassMenuItem
        className="resources-more"
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => setOpen(!open)}
      >
        <span className="resources-grow">Previous work</span>
        <span className="resources-count">{previous.length}</span>
        <Icon name="caretUp" />
      </GlassMenuItem>
      <div id={listId} className="resources-section ogm-work-card-list" hidden={!open}>
        {open && previous.map((task) => <TaskCard key={task.id} task={task} />)}
      </div>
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
    <div className="resources-crumb">
      {onBack && (
        <GlassOrb size="sm" aria-label={backLabel} onClick={onBack}>
          <Icon name="caretLeft" />
        </GlassOrb>
      )}
      <h2 className="resources-crumb-title">{title}</h2>
      {children}
    </div>
  );
}

export function ResourcesError({ error }: { error: unknown }) {
  return needsFreshSignIn(error) ? <FreshSignIn /> : <p role="alert">Resources unavailable</p>;
}
