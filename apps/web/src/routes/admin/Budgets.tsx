import { AdminError } from './AdminError';
import { useEffect, useId, useState } from 'react';
import { useMutation } from '@tanstack/react-query';

import { formatUnits } from '../../features/build-chat/units';
import { adminKeys, adminRequest, invalidateAdmin, useAdminBudget, useAdminSettings } from './api';
import { ConfirmDialog } from './ConfirmDialog';
import { OriginalsSetting } from './OriginalsSetting';
import { UserBudgetSettings } from './UserBudgetSettings';
import type { AdminBudget, AdminBudgetAccount, AdminSettings } from './types';
import { GlassButton, GlassField, GlassInput, GlassMenuItem, GlassPane, GlassSelect } from '../../components/glass';
import { useApprovedDesktopLayout } from '../../app/StudioChrome';
import { CostIcon, PATHS } from './costs/icons';
import { ProviderCosts } from './costs/ProviderCosts';
import { useAdminCosts } from './costs/useCosts';
import './costs/costs.css';

export function parseUnits(text: string, microUsdPerUnit: number): number | null {
  const value = text.trim();
  const match = /^(\d+)(?:\.(\d+))?$/.exec(value);
  if (!match || value.length > 64 || !Number.isSafeInteger(microUsdPerUnit) || microUsdPerUnit <= 0) return null;

  const fractional = match[2] ?? '';
  const scale = 10n ** BigInt(fractional.length);
  const units = BigInt(match[1]!) * scale + BigInt(fractional || '0');
  const scaledMicroUsd = units * BigInt(microUsdPerUnit);
  if (scaledMicroUsd % scale !== 0n) return null;

  const microUsd = scaledMicroUsd / scale;
  return microUsd <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(microUsd) : null;
}

export function formatEditableUnits(microUsd: number, microUsdPerUnit: number): string {
  return String(microUsd / microUsdPerUnit);
}

export function parseSlot(value: string): number | null {
  if (value.trim() === '') return null;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 0 && parsed <= 8 ? parsed : null;
}

type SettingsPatch = {
  resetZone: string;
  slots: { new_game: number; edit: number };
  platformCapMicroUsd?: number;
};

export function buildSettingsPatch({
  resetZone,
  cap,
  capDirty,
  microUsdPerUnit,
  newSlots,
  editSlots,
}: {
  resetZone: string;
  cap: string;
  capDirty: boolean;
  microUsdPerUnit: number;
  newSlots: string;
  editSlots: string;
}): SettingsPatch | null {
  const parsedCap = parseUnits(cap, microUsdPerUnit);
  const parsedNewSlots = parseSlot(newSlots);
  const parsedEditSlots = parseSlot(editSlots);
  if (parsedCap === null || parsedNewSlots === null || parsedEditSlots === null) return null;

  return {
    resetZone,
    slots: { new_game: parsedNewSlots, edit: parsedEditSlots },
    ...(capDirty ? { platformCapMicroUsd: parsedCap } : {}),
  };
}

export function Budgets() {
  const settings = useAdminSettings();
  const budget = useAdminBudget();
  const costs = useAdminCosts();
  if (settings.isPending || budget.isPending || costs.isPending) return <p className="admin-state">Loading budgets…</p>;
  if (settings.isError || budget.isError || costs.isError)
    return <AdminError errors={[settings.error, budget.error, costs.error]} />;
  const allowances = <BuildAllowances settings={settings.data} />;
  return (
    <section>
      {costs.data ? (
        <ProviderCosts costs={costs.data}>{allowances}</ProviderCosts>
      ) : (
        <>
          <h2>Budgets</h2>
          {allowances}
        </>
      )}
      <OriginalsSetting />
      <UserBudgetSettings />
      <AccountAllowances budget={budget.data} settings={settings.data} />
    </section>
  );
}

