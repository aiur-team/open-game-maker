/**
 * One stderr line after a worded search: how many matched, from which packs, and how to page (#1665). Agents read
 * only the first page; without this they never learned that a second pack had the same thing.
 */
export function matchSummary(packs: Record<string, number>, offset: number, shown: number): string | undefined {
  const total = Object.values(packs).reduce((sum, n) => sum + n, 0);
  if (total === 0 || (offset === 0 && shown >= total)) return undefined;
  const ranked = Object.entries(packs).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const listed = ranked.slice(0, 8).map(([pack, n]) => `${pack} ${n}`);
  if (ranked.length > 8) listed.push(`${ranked.length - 8} more packs`);
  const range = shown > 0 ? `showing ${offset + 1}-${offset + shown}` : `none at --offset ${offset}`;
  const next = offset + shown < total ? `; next page: --offset ${offset + shown}` : '';
  return `${total} matches in ${ranked.length} pack${ranked.length === 1 ? '' : 's'} (${range}): ${listed.join(', ')}${next}`;
}
