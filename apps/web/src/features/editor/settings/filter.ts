import type { EditorControls } from '../shell';

type Context = EditorControls['contexts'][number];

export const FILTERS = ['Basic', 'All', 'Changed'] as const;
export type Filter = (typeof FILTERS)[number];

/** From here on a list with advanced settings opens with the basic ones, and any list can show what is changed. */
const MANY = 6;
const VERY_MANY = 12;

const isAdvanced = ({ control }: Context) => control.tier === 'advanced';

/** The ways to look at a list, the first of them how it opens. None where it is short enough to see whole. */
export function filtersOf(rows: readonly Context[]): readonly Filter[] {
  const advanced = rows.some(isAdvanced);
  if (rows.length <= (advanced ? MANY : VERY_MANY)) return [];
  return advanced && !rows.every(isAdvanced) ? FILTERS : FILTERS.slice(1);
}

export function filtered(
  rows: readonly Context[],
  filter: Filter | undefined,
  changed: ReadonlySet<string>,
): Context[] {
  if (filter === 'Basic') return rows.filter((row) => !isAdvanced(row));
  if (filter === 'Changed') return rows.filter(({ control }) => changed.has(control.id));
  return [...rows];
}

/** The rows under their headings, in the order the game names them. Those without one come first. */
export function grouped(rows: readonly Context[]): { group?: string; rows: Context[] }[] {
  const groups = new Map<string | undefined, Context[]>([[undefined, []]]);
  for (const row of rows) groups.set(row.control.group, [...(groups.get(row.control.group) ?? []), row]);
  return Array.from(groups, ([group, rows]) => ({ group, rows })).filter(({ rows }) => rows.length > 0);
}
