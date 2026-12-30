const MICRO_USD_PER_UNIT = 1_000_000;

export function formatUnits(microUsd: number, unitLabel: string, microUsdPerUnit = MICRO_USD_PER_UNIT): string {
  return formatUnitCount(Math.max(0, microUsd) / Math.max(1, microUsdPerUnit), unitLabel);
}

// Member responses already carry the instance's unit (core#2323); admins' views convert micro-dollars above.
export function formatUnitCount(units: number, unitLabel: string): string {
  const unit = singular(unitLabel);
  const value = Math.max(0, units);
  const label = value === 1 ? unit : plural(unit);

  return `${formatValue(value)} ${label}`;
}

export function formatUsage(usedUnits: number, totalUnits: number, unitLabel: string): string {
  return `${formatValue(Math.max(0, usedUnits))} of ${formatUnitCount(totalUnits, unitLabel)}`;
}

function formatValue(value: number): string {
  const precision = value >= 0.1 ? 1 : 4;
  return value.toFixed(precision).replace(/\.0+$|(?<=\.[0-9]*[1-9])0+$/u, '');
}

function singular(label: string): string {
  const trimmed = label.trim() || 'unit';
  return trimmed.endsWith('s') ? trimmed.slice(0, -1) : trimmed;
}

/** Energy is an amount, not a thing to count: "9.2 energy". */
function plural(label: string): string {
  return label.endsWith('s') || label === 'energy' ? label : `${label}s`;
}
