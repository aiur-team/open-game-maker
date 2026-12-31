/** Recognize the published game routes used by the app and live previews. */
export function publishedPlayLink(value: string): string | undefined {
  try {
    if (/[\s<>]/.test(value)) return undefined;
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password) return undefined;
    if (
      /^\/play\/[^/]+\/?$/.test(url.pathname) ||
      /^\/[^/]+\/build\/[0-9a-z]{6}\/?$/.test(url.pathname) ||
      /^\/live\/[^/]+\/[^/]+\/?$/.test(url.pathname) ||
      /^\/g\/[^/]+\/[^/]+\/?$/.test(url.pathname) ||
      (/^\/g\/[^/]+\/?$/.test(url.pathname) && url.searchParams.has('build') && !!url.searchParams.get('build'))
    )
      return url.href;
  } catch {
    /* invalid URL */
  }
  return undefined;
}