/** Build slots, the platform's cap and when the day resets (AdminCosts.dc.html `.ac-alw`): folded on a phone. */
function BuildAllowances({ settings }: { settings: AdminSettings }) {
  const [open, setOpen] = useState(useApprovedDesktopLayout());
  const id = useId();
  const [resetZone, setResetZone] = useState(settings.resetZone);
  const [newSlots, setNewSlots] = useState(String(settings.slots.new_game));
  const [editSlots, setEditSlots] = useState(String(settings.slots.edit));
  const [cap, setCap] = useState(formatEditableUnits(settings.platformCapMicroUsd, settings.microUsdPerUnit));
  const [capDirty, setCapDirty] = useState(false);
  const [confirmSettings, setConfirmSettings] = useState(false);
  const settingsPatch = buildSettingsPatch({
    resetZone,
    cap,
    capDirty,
    microUsdPerUnit: settings.microUsdPerUnit,
    newSlots,
    editSlots,
  });

  useEffect(() => {
    if (!capDirty) {
      setCap(formatEditableUnits(settings.platformCapMicroUsd, settings.microUsdPerUnit));
    }
  }, [capDirty, settings.microUsdPerUnit, settings.platformCapMicroUsd]);

  const saveSettings = useMutation({
    mutationFn: () => {
      if (!settingsPatch) throw new Error('invalid_budget_settings');
      return adminRequest('/admin/settings', {
        method: 'PATCH',
        json: settingsPatch,
      });
    },
    onSuccess: async () => {
      await invalidateAdmin(adminKeys.settings(), adminKeys.budget());
      setCapDirty(false);
      setConfirmSettings(false);
    },
  });
  const settingsValid = settingsPatch !== null;
  const zones = [settings.resetZone, 'UTC', ...Intl.supportedValuesOf('timeZone')].filter(
    (zone, index, all) => all.indexOf(zone) === index,
  );

  return (
    <>
      <GlassPane className="costs-allowances" data-part="allowances">
        <GlassMenuItem
          className="costs-more"
          aria-expanded={open}
          aria-controls={`${id}-fields`}
          onClick={() => setOpen(!open)}
        >
          <span>Build allowances</span>
          <CostIcon d={PATHS.down} size={20} />
        </GlassMenuItem>
        {open && (
          <div className="costs-fields" id={`${id}-fields`}>
            <GlassField id={`${id}-new`} label="Creation slots">
              <GlassInput
                id={`${id}-new`}
                inputMode="numeric"
                value={newSlots}
                aria-invalid={parseSlot(newSlots) === null}
                onChange={(event) => setNewSlots(event.target.value)}
              />
            </GlassField>
            <GlassField id={`${id}-edit`} label="Edit slots">
              <GlassInput
                id={`${id}-edit`}
                inputMode="numeric"
                value={editSlots}
                aria-invalid={parseSlot(editSlots) === null}
                onChange={(event) => setEditSlots(event.target.value)}
              />
            </GlassField>
            <GlassField id={`${id}-cap`} label="Platform cap">
              <GlassInput
                id={`${id}-cap`}
                inputMode="decimal"
                value={cap}
                aria-invalid={parseUnits(cap, settings.microUsdPerUnit) === null}
                onChange={(event) => {
                  setCap(event.target.value);
                  setCapDirty(true);
                }}
              />
            </GlassField>
            <GlassField id={`${id}-zone`} label="Reset zone">
              <GlassSelect id={`${id}-zone`} value={resetZone} onChange={(event) => setResetZone(event.target.value)}>
                {zones.map((zone) => (
                  <option key={zone}>{zone}</option>
                ))}
              </GlassSelect>
            </GlassField>
            <GlassButton
              tone="go"
              disabled={!settingsValid || saveSettings.isPending}
              onClick={() => {
                saveSettings.reset();
                setConfirmSettings(true);
              }}
            >
              Save settings
            </GlassButton>
          </div>
        )}
      </GlassPane>
      {confirmSettings ? (
        <ConfirmDialog
          busy={saveSettings.isPending}
          error={saveSettings.isError ? 'Change could not be saved. Try again.' : undefined}
          title="Save budget settings?"
          onCancel={() => setConfirmSettings(false)}
          onConfirm={() => saveSettings.mutate()}
        >
          <p>
            {cap} {settings.unitLabel}
          </p>
        </ConfirmDialog>
      ) : null}
    </>
  );
}

