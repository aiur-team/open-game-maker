type Table = Record<string, Record<string, number>>;

export const BASELINE: string;
export function isGatedSource(file: string): boolean;
export function lineRules(file: string, line: string): string[];
export function stripComments(source: string): string;
export function sourceRules(file: string, source: string): string[][];
export function scanSources(root?: string): Record<string, Record<string, number[]>>;
export function counts(found: Record<string, Record<string, number[]>>): Table;
export function assertTable(table: unknown, name: string): Table;
export function decide(input: {
  current: Table;
  baseline: Table;
  main: Table | null;
  update: boolean;
  renames?: ReadonlyMap<string, string>;
  recordedRenames?: ReadonlyMap<string, string>;
}): {
  added: { file: string; rule: string; count: number; allowed: number }[];
  raised: { file: string; rule: string; count: number; allowed: number }[];
};
export function grown(
  next: Table,
  allowed: Table,
  ceiling?: Table,
): { file: string; rule: string; count: number; allowed: number }[];
