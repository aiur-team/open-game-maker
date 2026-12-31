import { useState, type ReactNode } from 'react';

import {
  GlassButton,
  GlassDialog,
  GlassField,
  GlassInput,
  GlassOrb,
  GlassSegmented,
  GlassSwitch,
} from '../../../components/glass';
import { ConfirmDialog } from '../ConfirmDialog';
import { dayMonth, historyText, money, PROVIDERS, readingText, stoppedText, totalNote, whole } from './costs';
import type { AdminCosts, Cost } from './costs';
import { CostIcon, PATHS } from './icons';
import type { CostTarget, useCostChanges } from './useCosts';

export type CostDialog = { kind: 'edit' | 'stop' | 'resume'; id: CostTarget };

const KEEPS = ['The app, sign-in and saves', 'Published games'];
const ALL = {
  name: 'All providers',
  stop: 'Stop all',
  title: 'Stop all paid services?',
  stops: ['Agents, builds and automatic checks', 'Voice and new images', 'New deploys and uploads'],
  keeps: [...KEEPS, 'Work in progress is kept, marked “Paused by an admin”'],
  still: 'Agent plans and hosting visits still cost money.',
};

/** What a dialog says about its provider, or about all of them. */
function subject(costs: AdminCosts, id: CostTarget) {
  if (id === 'total')
    return { ...ALL, cost: costs.total as Cost, reading: totalNote(costs), hosting: undefined, billUrl: null };
  const cost = costs.providers.find((provider) => provider.id === id);
  if (!cost) return null;
  const words = PROVIDERS[id];
  const still =
    cost.basis === 'fixed' ? `The plans are paid until ${dayMonth(cost.resetsAt)} either way.` : words.still;
  return {
    name: words.name,
    stop: words.stop,
    title: `Stop ${words.name}?`,
    stops: [words.stops],
    keeps: KEEPS,
    still,
    cost: cost as Cost,
    reading: readingText(cost),
    hosting: words.hosting,
    billUrl: cost.billUrl,
  };
}
type Subject = NonNullable<ReturnType<typeof subject>>;
type Changes = ReturnType<typeof useCostChanges>;

const parseUsd = (text: string) => {
  const match = /^\s*\$?\s*(\d{1,7}(?:\.\d{1,2})?)\s*$/.exec(text);
  return match && Number(match[1]) > 0 ? Number(match[1]) : null;
};

export function CostDialogs({
  dialog,
  costs,
  changes,
  onOpen,
  onClose,
}: {
  dialog: CostDialog;
  costs: AdminCosts;
  changes: Changes;
  onOpen(dialog: CostDialog): void;
  onClose(): void;
}) {
  const about = subject(costs, dialog.id);
  if (!about) return null;
  const props = { key: `${dialog.kind}:${dialog.id}`, id: dialog.id, about, changes, onClose };
  if (dialog.kind === 'stop') return <StopDialog {...props} key={props.key} />;
  if (dialog.kind === 'resume') return <ResumeDialog {...props} key={props.key} />;
  return <EditDialog {...props} key={props.key} onStop={() => onOpen({ kind: 'stop', id: dialog.id })} />;
}

type DialogProps = { id: CostTarget; about: Subject; changes: Changes; onClose(): void };

function Failed({ changes }: { changes: Changes }) {
  return changes.isError ? <p role="alert">Change could not be saved. Try again.</p> : null;
}

function LimitLink({ about }: { about: Subject }) {
  if (!about.hosting || !about.billUrl) return null;
  return (
    <a className="costs-link" href={about.billUrl} target="_blank" rel="noreferrer">
      Set a limit at {about.hosting}
      <CostIcon d={PATHS.outside} size={16} />
    </a>
  );
}

