/** How long ago a time was, in whole minutes, hours or days: "3 minutes ago". A time ahead of this clock is now. */
export function timeAgo(value: string, style: 'long' | 'short' = 'long'): string {
  const format = new Intl.RelativeTimeFormat(undefined, { style });
  const minutes = Math.max(0, Math.floor((Date.now() - Date.parse(value)) / 60_000));
  if (minutes === 0) return 'just now';
  if (minutes < 60) return format.format(-minutes, 'minute');
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return format.format(-hours, 'hour');
  return format.format(-Math.floor(hours / 24), 'day');
}
