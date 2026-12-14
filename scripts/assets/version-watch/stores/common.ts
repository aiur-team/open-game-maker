export type Observation = { version: string | null; updated: string | null; text: string };

/** Extract visible text without executing scripts or retaining markup from a public page. */
export function visibleText(html: string): string {
  return html
    .replace(/<(script|style|noscript)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(?:nbsp|#160);/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

export function parsePage(html: string): Observation {
  const text = visibleText(html);
  const description =
    /<meta\b[^>]*(?:name|property)=["'](?:description|og:description)["'][^>]*content=["']([^"']+)["'][^>]*>/i.exec(
      html,
    )?.[1] ??
    /<meta\b[^>]*content=["']([^"']+)["'][^>]*(?:name|property)=["'](?:description|og:description)["'][^>]*>/i.exec(
      html,
    )?.[1];
  // Do not mistake an old changelog entry or a dependency's version for the product's version.
  const version =
    /["']softwareVersion["']\s*:\s*["']v?(\d+(?:\.\d+){0,3})["']/i.exec(html)?.[1] ??
    /<td[^>]*>\s*Version\s*<\/td>\s*<td[^>]*>\s*v?(\d+(?:\.\d+){0,3})\s*<\/td>/i.exec(html)?.[1] ??
    null;
  const rawDate =
    /\b(?:updated|last updated|date modified)\s*:?\s*(\d{4}-\d{2}-\d{2})\b/i.exec(text)?.[1] ??
    /["']dateModified["']\s*:\s*["'](\d{4}-\d{2}-\d{2})/i.exec(html)?.[1] ??
    null;
  return { version, updated: rawDate, text: visibleText(description ?? text).slice(0, 4000) };
}
