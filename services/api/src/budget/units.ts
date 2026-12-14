import type { BudgetSettings } from '@ogm/contracts';

type UnitSettings = Pick<BudgetSettings, 'unitLabel' | 'microUsdPerUnit'>;

// The instance's friendly unit (D-BUDGET-UNIT): one decimal, never dollars.
export function toUnits(microUsd: number, settings: UnitSettings): { units: number; label: string } {
  return { units: Math.round((microUsd / settings.microUsdPerUnit) * 10) / 10, label: settings.unitLabel };
}
