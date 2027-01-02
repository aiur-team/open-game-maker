import { useMutation, useQuery } from '@tanstack/react-query';
import { useId, useState, type ReactNode } from 'react';

import type { EnergyLimits } from '@ogm/contracts/browser';

import { Icon } from '../../components/Icon';
import {
  GlassButton,
  GlassField,
  GlassInput,
  GlassMenuItem,
  GlassOrb,
  GlassRow,
  GlassSelect,
  GlassSwitch,
} from '../../components/glass';
import { useEnergyAdmin, useSaveEnergy } from '../../features/energy/api';
import { SettingsSheet } from '../settings/SettingsSheet';
import { AdminError, adminAccountChanged, needsFreshSignIn } from './AdminError';
import { adminKeys, adminRequest, invalidateAdmin, useAdminBudget, useAdminSettings } from './api';
import { dollars, dollarText, parseDollars } from './money';
import type { AdminSettings } from './types';
import './build-limits.css';

/** The most jobs of one kind that may run at once. */
const MOST_AT_ONCE = 8;

type Patch = Partial<Pick<AdminSettings, 'resetZone' | 'platformCapMicroUsd'>> & {
  slots?: Partial<AdminSettings['slots']>;
};
type Open = 'new_game' | 'edit' | 'most' | 'zone';

const zoneName = (zone: string) => zone.slice(zone.lastIndexOf('/') + 1).replaceAll('_', ' ');

/** Settings > Budget > Everyone > Limits: what all builds together may use, and when their day starts. */
export function BuildLimits() {
  const settings = useAdminSettings();
  const budget = useAdminBudget();
  const energy = useEnergyAdmin();
  const [open, setOpen] = useState<Open | null>(null);
  const save = useMutation({
    mutationFn: (json: Patch) => adminRequest('/admin/settings', { method: 'PATCH', json }),
    onSuccess: () => invalidateAdmin(adminKeys.settings(), adminKeys.budget()),
  });
  const saveEnergy = useSaveEnergy();
  // What was read once stays, with an open sheet and its message, when reading it again fails.
  if (!settings.data || !budget.data || !energy.data)
    return settings.isPending || budget.isPending || energy.isPending ? (
      <p role="status">Loading…</p>
    ) : (
      <AdminError errors={[settings.error, budget.error, energy.error]} />
    );

  const { slots, resetZone } = settings.data;
  const { usage } = energy.data;
  const most = amounts(settings.data, energy.data.limits);
  const show = (which: Open) => {
    save.reset();
    saveEnergy.reset();
    setOpen(which);
  };
  const sheet = { failed: save.isError || saveEnergy.isError, onClose: () => setOpen(null) };
  const busy = save.isPending || saveEnergy.isPending;
  const close = () => setOpen(null);
  return (
    <section className="settings-section" aria-label="Limits">
      <h2 className="settings-cap">Limits</h2>
      <div className="settings-group">
        <Limit name="New games at once" value={slots.new_game} onOpen={() => show('new_game')} />
        <Limit name="Edits at once" value={slots.edit} onOpen={() => show('edit')} />
        <Limit name="Most in a day" value={dollarText(most.day)} onOpen={() => show('most')} />
        <Limit name="Day starts in" value={zoneName(resetZone)} onOpen={() => show('zone')} />
        <PaidWhilePlaying />
      </div>
      {(open === 'new_game' || open === 'edit') && (
        <AtOnce
          {...sheet}
          key={open}
          title={open === 'new_game' ? 'New games at once' : 'Edits at once'}
          inUse={budget.data.inUse[open]}
          value={slots[open]}
          busy={busy}
          onSave={(value) => save.mutate({ slots: { [open]: value } }, { onSuccess: close })}
        />
      )}
      {open === 'most' && (
        <Most
          {...sheet}
          values={most}
          used={usage}
          busy={busy}
          onSave={async (edits) => {
            try {
              // The limits are saved as a whole, so what was not edited here is what another admin saved last.
              const [{ data: cap }, { data: now }] = await Promise.all([settings.refetch(), energy.refetch()]);
              const next = { ...amounts(cap ?? settings.data, (now ?? energy.data).limits), ...edits };
              // Builds are checked against the cap; agents read the day's limit beside the week's.
              await save.mutateAsync({ platformCapMicroUsd: next.day });
              await saveEnergy.mutateAsync({ limits: next });
              close();
            } catch {
              // The sheet stays open and says so.
            }
          }}
        />
      )}
      {open === 'zone' && (
        <Zone
          {...sheet}
          zone={resetZone}
          resetsAt={budget.data.resetsAt}
          busy={busy}
          onSave={(zone) => save.mutate({ resetZone: zone }, { onSuccess: close })}
        />
      )}
    </section>
  );
}

