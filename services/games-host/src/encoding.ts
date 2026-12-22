/** The compression a client likes best of those it accepts; null if it accepts none. */
export function preferredEncoding(header: string | undefined, { gzip: allowGzip = true } = {}): 'br' | 'gzip' | null {
  if (header === undefined) {
    return null;
  }

  const qualities = new Map<string, number>();
  for (const item of header.split(',')) {
    const [rawName, ...parameters] = item.trim().split(';');
    const name = rawName?.trim().toLowerCase();
    if (!name) continue;

    let quality = 1;
    const qualityParameter = parameters.map((value) => value.trim()).find((value) => value.startsWith('q='));
    if (qualityParameter !== undefined) {
      const parsed = Number(qualityParameter.slice(2));
      quality = Number.isFinite(parsed) && parsed >= 0 && parsed <= 1 ? parsed : 0;
    }
    qualities.set(name, Math.max(qualities.get(name) ?? 0, quality));
  }

  const wildcard = qualities.get('*') ?? 0;
  const brotli = qualities.get('br') ?? wildcard;
  const gzip = allowGzip ? (qualities.get('gzip') ?? wildcard) : 0;
  if (brotli <= 0 && gzip <= 0) {
    return null;
  }
  return brotli >= gzip ? 'br' : 'gzip';
}
