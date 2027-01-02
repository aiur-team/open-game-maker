import { useState, type ReactNode } from 'react';

import { Icon } from '../../../components/Icon';
import { GlassButton, GlassCostBar, GlassMenuItem, GlassPane, GlassStatus } from '../../../components/glass';
import { CostDialogs, type CostDialog } from './CostDialogs';
import {
  barLabel,
  costRows,
  dayMonth,
  limitBar,
  money,
  stoppedText,
  totalNote,
  whole,
  type AdminCosts,
  type CostRow,
} from './costs';
import { CostIcon, PATHS, StopIcon } from './icons';
import { useCostChanges } from './useCosts';
import './costs.css';

/**
 * Settings > Budget > Everyone (the BudgetAll boards): the month, every service with its limit, and the emergency stops.
 * `people` stands under the services and `limits` under the month.
 */
export function ProviderCosts({ costs, people, limits }: { costs: AdminCosts; people: ReactNode; limits: ReactNode }) {
  const [dialog, setDialog] = useState<CostDialog | null>(null);
  const changes = useCostChanges();
  const open = (next: CostDialog) => {
    changes.reset();
    setDialog(next);
  };
  return (
    <div className="costs">
      <div className="costs-month">
        <Total costs={costs} busy={changes.isPending} onOpen={open} onResume={() => changes.resume('total')} />
        {changes.isError && !dialog && <p role="alert">Change could not be saved. Try again.</p>}
      </div>
      <div className="costs-services">
        <section className="settings-section" aria-label="Services">
          <h2 className="settings-cap">Services</h2>
          <div className="settings-group">
            {costRows(costs).map((row) => (
              <Provider key={row.provider.id} row={row} onOpen={open} />
            ))}
          </div>
        </section>
        {people}
      </div>
      <div className="costs-limits">{limits}</div>
      {dialog && (
        <CostDialogs dialog={dialog} costs={costs} changes={changes} onOpen={open} onClose={() => setDialog(null)} />
      )}
    </div>
  );
}

function Total({
  costs,
  busy,
  onOpen,
  onResume,
}: {
  costs: AdminCosts;
  busy: boolean;
  onOpen(dialog: CostDialog): void;
  onResume(): void;
}) {
  const { total } = costs;
  const month = new Date().toLocaleDateString(undefined, { month: 'long' });
  return (
    <GlassPane surface="card" className="costs-total" role="region" aria-label="This month" data-part="total">
      <div className="costs-amount">
        <b>{money(total.spentUsd ?? 0)}</b>
        <span className="costs-meta">
          {total.limitUsd === null ? month : `of ${whole(total.limitUsd)} in ${month}`}
        </span>
        {total.stopped && (
          <GlassStatus tone="wait">
            <CostIcon d={PATHS.stopped} size={13} stroke={2.8} />
            All stopped
          </GlassStatus>
        )}
      </div>
      <GlassCostBar
        spent={total.spentUsd ?? 0}
        forecast={total.forecastUsd ?? 0}
        limit={total.limitUsd ?? 0}
        tone={limitBar(total)}
        label={barLabel(total)}
      />
      <div className="costs-meta">{totalNote(costs)}</div>
      {total.stopped ? (
        <>
          <div className="costs-meta">{stoppedText(total.stopped)}</div>
          <GlassButton size="sm" tone="go" disabled={busy} onClick={onResume}>
            Turn all back on
          </GlassButton>
        </>
      ) : (
        <div className="costs-buttons">
          <GlassButton size="sm" onClick={() => onOpen({ kind: 'edit', id: 'total' })}>
            Change limit
          </GlassButton>
          <GlassButton
            size="sm"
            tone="ghost"
            accent="danger"
            className="costs-stop"
            onClick={() => onOpen({ kind: 'stop', id: 'total' })}
          >
            <StopIcon />
            Stop all
          </GlassButton>
        </div>
      )}
    </GlassPane>
  );
}

function Provider({ row, onOpen }: { row: CostRow; onOpen(dialog: CostDialog): void }) {
  const { provider, words, flag, bar } = row;
  const { id, spentUsd: spent, forecastUsd: forecast, limitUsd: limit } = provider;
  const edit = () => onOpen({ kind: flag?.icon === 'stopped' ? 'resume' : 'edit', id });
  return (
    <>
      <GlassMenuItem className="settings-row costs-row" data-provider={id} onClick={edit}>
        <span className="settings-icon" aria-hidden="true">
          <CostIcon d={words.icon} size={20} stroke={2} />
        </span>
        <span className="costs-name">{words.name}</span>
        <span className="costs-spent">
          {spent !== null && <b>{money(spent)}</b>}{' '}
          {limit !== null && (spent === null ? `Limit ${whole(limit)}` : `of ${whole(limit)}`)}
        </span>
        {(spent === null || limit !== null) && (
          <GlassCostBar
            spent={spent}
            forecast={forecast ?? 0}
            limit={limit ?? 0}
            tone={bar}
            label={barLabel(provider)}
          />
        )}
        <span className="costs-meta">
          {flag ? (
            <GlassStatus tone={flag.tone}>
              <CostIcon d={PATHS[flag.icon]} size={13} stroke={2.8} />
              {flag.word}
            </GlassStatus>
          ) : provider.basis === 'fixed' ? (
            'Fixed price'
          ) : (
            `Resets ${dayMonth(provider.resetsAt)}`
          )}
        </span>
        <Icon name="forward" />
      </GlassMenuItem>
      {row.over && (
        <div className="costs-buttons costs-actions">
          <GlassButton size="sm" onClick={edit}>
            Change limit
          </GlassButton>
          <GlassButton size="sm" tone="danger" onClick={() => onOpen({ kind: 'stop', id })}>
            {words.stop}
          </GlassButton>
        </div>
      )}
    </>
  );
}
