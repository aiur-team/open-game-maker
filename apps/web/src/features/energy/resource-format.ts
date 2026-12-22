import type { EnergySource } from '@ogm/contracts/browser';

// One decimal, the way the Resources board writes a share; nothing used or unknown is a dash, as on the board.
export function shareText(percent: number | null | undefined): string {
  if (!percent) return '—';
  return `${Math.round(percent * 10) / 10}%`;
}

// "Thu 17 Dec, 9:00 AM PST": the reset in the viewer's own time zone, which it names (SettingsModels2158 board).
export function resetText(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  });
}

const PERIODS = { day: 'Daily', week: 'Weekly', month: 'Monthly' } as const;

// The allowance period a reading belongs to: its own window, or the one aiur names in its id; null when neither says.
export function periodText(source: Pick<EnergySource, 'id' | 'label' | 'window'>): string | null {
  if (source.window) return PERIODS[source.window];
  const value = `${source.id} ${source.label}`.toLowerCase();
  if (/five[_ -]hours?|5[_ -]?h\b/u.test(value)) return '5-hour';
  if (/seven[_ -]days?|week(?:ly)?|7[_ -]?d\b/u.test(value)) return 'Weekly';
  if (/daily|one[_ -]day|24[_ -]?h\b/u.test(value)) return 'Daily';
  if (/month(?:ly)?/u.test(value)) return 'Monthly';
  return null;
}
