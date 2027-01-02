import type { Ref } from 'react';

import { Icon } from '../Icon';
import { CatalogueIcon } from './CatalogueIcon';
import { GlassWorkCard } from './GlassWorkCard';
import './glass-handoff-card.css';

/** A request that became its own task: the card that leaves the chat for the menu (task-handoff, treatment A). */
export function GlassHandoffCard({
  ref,
  title,
  detail,
  lookKey,
  onOpen,
}: {
  ref?: Ref<HTMLButtonElement>;
  title: string;
  /** What the agent is doing. */
  detail: string;
  /** The task's own key, for the colours its row has in the task list. */
  lookKey: string;
  onOpen?(): void;
}) {
  return (
    <button ref={ref} type="button" className="ogm-handoff-card" disabled={!onOpen} onClick={onOpen}>
      <span className="ogm-handoff-card-look">
        <GlassWorkCard variant="thumbnail" title="" fallbackKey={lookKey} />
      </span>
      <span className="ogm-handoff-card-text">
        <b>{title}</b>
        <small>
          <Icon name="agent" />
          {detail}
        </small>
      </span>
      <i className="ogm-handoff-card-dot" aria-hidden="true" />
      {onOpen && <CatalogueIcon name="chevronRight" size={16} />}
    </button>
  );
}
