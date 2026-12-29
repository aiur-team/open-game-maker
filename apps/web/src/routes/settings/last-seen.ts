const seenTime = new Intl.RelativeTimeFormat(undefined, { style: 'short' });

export function lastSeen(value: string): string {
  const minutes = Math.max(0, Math.floor((Date.now() - Date.parse(value)) / 60_000));
  if (minutes === 0) return 'Last seen just now';
  if (minutes < 60) return `Last seen ${seenTime.format(-minutes, 'minute')}`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `Last seen ${seenTime.format(-hours, 'hour')}`;
  return `Last seen ${seenTime.format(-Math.floor(hours / 24), 'day')}`;
}