function Effects({ title, items, icon }: { title: string; items: string[]; icon: 'close' | 'check' }) {
  return (
    <div className="costs-group">
      <h3>{title}</h3>
      <ul className="costs-effects">
        {items.map((item) => (
          <li key={item}>
            <CostIcon
              d={PATHS[icon]}
              size={20}
              stroke={2.6}
              className={icon === 'close' ? 'costs-bad' : 'costs-good'}
            />
            <span>{item}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function StopDialog({ id, about, changes, onClose }: DialogProps) {
  return (
    <ConfirmDialog
      title={about.title}
      confirmLabel={about.stop}
      busy={changes.isPending}
      error={changes.isError ? 'Change could not be saved. Try again.' : undefined}
      part="confirm"
      onCancel={onClose}
      onConfirm={() => changes.stop(id, onClose)}
    >
      <Effects title="Stops now" items={about.stops} icon="close" />
      <Effects title="Keeps working" items={about.keeps} icon="check" />
      {about.still && (
        <div className="costs-ok costs-still">
          <span>{about.still}</span>
          <LimitLink about={about} />
        </div>
      )}
    </ConfirmDialog>
  );
}

function Sheet({
  title,
  part,
  onClose,
  children,
}: {
  title: string;
  part: string;
  onClose(): void;
  children: ReactNode;
}) {
  return (
    <GlassDialog
      title={title}
      className="admin-dialog admin-sheet"
      backdropClassName="admin-dialog-scrim"
      closeOnBackdrop
      part={part}
      onClose={onClose}
      heading={(titleId) => (
        <div className="costs-title">
          <h2 id={titleId}>{title}</h2>
          <GlassOrb aria-label="Close" onClick={onClose}>
            <CostIcon d={PATHS.close} size={20} stroke={2.4} />
          </GlassOrb>
        </div>
      )}
    >
      {children}
    </GlassDialog>
  );
}

function EditDialog({ id, about, changes, onClose, onStop }: DialogProps & { onStop(): void }) {
  const { cost } = about;
  const [limit, setLimit] = useState(cost.limitUsd === null ? '' : `$${cost.limitUsd}`);
  const [autoStop, setAutoStop] = useState(cost.autoStop);
  const usd = parseUsd(limit);
  const fixed = cost.limitUsd === null;
  const changed = !fixed && (usd !== cost.limitUsd || autoStop !== cost.autoStop);
  const save = () => {
    if (!changed) onClose();
    else if (usd !== null) changes.setLimit(id, usd, autoStop, onClose);
  };
  const spent =
    cost.spentUsd === null
      ? 'No reading'
      : `${money(cost.spentUsd)}${cost.limitUsd === null ? '' : ` of ${whole(cost.limitUsd)}`}`;
  return (
    <Sheet title={about.name} part="provider" onClose={onClose}>
      <div className="costs-meta">
        <strong>{spent}</strong> · {about.reading}
      </div>
      {!fixed && (
        <>
          <GlassField id="cost-limit" label="Limit">
            <GlassInput
              id="cost-limit"
              inputMode="decimal"
              value={limit}
              aria-invalid={usd === null}
              onChange={(event) => setLimit(event.target.value)}
            />
          </GlassField>
          <div className="costs-meta">Admins get an alert at {whole((usd ?? cost.limitUsd ?? 0) * 0.8)} (80%)</div>
          <div className="costs-switch">
            <span id="cost-auto-stop">Stop by itself at the limit</span>
            <GlassSwitch aria-labelledby="cost-auto-stop" checked={autoStop} onCheckedChange={setAutoStop} />
          </div>
        </>
      )}
      {cost.history.length > 0 && (
        <div className="costs-group">
          <h3>History</h3>
          <ul className="costs-history">
            {cost.history.map((event) => {
              const { what, who } = historyText(event);
              return (
                <li key={`${event.at} ${event.kind}`}>
                  <span>{what}</span>
                  <span>{who}</span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      <LimitLink about={about} />
      <Failed changes={changes} />
      <div className="costs-buttons">
        <GlassButton tone="ghost" accent="danger" className="costs-stop" onClick={onStop}>
          {about.stop}
        </GlassButton>
        <GlassButton tone="go" disabled={changes.isPending || (!fixed && usd === null)} onClick={save}>
          Save
        </GlassButton>
      </div>
    </Sheet>
  );
}

function ResumeDialog({ id, about, changes, onClose }: DialogProps) {
  const { cost } = about;
  const [free, setFree] = useState(cost.limitUsd === null);
  const [limit, setLimit] = useState(`$${Math.ceil((cost.forecastUsd || cost.limitUsd || 10) / 10) * 10}`);
  const usd = parseUsd(limit);
  const spent = money(cost.spentUsd ?? 0) + (cost.limitUsd === null ? '' : ` of ${whole(cost.limitUsd)}`);
  return (
    <Sheet title={`Turn ${about.name} back on`} part="resume" onClose={onClose}>
      <div className="costs-meta">
        <strong>{cost.spentUsd === null ? 'No reading' : spent}</strong>
        {cost.stopped && <> · {stoppedText(cost.stopped)}</>}
      </div>
      {cost.limitUsd !== null && (
        <GlassSegmented
          block
          label="Limit"
          className="costs-choice"
          value={free ? 'free' : 'limit'}
          options={[
            { value: 'limit', label: 'New limit' },
            { value: 'free', label: `No limit until ${dayMonth(cost.resetsAt)}` },
          ]}
          onValueChange={(value) => setFree(value === 'free')}
        />
      )}
      {!free && (
        <GlassField id="cost-new-limit" label="New limit">
          <GlassInput
            id="cost-new-limit"
            inputMode="decimal"
            value={limit}
            aria-invalid={usd === null}
            onChange={(event) => setLimit(event.target.value)}
          />
        </GlassField>
      )}
      <Failed changes={changes} />
      <div className="costs-buttons">
        <GlassButton
          tone="go"
          disabled={changes.isPending || (!free && usd === null)}
          onClick={() => changes.resume(id, free ? undefined : (usd ?? undefined), onClose)}
        >
          Turn back on
        </GlassButton>
      </div>
    </Sheet>
  );
}