/** What each account may use a day, and how much of it is left. */
function AccountAllowances({ settings, budget }: { settings: AdminSettings; budget: AdminBudget }) {
  const saveAllowance = useMutation({
    mutationFn: ({ userId, dailyMicroUsd }: { userId: string; dailyMicroUsd: number }) =>
      adminRequest(`/admin/allowances/${encodeURIComponent(userId)}`, { method: 'PUT', json: { dailyMicroUsd } }),
    onSuccess: () => invalidateAdmin(adminKeys.settings(), adminKeys.budget()),
  });
  return (
    <>
      <p>
        In use: {budget.inUse.new_game} creation · {budget.inUse.edit} edit · Resets{' '}
        {new Date(budget.resetsAt).toLocaleString()}
      </p>
      <GlassPane surface="card" className="admin-table-wrap">
        <table className="admin-table">
          <thead>
            <tr>
              <th scope="col">Account</th>
              <th scope="col">Daily allowance</th>
              <th scope="col">Remaining today</th>
              <th scope="col">Actions</th>
            </tr>
          </thead>
          <tbody>
            {budget.accounts.map((member) => (
              <BudgetMemberRow
                key={member.userId}
                busy={saveAllowance.isPending}
                error={saveAllowance.isError}
                member={member}
                settings={settings}
                onPrepare={() => saveAllowance.reset()}
                onSave={(dailyMicroUsd) => saveAllowance.mutateAsync({ userId: member.userId, dailyMicroUsd })}
              />
            ))}
          </tbody>
        </table>
      </GlassPane>
    </>
  );
}

function BudgetMemberRow({
  busy,
  error,
  member,
  settings,
  onSave,
  onPrepare,
}: {
  busy: boolean;
  error: boolean;
  member: AdminBudgetAccount;
  settings: AdminSettings;
  onSave(value: number): Promise<unknown>;
  onPrepare(): void;
}) {
  const [value, setValue] = useState(formatEditableUnits(member.dailyMicroUsd, settings.microUsdPerUnit));
  const [confirm, setConfirm] = useState(false);
  const parsed = parseUnits(value, settings.microUsdPerUnit);
  return (
    <tr>
      <td data-label="Account">{member.email}</td>
      <td data-label="Daily allowance">
        <GlassInput
          aria-label={`Daily allowance for ${member.email}`}
          inputMode="decimal"
          value={value}
          onChange={(event) => setValue(event.target.value)}
        />
      </td>
      <td data-label="Remaining today">
        {formatUnits(member.remainingMicroUsd, settings.unitLabel, settings.microUsdPerUnit)}
      </td>
      <td data-label="Actions">
        <GlassButton
          size="sm"
          disabled={parsed === null || busy}
          onClick={() => {
            onPrepare();
            setConfirm(true);
          }}
        >
          Save
        </GlassButton>
        {confirm && parsed !== null ? (
          <ConfirmDialog
            busy={busy}
            error={error ? 'Change could not be saved. Try again.' : undefined}
            title="Save allowance?"
            onCancel={() => setConfirm(false)}
            onConfirm={async () => {
              try {
                await onSave(parsed);
                setConfirm(false);
              } catch {
                // The dialog stays open and renders the mutation error supplied by the parent.
              }
            }}
          >
            <p>
              {member.email}: {value} {settings.unitLabel}
            </p>
          </ConfirmDialog>
        ) : null}
      </td>
    </tr>
  );
}
