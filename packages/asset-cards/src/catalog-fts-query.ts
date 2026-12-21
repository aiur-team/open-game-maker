import { searchTokens, type CatalogQuery } from './catalog.js';

/** Use small allowlists to narrow FTS candidates before the shared exact checks. */
export function catalogueFtsMatch(tokens: string[], query: CatalogQuery): string {
  const quoted = (words: string[]) => words.map((word) => `"${word}"`).join(' AND ');
  const words = quoted(tokens);
  const selections = [...(query.allowedIds ?? []), ...(query.allowedPacks ?? [])];
  if (selections.length === 0 || selections.length > 32) return words;
  const alternatives = selections.map((id) => quoted([...new Set(searchTokens(id))]));
  if (alternatives.some((clause) => !clause)) return words;
  return `${words} AND (${alternatives.map((clause) => `(${clause})`).join(' OR ')})`;
}
