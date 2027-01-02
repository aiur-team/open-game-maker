import type { EnergyResource, EnergySource } from '@ogm/contracts/browser';

// One decimal, the way the Resources board writes a share; nothing used or unknown is a dash, as on the board.
export function shareText(percent: number | null | undefined): string {
  if (!percent) return '—';
  return `${Math.round(percent * 10) / 10}%`;
}

// "Thu 17 Dec, 09:00": the reset in the viewer's time zone, written as on the Resources board; a reset at local
// midnight is the day alone ("Fri 1 Jan").
export function resetText(iso: string): string {
  const date = new Date(iso);
  const midnight = date.getHours() === 0 && date.getMinutes() === 0;
  return date.toLocaleString(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    ...(midnight ? {} : { hour: '2-digit', minute: '2-digit' }),
  });
}

// The allowance period a reading belongs to, from its window name; null when the reading does not say.
export function periodText(source: Pick<EnergySource, 'id' | 'label'>): string | null {
  const value = `${source.id} ${source.label}`.toLowerCase();
  if (/five[_ -]hours?|5[_ -]?h\b/u.test(value)) return '5-hour';
  if (/seven[_ -]days?|week(?:ly)?|7[_ -]?d\b/u.test(value)) return 'Weekly';
  if (/daily|one[_ -]day|24[_ -]?h\b/u.test(value)) return 'Daily';
  if (/month(?:ly)?/u.test(value)) return 'Monthly';
  return null;
}

/** An amount in its unit; null is Unknown, never 0. */
export function amount(value: number | null, unit: EnergyResource['unit']): string {
  if (value === null) return 'Unknown';
  if (unit === 'usd') return `$${value.toFixed(2)}`;
  if (unit === 'percent') return `${Math.round(value)}%`;
  return value.toLocaleString('en-US');
}
