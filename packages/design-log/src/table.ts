type Row = Readonly<Record<string, unknown>>;

/** The rows with one value changed. All else in them stays, also what no column shows. */
export const setCell = (rows: readonly Row[], row: number, key: string, value: unknown): Row[] =>
  rows.map((one, at) => (at === row ? { ...one, [key]: value } : one));

const weight = (row: Row, key: string) => (typeof row[key] === 'number' ? row[key] : 0);

/** What part of the whole each row's weight is, in percent. Rounded one by one, so they need not add up to 100. */
export function shares(rows: readonly Row[], key: string): number[] {
  const total = rows.reduce((sum, row) => sum + weight(row, key), 0);
  return rows.map((row) => (total ? Math.round((100 * weight(row, key)) / total) : 0));
}

/** Whether this is the only row with a weight. It may not go to 0, or nothing would be left to draw from. */
export const isLastShare = (rows: readonly Row[], row: number, key: string): boolean =>
  rows.every((one, at) => at === row || weight(one, key) === 0);
