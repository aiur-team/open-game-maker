import { useState, type ReactNode } from 'react';

import { GlassButton, GlassCostBar, GlassMenuItem, GlassPane, GlassStatus } from '../../../components/glass';
import { CostDialogs, type CostDialog } from './CostDialogs';
import {
  barLabel,
  costRows,
  dayMonth,
  money,
  readingText,
  stoppedText,
  totalNote,
  whole,
  type AdminCosts,
  type CostRow,
} from './costs';
import { CostIcon, PATHS } from './icons';
import { useCostChanges } from './useCosts';

/** Admin > Resources (AdminCosts.dc.html): the month's total, every provider's cost, and the emergency stops. */
export function ProviderCosts({ costs, children }: { costs: AdminCosts; children: ReactNode }) {
  const [dialog, setDialog] = useState<CostDialog | null>(null);
  const changes = useCostChanges();
  const open = (next: CostDialog) => {
    changes.reset();
    setDialog(next);
  };
  return (
    <div className="costs">
      <div className="costs-column costs-left">
        <div className="costs-head">
          <h2>Budgets</h2>
          <span>{new Date().toLocaleDateString(undefined, { month: 'long' })}</span>
        </div>
        <Total costs={costs} busy={changes.isPending} onOpen={open} onResume={() => changes.resume('total')} />
        {changes.isError && !dialog && <p role="alert">Change could not be saved. Try again.</p>}
        {costs.total.stopped && (
          <div className="costs-ok" role="status">
            <CostIcon d={PATHS.check} size={20} stroke={2.4} className="costs-good" />
            <span>The app, sign-in, saves and published games still work</span>
          </div>
        )}
      </div>
      <div className="costs-column costs-right">
        <div className="costs-headings" aria-hidden="true">
          <span />
          <span>Provider</span>
          <span className="costs-end">Spent</span>
          <span>Of limit</span>
          <span>Forecast</span>
          <span>Resets</span>
          <span>Reading</span>
          <span />
        </div>
        <GlassPane surface="card" className="costs-list" data-part="providers">
          {costRows(costs).map((row) => (
            <Provider key={row.provider.id} row={row} onOpen={open} />
          ))}
        </GlassPane>
      </div>
      {children}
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
  return (
    <GlassPane className="costs-total" role="region" aria-label="Total this month" data-part="total">
      <div className="costs-amount">
        <b>{money(total.spentUsd ?? 0)}</b>
        {total.limitUsd !== null && <span className="costs-meta">of {whole(total.limitUsd)}</span>}
        {total.stopped && (
          <GlassStatus tone="wait">
            <svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor" aria-hidden="true">
              <rect x="5" y="5" width="14" height="14" rx="2" />
            </svg>
            All stopped
          </GlassStatus>
        )}
      </div>
      <GlassCostBar
        spent={total.spentUsd ?? 0}
        forecast={total.forecastUsd ?? 0}
        limit={total.limitUsd ?? 0}
        tone={total.stopped ? 'off' : undefined}
        label={barLabel(total)}
      />
      <div className="costs-meta">
        Forecast {total.forecastUsd === null ? 'unknown' : whole(total.forecastUsd)} · Resets {dayMonth(total.resetsAt)}
      </div>
      <div className="costs-meta">{totalNote(costs)}</div>
      {total.stopped ? (
        <>
          <div className="costs-meta">{stoppedText(total.stopped)}</div>
          <div className="costs-buttons">
            <GlassButton size="sm" tone="go" disabled={busy} onClick={onResume}>
              Turn all back on
            </GlassButton>
          </div>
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
            <svg
              viewBox="0 0 24 24"
              width="18"
              height="18"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M8 3h8l5 5v8l-5 5H8l-5-5V8z" />
              <rect x="9" y="9" width="6" height="6" rx="1" fill="currentColor" stroke="none" />
            </svg>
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
    <div className="costs-item" data-provider={id}>
      <GlassMenuItem
        className="costs-row"
        data-flagged={flag ? '' : undefined}
        data-fixed={spent !== null && limit === null ? '' : undefined}
        onClick={edit}
      >
        <span className="costs-icon" aria-hidden="true">
          <CostIcon d={words.icon} size={20} stroke={2} />
        </span>
        <span className="costs-name">{words.name}</span>
        <span className="costs-spent">
          {spent !== null && <b>{money(spent)}</b>}{' '}
          {limit !== null && (spent === null ? `Limit ${whole(limit)}` : `of ${whole(limit)}`)}
        </span>
        {flag && (
          <span className="costs-flag">
            <GlassStatus tone={flag.tone}>
              <CostIcon d={PATHS[flag.icon]} size={13} stroke={2.8} />
              {flag.word}
            </GlassStatus>
            <span className="costs-meta">{flag.detail}</span>
          </span>
        )}
        {(spent === null || limit !== null) && (
          <span className="costs-bar">
            <GlassCostBar
              spent={spent}
              forecast={forecast ?? 0}
              limit={limit ?? 0}
              tone={bar}
              label={barLabel(provider)}
            />
          </span>
        )}
        <span className="costs-dates costs-meta">
          <span className="costs-forecast">
            <span className="costs-label">Forecast </span>
            {spent === null || forecast === null ? 'unknown' : whole(forecast)}
          </span>
          <span className="costs-resets">
            <span className="costs-label">Resets </span>
            {dayMonth(provider.resetsAt)}
          </span>
        </span>
        <span className="costs-reading costs-meta">{readingText(provider)}</span>
        <CostIcon d={PATHS.next} size={18} className="costs-chevron" />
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
      {flag?.icon === 'unread' && provider.billUrl && (
        <div className="costs-buttons costs-actions">
          <a
            className="ogm-glass-button ogm-tone-glass ogm-size-sm"
            href={provider.billUrl}
            target="_blank"
            rel="noreferrer"
          >
            Open {words.name} bill
            <CostIcon d={PATHS.outside} size={16} />
          </a>
        </div>
      )}
    </div>
  );
}
