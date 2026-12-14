import { createHash } from 'node:crypto';

/** `atlas` is the last atlas row id when browsing, or the number of ranked atlas rows consumed for a words query. */
export type CatalogCursor = { ordinary: number; atlas: number };

/** A cursor issued for another query or an older catalogue; the caller must restart from the first page. */
export class CatalogCursorExpired extends Error {
  constructor() {
    super('catalogue cursor is from another query or catalogue version; restart from the first page');
  }
}

/** Short binding of a cursor to the query it was issued for and the catalogue generation that served it. */
export function catalogCursorScope(query: Record<string, unknown>, generation: string): string {
  const fields = Object.entries(query)
    .filter(([, value]) => value !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return createHash('sha256')
    .update(`${generation}\0${JSON.stringify(fields)}`)
    .digest('base64url')
    .slice(0, 16);
}

export function decodeCatalogCursor(value: string): (CatalogCursor & { scope: string }) | undefined {
  if (!/^[A-Za-z0-9_-]{1,256}$/.test(value)) return;
  try {
    const parsed: unknown = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
    if (!Array.isArray(parsed) || parsed.length !== 4 || parsed[0] !== 2) return;
    const [, ordinary, atlas, scope] = parsed;
    if (!Number.isSafeInteger(ordinary) || ordinary < 0 || ordinary > 100_000_000) return;
    if (!Number.isSafeInteger(atlas) || atlas < -1 || atlas > 100_000_000) return;
    if (typeof scope !== 'string' || !/^[A-Za-z0-9_-]{16}$/.test(scope)) return;
    return { ordinary, atlas, scope };
  } catch {
    return;
  }
}

export function encodeCatalogCursor(cursor: CatalogCursor, scope: string): string {
  return Buffer.from(JSON.stringify([2, cursor.ordinary, cursor.atlas, scope])).toString('base64url');
}
