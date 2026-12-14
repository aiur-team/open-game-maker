/*
 * Static checks against the games host's CSP (`gameHeaders` in @ogm/contracts): `script-src 'self'` refuses inline
 * scripts, inline event handlers and `javascript:` URLs. Network loads are limited to the game's origin, and
 * `default-src 'none'` refuses frames and plugins.
 */

const JS_TYPES = new Set([
  '',
  'module',
  'importmap',
  'speculationrules',
  'text/javascript',
  'application/javascript',
  'text/ecmascript',
  'application/ecmascript',
  'text/jscript',
  'text/livescript',
  'application/x-javascript',
  'text/x-javascript',
]);
const TAG = /<([a-zA-Z][\w-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/gu;
const ATTRIBUTE = /([^\s"'=<>/]+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s"'=<>`]+))?/gu;
const LOADS: Record<string, string> = {
  script: 'src',
  link: 'href',
  img: 'src',
  audio: 'src',
  video: 'src',
  source: 'src',
  track: 'src',
  input: 'src',
};
const LOADING_LINKS = /\b(?:stylesheet|preload|modulepreload|icon|manifest)\b/iu;

export function htmlAttributes(source: string): Map<string, string> {
  const result = new Map<string, string>();
  for (const [, name, raw] of source.matchAll(ATTRIBUTE)) {
    const value = raw === undefined ? '' : raw.replace(/^["']|["']$/gu, '');
    const key = name!.toLowerCase();
    if (!result.has(key)) result.set(key, value);
  }
  return result;
}

type LoadOptions = { requireRelativeUrls?: boolean };

function loadLocation(url: string, { requireRelativeUrls }: LoadOptions): string | undefined {
  if (/^(?:[a-z][a-z\d+.-]*:)?\/\//iu.test(url)) return 'another origin';
  if (requireRelativeUrls && url.startsWith('/')) return 'the origin root';
}

/** The CSP problems in one HTML document, each naming the element the games host would block. */
export function cspProblemsInHtml(html: string, options: LoadOptions & { checkInlineStyles?: boolean } = {}): string[] {
  const problems: string[] = [];
  const text = html.replace(/<!--[\s\S]*?-->/gu, '');
  const bodiless = text.replace(
    /<(script|style)\b((?:[^>"']|"[^"]*"|'[^']*')*)>([\s\S]*?)<\/\1\s*>/giu,
    (_match, tag: string, attrs: string, body: string) => {
      const type = (htmlAttributes(attrs).get('type') ?? '').trim().toLowerCase();
      if (tag.toLowerCase() === 'script' && !htmlAttributes(attrs).has('src') && JS_TYPES.has(type) && body.trim())
        problems.push('an inline <script>');
      if (options.checkInlineStyles && tag.toLowerCase() === 'style') problems.push(...cspProblemsInCss(body, options));
      return `<${tag}${attrs}>`;
    },
  );
  for (const [, rawTag, rawAttrs] of bodiless.matchAll(TAG)) {
    const tag = rawTag!.toLowerCase();
    const attrs = htmlAttributes(rawAttrs!);
    const inlineStyle = attrs.get('style');
    if (options.checkInlineStyles && inlineStyle) {
      const css = inlineStyle.replace(/&(?:quot|#0*34|#x0*22);/giu, '"').replace(/&(?:apos|#0*39|#x0*27);/giu, "'");
      problems.push(...cspProblemsInCss(css, options));
    }
    for (const name of attrs.keys())
      if (/^on[a-z]+$/u.test(name)) problems.push(`an inline ${name} handler on <${tag}>`);
    for (const [name, value] of attrs)
      if (['href', 'src', 'action', 'formaction'].includes(name) && /^\s*javascript:/iu.test(value))
        problems.push(`a javascript: URL on <${tag}>`);
    if (['iframe', 'frame', 'object', 'embed'].includes(tag)) problems.push(`an <${tag}>`);
    for (const url of [
      ...(attrs.get('srcset') ?? '').split(',').map((item) => item.trim().split(/\s+/u)[0] ?? ''),
      attrs.get('poster')?.trim() ?? '',
    ]) {
      const location = loadLocation(url, options);
      if (location) problems.push(`<${tag}> loading ${url.slice(0, 80)} from ${location}`);
    }
    const load = LOADS[tag];
    const url = load && attrs.get(load)?.trim();
    if (!url) continue;
    if (tag === 'link' && !LOADING_LINKS.test(attrs.get('rel') ?? '')) continue;
    if (tag === 'input' && (attrs.get('type') ?? '').toLowerCase() !== 'image') continue;
    const location = loadLocation(url, options);
    if (location) problems.push(`<${tag}> loading ${url.slice(0, 80)} from ${location}`);
  }
  return [...new Set(problems)];
}

/** Off-origin and optionally root-relative `@import` and `url()` loads in a stylesheet. */
export function cspProblemsInCss(css: string, options: LoadOptions = {}): string[] {
  const problems: string[] = [];
  const text = css.replace(/\/\*[\s\S]*?\*\//gu, '');
  for (const [, url] of text.matchAll(/(?:url\(\s*["']?|@import\s+["'])([^"')\s]+)/giu)) {
    const location = loadLocation(url!, options);
    if (location) problems.push(`a stylesheet load of ${url!.slice(0, 80)} from ${location}`);
  }
  return [...new Set(problems)];
}
