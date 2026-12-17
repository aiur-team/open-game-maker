import type { EnergySource } from '@ogm/contracts/browser';

// One decimal, the way the Resources board writes a share; nothing used or unknown is a dash, as on the board.
export function shareText(percent: number | null | undefined): string {
  if (!percent) return '—';
  return `${Math.round(percent * 10) / 10}%`;
}

// "Thu 17 Dec, 09:00 PST": the reset in the viewer's time zone.
export function resetText(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZoneName: 'short',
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
