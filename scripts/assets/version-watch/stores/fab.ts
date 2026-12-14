import { parsePage, visibleText, type Observation } from './common.ts';

/** Fab's public listing JSON carries a dated changelog; it does not expose a product version. */
export function parse(body: string): Observation {
  try {
    const data: unknown = JSON.parse(body);
    if (!data || typeof data !== 'object' || Array.isArray(data)) return parsePage(body);
    const listing = data as { changelogs?: unknown; description?: unknown };
    const entries = Array.isArray(listing.changelogs) ? listing.changelogs : [];
    const dated = entries
      .flatMap((entry): { time: number; content: string }[] => {
        if (!entry || typeof entry !== 'object') return [];
        const item = entry as { publishedAt?: unknown; content?: unknown };
        if (typeof item.publishedAt !== 'string' || typeof item.content !== 'string') return [];
        const time = Date.parse(item.publishedAt);
        return Number.isFinite(time) ? [{ time, content: item.content }] : [];
      })
      .sort((a, b) => b.time - a.time);
    const latest = dated[0];
    const description = typeof listing.description === 'string' ? listing.description : '';
    return {
      version: null,
      updated: latest ? new Date(latest.time).toISOString().slice(0, 10) : null,
      text: visibleText(latest?.content || description).slice(0, 4000),
    };
  } catch {
    return parsePage(body);
  }
}
