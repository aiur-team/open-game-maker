import { useState, type ReactNode } from 'react';

import { GlassButton, GlassCostBar, GlassRow, GlassSegmented, GlassSwitch } from '../../../components/glass';
import { useEnergyAdmin, useSaveEnergy } from '../../../features/energy/api';
import { ProviderReadings } from '../../../features/energy/ProviderReadings';
import { SettingsSheet } from '../../settings/SettingsSheet';
import { adminKeys, invalidateAdmin } from '../api';
import { Amount } from '../BuildLimits';
import { ConfirmDialog } from '../ConfirmDialog';
import {
  barLabel,
  dayMonth,
  historyText,
  limitBar,
  money,
  PROVIDERS,
  readingText,
  stoppedText,
  whole,
  type AdminCosts,
  type Cost,
} from './costs';
import { CostIcon, PATHS, StopIcon } from './icons';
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
    return { ...ALL, cost: costs.total as Cost, reading: undefined, hosting: undefined, billUrl: null };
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

/** "$80" or "80.50"; null when it is no amount, or none at all. */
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
  if (!about.billUrl) return null;
  return (
    <a className="costs-link" href={about.billUrl} target="_blank" rel="noreferrer">
      {about.hosting ? `Set a limit at ${about.hosting}` : 'Open the bill'}
      <CostIcon d={PATHS.outside} size={16} />
    </a>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="settings-section" aria-label={title}>
      <h3 className="settings-cap">{title}</h3>
      <div className="settings-group">{children}</div>
    </section>
  );
}

function StopDialog({ id, about, changes, onClose }: DialogProps) {
  const rows = (items: string[]) =>
    items.map((item) => (
      <GlassRow key={item} className="settings-row">
        <span className="settings-grow">{item}</span>
      </GlassRow>
    ));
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
      <div className="costs-sheet">
        <Group title="Stops now">{rows(about.stops)}</Group>
        <Group title="Keeps working">{rows(about.keeps)}</Group>
        {about.still && <p className="costs-note">{about.still}</p>}
        {about.hosting && <LimitLink about={about} />}
      </div>
    </ConfirmDialog>
  );
}

/** What was spent, of what, until when, with its bar: the top of every sheet here. */
function Spent({ cost, until }: { cost: Cost; until: string }) {
  const { spentUsd: spent, limitUsd: limit } = cost;
  return (
    <>
      <div className="costs-amount">
        <b>{spent === null ? 'No reading' : money(spent)}</b>
        <span className="costs-meta">
          {[limit !== null && `of ${whole(limit)}`, until].filter(Boolean).join(' · ')}
        </span>
      </div>
      {limit !== null && (
        <GlassCostBar
          spent={spent}
          forecast={cost.forecastUsd ?? 0}
          limit={limit}
          tone={limitBar(cost)}
          label={barLabel(cost)}
        />
      )}
    </>
  );
}

/** What is left at a provider, what it made, its history and its bill, whether it is stopped or not. */
function About({ id, about }: Pick<DialogProps, 'id' | 'about'>) {
  const { history } = about.cost;
  return (
    <>
      {id !== 'total' && <ProviderReadings id={id} />}
      {history.length > 0 && (
        <Group title="History">
          {history.map((event) => {
            const { what, who } = historyText(event);
            return (
              <GlassRow key={`${event.at} ${event.kind}`} className="settings-row">
                <span className="settings-grow">
                  {what}
                  <small>{who}</small>
                </span>
              </GlassRow>
            );
          })}
        </Group>
      )}
      <LimitLink about={about} />
    </>
  );
}

