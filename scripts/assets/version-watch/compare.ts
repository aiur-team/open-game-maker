/** Compare only versions whose numeric components are unambiguous; dates require ISO ordering. */
export function compareVersion(owned: string | null, available: string | null): number | null {
  if (!owned || !available) return null;
  const parse = (value: string): number[] | null => {
    const normalized = value.trim().replace(/^v/i, '');
    if (!/^\d+(?:[.-]\d+)*$/.test(normalized)) return null;
    const parts = normalized.split(/[.-]/).map(Number);
    return parts.every(Number.isSafeInteger) ? parts : null;
  };
  const isDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value.trim());
  if (isDate(owned) !== isDate(available)) return null;
  const left = parse(owned);
  const right = parse(available);
  if (!left || !right) return null;
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const difference = (right[i] ?? 0) - (left[i] ?? 0);
    if (difference) return Math.sign(difference);
  }
  return 0;
}

/** Equal numeric releases have the same deduplication key (3.8 and 3.8.0). */
export function versionKey(value: string): string {
  const normalized = value.trim().replace(/^v/i, '');
  if (!/^\d+(?:\.\d+)*$/.test(normalized)) return normalized;
  const parts = normalized.split('.').map((part) => part.replace(/^0+(?=\d)/, ''));
  while (parts.length > 1 && parts.at(-1) === '0') parts.pop();
  return parts.join('.');
}
