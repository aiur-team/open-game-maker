import { AdminError } from './AdminError';
import { useEffect, useId, useState } from 'react';
import { useMutation } from '@tanstack/react-query';

import { adminKeys, adminRequest, invalidateAdmin, useAdminBudget, useAdminSettings } from './api';
import { formatEditableUnits, parseUnits } from './money';
import { ConfirmDialog } from './ConfirmDialog';
import { GameplaySetting } from './GameplaySetting';
import type { AdminSettings } from './types';
import { GlassButton, GlassField, GlassInput, GlassMenuItem, GlassPane, GlassSelect } from '../../components/glass';
import { useApprovedDesktopLayout } from '../../app/StudioChrome';
import { CostIcon, PATHS } from './costs/icons';
import { ProviderCosts } from './costs/ProviderCosts';
import { useAdminCosts } from './costs/useCosts';
import './costs/costs.css';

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
      <GameplaySetting />
      <p>
        In use: {budget.data.inUse.new_game} creation · {budget.data.inUse.edit} edit · Resets{' '}
        {new Date(budget.data.resetsAt).toLocaleString()}
      </p>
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