function EditDialog({ id, about, changes, onClose, onStop }: DialogProps & { onStop(): void }) {
  const { cost } = about;
  // Only a change made here is kept; until then it is what is saved now.
  const [limit = cost.limitUsd === null ? '' : `$${cost.limitUsd}`, setLimit] = useState<string>();
  const [autoStop = cost.autoStop, setAutoStop] = useState<boolean>();
  const plans = usePlans(id === 'agents');
  const usd = parseUsd(limit);
  const fixed = cost.limitUsd === null;
  const changed = !fixed && (usd !== cost.limitUsd || autoStop !== cost.autoStop);
  const save = () => {
    if (fixed) plans.save(onClose);
    else if (!changed) onClose();
    else if (usd !== null) changes.setLimit(id, usd, autoStop, onClose);
  };
  return (
    <SettingsSheet
      title={about.name}
      detail={about.reading}
      saving={changes.isPending || plans.busy}
      onClose={onClose}
      actions={
        <div className="settings-sheet-two">
          <GlassButton tone="ghost" accent="danger" labelStyle="display" className="costs-stop" onClick={onStop}>
            <StopIcon />
            {about.stop}
          </GlassButton>
          <GlassButton
            tone="go"
            labelStyle="display"
            disabled={changes.isPending || plans.busy || (fixed ? plans.wrong : usd === null)}
            onClick={save}
          >
            Save
          </GlassButton>
        </div>
      }
    >
      <div className="costs-sheet" data-part="provider">
        <Spent cost={cost} until={`${fixed ? 'until' : 'resets'} ${dayMonth(cost.resetsAt)}`} />
        {fixed ? (
          plans.rows
        ) : (
          <div className="settings-group">
            <Amount name="Limit" value={limit} wrong={usd === null} onChange={setLimit} />
            <GlassRow className="settings-row">
              <span className="settings-grow" id="cost-auto-stop">
                Stop by itself at the limit
              </span>
              <GlassSwitch aria-labelledby="cost-auto-stop" checked={autoStop} onCheckedChange={setAutoStop} />
            </GlassRow>
          </div>
        )}
        <About id={id} about={about} />
        <Failed changes={changes} />
        {plans.failed && <p role="alert">Change could not be saved. Try again.</p>}
      </div>
    </SettingsSheet>
  );
}

const PLANS = [
  { id: 'claude/plan', name: 'Claude a month' },
  { id: 'codex/plan', name: 'Codex a month' },
] as const;

/** What the two agent plans cost a month: the fixed part of the month's total. */
function usePlans(shown: boolean) {
  const caps = useEnergyAdmin(shown).data?.caps;
  const save = useSaveEnergy();
  const [typed, setTyped] = useState<Partial<Record<(typeof PLANS)[number]['id'], string>>>({});
  const plans = PLANS.map(({ id, name }) => {
    const saved = caps?.find((cap) => cap.id === id)?.limit ?? null;
    const text = typed[id] ?? (saved === null ? '' : `$${saved}`);
    const usd = text.trim() === '' ? null : (parseUsd(text) ?? undefined);
    return { id, name, saved, text, usd };
  });
  // Only what changed, so nobody else's newer price is written over.
  const changed = plans.filter(({ usd, saved }) => usd !== saved);
  return {
    busy: save.isPending,
    failed: save.isError,
    wrong: caps === undefined || plans.some(({ usd }) => usd === undefined),
    save(done: () => void) {
      if (!changed.length) return done();
      save.mutate(
        { caps: Object.fromEntries(changed.map(({ id, usd }) => [id, usd])) },
        {
          onSuccess: () => {
            void invalidateAdmin(adminKeys.costs());
            done();
          },
        },
      );
    },
    rows: caps && (
      <div className="settings-group">
        {plans.map(({ id, name, text, usd }) => (
          <Amount
            key={id}
            name={name}
            value={text}
            wrong={usd === undefined}
            onChange={(value) => setTyped((now) => ({ ...now, [id]: value }))}
          />
        ))}
      </div>
    ),
  };
}

function ResumeDialog({ id, about, changes, onClose }: DialogProps) {
  const { cost } = about;
  const [free, setFree] = useState(cost.limitUsd === null);
  const [limit, setLimit] = useState(`$${Math.ceil((cost.forecastUsd || cost.limitUsd || 10) / 10) * 10}`);
  const usd = parseUsd(limit);
  return (
    <SettingsSheet
      title={`Turn ${about.name} back on`}
      detail={cost.stopped ? stoppedText(cost.stopped) : undefined}
      saving={changes.isPending}
      onClose={onClose}
      actions={
        <GlassButton
          tone="go"
          labelStyle="display"
          block
          disabled={changes.isPending || (!free && usd === null)}
          onClick={() => changes.resume(id, free ? undefined : (usd ?? undefined), onClose)}
        >
          Turn back on
        </GlassButton>
      }
    >
      <div className="costs-sheet" data-part="resume">
        <Spent cost={cost} until={`resets ${dayMonth(cost.resetsAt)}`} />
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
          <div className="settings-group">
            <Amount name="New limit" value={limit} wrong={usd === null} onChange={setLimit} />
          </div>
        )}
        <About id={id} about={about} />
        <Failed changes={changes} />
      </div>
    </SettingsSheet>
  );
}
