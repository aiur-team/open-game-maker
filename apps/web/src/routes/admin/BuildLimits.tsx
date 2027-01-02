import { useMutation, useQuery } from '@tanstack/react-query';
import { useId, useState, type ReactNode } from 'react';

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
import { AdminError } from './AdminError';
import { adminKeys, adminRequest, invalidateAdmin, useAdminBudget, useAdminSettings } from './api';
import { dollarText, parseDollars } from './money';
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
  if (settings.isPending || budget.isPending || energy.isPending) return <p role="status">Loading…</p>;
  if (settings.isError || budget.isError || energy.isError)
    return <AdminError errors={[settings.error, budget.error, energy.error]} />;

  const { slots, resetZone, platformCapMicroUsd } = settings.data;
  const { limits } = energy.data;
  // The day has one limit. Where a second, lower one was set before, it is the one that counts until Save ends it.
  const day = Math.min(platformCapMicroUsd, limits.day ?? Infinity);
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
        <Limit name="Most in a day" value={dollarText(day)} onOpen={() => show('most')} />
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
          values={{ day, week: limits.week, month: limits.month }}
          busy={busy}
          onSave={async (next) => {
            try {
              if (next.day !== platformCapMicroUsd) await save.mutateAsync({ platformCapMicroUsd: next.day });
              if (limits.day !== null || next.week !== limits.week || next.month !== limits.month)
                await saveEnergy.mutateAsync({ limits: { ...next, day: null } });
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

type Amounts = { day: number; week: number | null; month: number | null };

function Most({ values, onSave, ...sheet }: SheetProps & { values: Amounts; onSave(next: Amounts): void }) {
  const textOf = (value: number | null) => (value === null ? '' : dollarText(value));
  const [day = textOf(values.day), setDay] = useState<string>();
  const [week = textOf(values.week), setWeek] = useState<string>();
  const [month = textOf(values.month), setMonth] = useState<string>();
  // Empty is no limit; the day always has one.
  const optional = (text: string) => (text.trim() === '' ? null : (parseDollars(text) ?? undefined));
  const next = { day: parseDollars(day), week: optional(week), month: optional(month) };
  const wrong = next.day === null || next.week === undefined || next.month === undefined;
  return (
    <LimitSheet {...sheet} title="Most for all builds" wrong={wrong} onSave={() => onSave(next as Amounts)}>
      <div className="settings-group">
        <Amount name="In a day" value={day} wrong={next.day === null} onChange={setDay} />
        <Amount name="In a week" value={week} wrong={next.week === undefined} onChange={setWeek} />
        <Amount name="In a month" value={month} wrong={next.month === undefined} onChange={setMonth} />
      </div>
    </LimitSheet>
  );
}

/** A row with a dollar amount to change. Empty is no limit. */
export function Amount({
  name,
  value,
  wrong,
  onChange,
}: {
  name: string;
  value: string;
  wrong: boolean;
  onChange(value: string): void;
}) {
  return (
    <GlassRow className="settings-row limit-amount">
      <span className="settings-grow">{name}</span>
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
  if (!settings.data) return null;
  return (
    <GlassRow className="settings-row">
      <span className="settings-grow" id="limit-playing">
        Paid services while playing
        {save.isError && <small role="alert">Change could not be saved. Try again.</small>}
      </span>
      <GlassSwitch
        aria-labelledby="limit-playing"
        checked={settings.data.paidApisDuringGameplay}
        disabled={save.isPending}
        onCheckedChange={(allowed) => save.mutate(allowed)}
      />
    </GlassRow>
  );
}
