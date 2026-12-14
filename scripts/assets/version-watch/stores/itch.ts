import { parsePage, visibleText, type Observation } from './common.ts';

export function parse(html: string): Observation {
  const page = parsePage(html);
  const updated =
    /(?:<td>Updated<\/td>\s*<td>|class="update_timestamp"[^>]*>\s*Updated\s*)<abbr\s+title="([^"]+)"/i.exec(html)?.[1];
  if (updated) {
    const date = new Date(updated.replace(' @ ', ' '));
    if (Number.isFinite(date.getTime())) page.updated = date.toISOString().slice(0, 10);
  }
  return page;
}

export function parseDevlog(xml: string): { updated: string | null; version: string | null; text: string } {
  const item = /<item\b[^>]*>([\s\S]*?)<\/item>/i.exec(xml)?.[1] ?? '';
  const date = /<pubDate>([^<]+)<\/pubDate>/i.exec(item)?.[1];
  const time = date ? new Date(date) : null;
  const title = /<title>([\s\S]*?)<\/title>/i.exec(item)?.[1] ?? '';
  const description = /<description>([\s\S]*?)<\/description>/i.exec(item)?.[1] ?? '';
  return {
    version: /(?:\bv(?:ersion)?\s*|\bupdate\s+v?)(\d+(?:\.\d+){0,3})\b/i.exec(visibleText(title))?.[1] ?? null,
    updated: time && Number.isFinite(time.getTime()) ? time.toISOString().slice(0, 10) : null,
    text: visibleText(`${title} ${description}`.replace(/<!\[CDATA\[|\]\]>/g, '')).slice(0, 4000),
  };
}