type Amounts = { day: number; week: number | null; month: number | null };

/** A day's limit is stored in two places; where they differ, the lower one counts until Save makes them the same. */
const amounts = (settings: AdminSettings, { day, week, month }: EnergyLimits): Amounts => ({
  day: Math.min(settings.platformCapMicroUsd, day ?? Infinity),
  week,
  month,
});

function Limit({ name, value, onOpen }: { name: string; value: ReactNode; onOpen(): void }) {
  return (
    <GlassMenuItem className="settings-row" onClick={onOpen}>
      <span className="settings-grow">{name}</span>
      <span className="resource-amount">{value}</span>
      <Icon name="forward" />
    </GlassMenuItem>
  );
}

type SheetProps = { failed: boolean; busy: boolean; onClose(): void };

function LimitSheet({
  title,
  detail,
  failed,
  busy,
  wrong = false,
  onClose,
  onSave,
  children,
}: SheetProps & { title: string; detail?: string; wrong?: boolean; onSave(): void; children: ReactNode }) {
  const formId = useId();
  return (
    <SettingsSheet
      title={title}
      detail={detail}
      saving={busy}
      onClose={onClose}
      actions={
        <GlassButton tone="go" labelStyle="display" type="submit" form={formId} block disabled={busy || wrong}>
          Save
        </GlassButton>
      }
    >
      <form
        id={formId}
        className="limit-sheet"
        onSubmit={(event) => {
          event.preventDefault();
          if (!wrong) onSave();
        }}
      >
        {children}
        {failed && <p role="alert">Change could not be saved. Try again.</p>}
      </form>
    </SettingsSheet>
  );
}

function AtOnce({
  title,
  inUse,
  value,
  onSave,
  ...sheet
}: SheetProps & { title: string; inUse: number; value: number; onSave(value: number): void }) {
  // Only a change made here is kept; until then it is what is saved now.
  const [next = value, setNext] = useState<number>();
  return (
    <LimitSheet {...sheet} title={title} detail={`${inUse} now`} onSave={() => onSave(next)}>
      <GlassRow className="settings-row limit-step">
        <GlassOrb aria-label="Fewer" disabled={next === 0} onClick={() => setNext(next - 1)}>
          <Icon name="minus" />
        </GlassOrb>
        <output>{next}</output>
        <GlassOrb aria-label="More" disabled={next >= MOST_AT_ONCE} onClick={() => setNext(next + 1)}>
          <Icon name="plus" />
        </GlassOrb>
      </GlassRow>
    </LimitSheet>
  );
}

