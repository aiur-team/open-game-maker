/** `/<game>/build/<code>`: one build, whose id the link does not say. */
export const BUILD_LINK = /^\/[^/]+\/build\/[0-9a-z]{6}\/?$/;

/** Recognize the published game routes used by the app and live previews. */
export function publishedPlayLink(value: string): string | undefined {
  try {
    if (/[\s<>]/.test(value)) return undefined;
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password) return undefined;
    if (
      /^\/play\/[^/]+\/?$/.test(url.pathname) ||
      BUILD_LINK.test(url.pathname) ||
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

/** Canonical scenario links follow the current release. */
export function releasedPlayLink(value: string | undefined): URL | undefined {
  const link = value && publishedPlayLink(value);
  if (!link) return undefined;
  const url = new URL(link);
  if (
    /^\/g\/[^/]+\/play\/?$/u.test(url.pathname) &&
    !url.hash &&
    url.searchParams.size === 1 &&
    url.searchParams.get('scenario')?.trim()
  )
    return url;
  return undefined;
}