function Most({
  values,
  used,
  onSave,
  ...sheet
}: SheetProps & { values: Amounts; used: Record<keyof Amounts, number>; onSave(edits: Partial<Amounts>): void }) {
  const textOf = (value: number | null) => (value === null ? '' : dollarText(value));
  // Only a change made here is kept; until then it is what is saved now.
  const [typed, setTyped] = useState<Partial<Record<keyof Amounts, string>>>({});
  const { day = textOf(values.day), week = textOf(values.week), month = textOf(values.month) } = typed;
  // Empty is no limit; the day always has one.
  const optional = (text: string) => (text.trim() === '' ? null : (parseDollars(text) ?? undefined));
  const next = { day: parseDollars(day), week: optional(week), month: optional(month) };
  const wrong = next.day === null || next.week === undefined || next.month === undefined;
  const edits = (Object.keys(typed) as (keyof Amounts)[]).map((name) => [name, next[name]]);
  return (
    <LimitSheet
      {...sheet}
      title="Most for all builds"
      wrong={wrong}
      onSave={() => onSave(Object.fromEntries(edits) as Partial<Amounts>)}
    >
      <div className="settings-group">
        <Amount
          name="In a day"
          value={day}
          used={used.day}
          wrong={next.day === null}
          onChange={(text) => setTyped({ ...typed, day: text })}
        />
        <Amount
          name="In a week"
          value={week}
          used={used.week}
          wrong={next.week === undefined}
          onChange={(text) => setTyped({ ...typed, week: text })}
        />
        <Amount
          name="In a month"
          value={month}
          used={used.month}
          wrong={next.month === undefined}
          onChange={(text) => setTyped({ ...typed, month: text })}
        />
      </div>
    </LimitSheet>
  );
}

/** A row with a dollar amount to change. Empty is no limit. */
export function Amount({
  name,
  value,
  used,
  wrong,
  onChange,
}: {
  name: string;
  value: string;
  /** What was used of it so far, in micro-dollars. */
  used?: number;
  wrong: boolean;
  onChange(value: string): void;
}) {
  return (
    <GlassRow className="settings-row limit-amount">
      <span className="settings-grow">
        {name}
        {used !== undefined && <small>{dollars(used)} used</small>}
      </span>
      <GlassInput
        variant="flat"
        aria-label={name}
        inputMode="decimal"
        placeholder="None"
        aria-invalid={wrong}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </GlassRow>
  );
}

function Zone({
  zone,
  resetsAt,
  onSave,
  ...sheet
}: SheetProps & { zone: string; resetsAt: string; onSave(zone: string): void }) {
  const [next = zone, setNext] = useState<string>();
  const zones = [...new Set([zone, 'UTC', ...Intl.supportedValuesOf('timeZone')])];
  const starts = new Date(resetsAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  return (
    <LimitSheet {...sheet} title="Day starts in" detail={`Next day starts ${starts}`} onSave={() => onSave(next)}>
      <GlassField id="limit-zone" label="Time zone">
        <GlassSelect id="limit-zone" value={next} onChange={(event) => setNext(event.target.value)}>
          {zones.map((each) => (
            <option key={each}>{each}</option>
          ))}
        </GlassSelect>
      </GlassField>
    </LimitSheet>
  );
}

/** What went wrong, unless signing in again or reloading is what helps. */
function Failed({ error, children }: { error: unknown; children: string }) {
  if (needsFreshSignIn(error) || adminAccountChanged(error)) return <AdminError errors={[error]} />;
  return <small role="alert">{children}</small>;
}

/** Whether a game may use a paid service while someone plays it. */
function PaidWhilePlaying() {
  const settings = useQuery({
    queryKey: adminKeys.gameplay(),
    queryFn: () => adminRequest<{ paidApisDuringGameplay: boolean }>('/admin/gameplay'),
    retry: false,
  });
  const save = useMutation({
    mutationFn: (allowed: boolean) =>
      adminRequest('/admin/gameplay', { method: 'PATCH', json: { paidApisDuringGameplay: allowed } }),
    onSuccess: () => invalidateAdmin(adminKeys.gameplay()),
  });
  if (!settings.data)
    return settings.isError ? (
      <GlassRow className="settings-row">
        <Failed error={settings.error}>Paid services while playing could not be read.</Failed>
      </GlassRow>
    ) : null;
  return (
    <GlassRow className="settings-row">
      <span className="settings-grow" id="limit-playing">
        Paid services while playing
        {save.isError && <Failed error={save.error}>Change could not be saved. Try again.</Failed>}
      </span>
      <GlassSwitch
        material="canvas"
        aria-labelledby="limit-playing"
        checked={settings.data.paidApisDuringGameplay}
        disabled={save.isPending}
        onCheckedChange={(allowed) => save.mutate(allowed)}
      />
    </GlassRow>
  );
}
