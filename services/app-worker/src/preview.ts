export type PreviewLookup =
  | { kind: 'game'; id: string }
  | { kind: 'play'; ref: string }
  | { kind: 'join'; code: string }
  | { kind: 'welcome'; code: string }
  | { kind: 'short'; code: string };

export type LinkPreview = {
  kind: 'game' | 'play' | 'room';
  title: string;
  image?: string;
  imageType?: 'image/jpeg' | 'image/png';
};

export type EdgeCache = {
  cache: Pick<Cache, 'match' | 'put'>;
  waitUntil(work: Promise<unknown>): void;
};

type HtmlElement = {
  getAttribute(name: string): string | null;
  setInnerContent(content: string, options?: { html?: boolean }): void;
  after(content: string, options?: { html?: boolean }): void;
  remove(): void;
  onEndTag(handler: (endTag: { before(content: string, options?: { html?: boolean }): void }) => void): void;
};
type HtmlRewriterInstance = {
  on(selector: string, handlers: { element?(element: HtmlElement): void }): HtmlRewriterInstance;
  transform(response: Response): Response;
};
declare const HTMLRewriter: new () => HtmlRewriterInstance;

export const PREVIEW_TIMEOUT_MS = 1_000;
const PREVIEW_CACHE_SECONDS = 300;
const PREVIEW_CACHE_MS = PREVIEW_CACHE_SECONDS * 1_000;
const CACHE_LIMIT = 512;

const GAME_PATH = /^\/g\/([^/]+)(?:\/play)?\/?$/u;
const PLAY_PATH = /^\/play\/([^/]+)\/?$/u;
const BUILD_PATH = /^\/([^/]+)\/build\/[^/]+\/?$/u;
const JOIN_PATH = /^\/(?:[^/]+\/)?join\/([^/]+)\/?$/u;
const SHORT_PATH = /^\/s\/([^/]+)\/?$/u;
const WELCOME_PATH = /^\/welcome\/?$/u;

const STRIP_PROPERTY = /^(?:og:title|og:type|og:url|og:image(?::.*)?|og:video(?::.*)?)$/iu;
const STRIP_NAME = /^(?:twitter:card|twitter:title|twitter:image(?::.*)?|twitter:player(?::.*)?)$/iu;

const HTML_ESCAPE: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

const memoryCache = new Map<string, { value: LinkPreview; until: number }>();

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/gu, (ch) => HTML_ESCAPE[ch]!);
}

function hasControlOrSpace(value: string): boolean {
  if (/\s/u.test(value)) return true;
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

function decodeSegment(raw: string, maxLength: number): string | undefined {
  try {
    const value = decodeURIComponent(raw);
    if (!value || value.length > maxLength || /[/\\]/u.test(value) || hasControlOrSpace(value)) return undefined;
    return value;
  } catch {
    return undefined;
  }
}

export function matchPreview(url: URL): PreviewLookup | undefined {
  const game = GAME_PATH.exec(url.pathname)?.[1];
  if (game) {
    const id = decodeSegment(game, 128);
    return id && id !== 'showcase' ? { kind: 'game', id } : undefined;
  }
  // A build shows its game's card.
  const play = (PLAY_PATH.exec(url.pathname) ?? BUILD_PATH.exec(url.pathname))?.[1];
  if (play) {
    const ref = decodeSegment(play, 128);
    return ref ? { kind: 'play', ref } : undefined;
  }
  const join = JOIN_PATH.exec(url.pathname)?.[1];
  if (join) {
    const code = decodeSegment(join, 256);
    return code ? { kind: 'join', code } : undefined;
  }
  const short = SHORT_PATH.exec(url.pathname)?.[1];
  if (short) {
    const code = decodeSegment(short, 256);
    return code ? { kind: 'short', code } : undefined;
  }
  if (WELCOME_PATH.test(url.pathname)) {
    const code = url.searchParams.get('invite');
    if (code && code.length <= 256 && !hasControlOrSpace(code)) return { kind: 'welcome', code };
  }
  return undefined;
}

export const isCodeLookup = (lookup: PreviewLookup): boolean => 'code' in lookup;

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

// Bare links and code-bearing links use disjoint namespaces, and raw codes are hashed before entering any cache key.
async function cacheKeyFor(lookup: PreviewLookup): Promise<string> {
  if (lookup.kind === 'game') return `game/${encodeURIComponent(lookup.id)}`;
  if (lookup.kind === 'play') return `play/${encodeURIComponent(lookup.ref)}`;
  const hashed = await sha256Hex(lookup.code);
  return `${lookup.kind}/${hashed}`;
}

function parsePreview(body: unknown): LinkPreview | undefined {
  if (!body || typeof body !== 'object') return undefined;
  const record = body as Record<string, unknown>;
  const { kind, title } = record;
  if ((kind !== 'game' && kind !== 'play' && kind !== 'room') || typeof title !== 'string' || !title.trim()) {
    return undefined;
  }
  let image: string | undefined;
  if (typeof record.image === 'string' && /^https?:\/\//u.test(record.image)) {
    try {
      const parsed = new URL(record.image);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') image = parsed.href;
    } catch {
      image = undefined;
    }
  }
  const imageType =
    record.imageType === 'image/png' || record.imageType === 'image/jpeg' ? record.imageType : undefined;
  return { kind, title, ...(image ? { image, ...(imageType ? { imageType } : {}) } : {}) };
}

function remember(key: string, value: LinkPreview, now: number): void {
  if (memoryCache.size >= CACHE_LIMIT) memoryCache.clear();
  memoryCache.set(key, { value, until: now + PREVIEW_CACHE_MS });
}

async function readEdgeCache(edge: EdgeCache | undefined, key: string): Promise<LinkPreview | undefined> {
  if (!edge) return undefined;
  try {
    const hit = await edge.cache.match(new Request(`https://preview-cache.internal/${key}`));
    if (!hit) return undefined;
    return parsePreview(await hit.json());
  } catch {
    return undefined;
  }
}

function writeEdgeCache(edge: EdgeCache | undefined, key: string, value: LinkPreview): void {
  if (!edge) return;
  try {
    const response = new Response(JSON.stringify(value), {
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': `public, max-age=${PREVIEW_CACHE_SECONDS}`,
      },
    });
    edge.waitUntil(edge.cache.put(new Request(`https://preview-cache.internal/${key}`), response).catch(() => {}));
  } catch {
    // Ignore edge cache errors; per-isolate memory cache already holds the preview.
  }
}

function apiRequestFor(
  lookup: PreviewLookup,
  request: Request,
  url: URL,
  apiOrigin: string,
): { target: URL; headers: Headers } {
  const target = new URL(apiOrigin);
  const headers = new Headers({
    accept: 'application/json',
    'x-forwarded-host': url.host,
    'x-forwarded-proto': url.protocol.slice(0, -1),
  });
  const client = request.headers.get('cf-connecting-ip');
  if (client) {
    headers.set('x-nf-client-connection-ip', client);
    headers.set('x-forwarded-for', client);
  }
  if (lookup.kind === 'game') {
    target.pathname = `/api/v1/link-preview/game/${encodeURIComponent(lookup.id)}`;
  } else if (lookup.kind === 'play') {
    target.pathname = `/api/v1/link-preview/play/${encodeURIComponent(lookup.ref)}`;
  } else {
    target.pathname = `/api/v1/link-preview/${lookup.kind === 'short' ? 'short' : 'invite'}`;
    if (lookup.kind !== 'short') target.search = `?surface=${lookup.kind}`;
    headers.set('x-ogm-preview-code', lookup.code);
  }
  return { target, headers };
}

export async function fetchPreview(
  lookup: PreviewLookup,
  request: Request,
  url: URL,
  apiOrigin: string,
  edge?: EdgeCache,
): Promise<LinkPreview | undefined> {
  const key = await cacheKeyFor(lookup);
  const now = Date.now();
  const cached = memoryCache.get(key);
  if (cached && cached.until > now) return cached.value;
  if (cached) memoryCache.delete(key);

  const edgeHit = await readEdgeCache(edge, key);
  if (edgeHit) {
    remember(key, edgeHit, now);
    return edgeHit;
  }

  const { target, headers } = apiRequestFor(lookup, request, url, apiOrigin);
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      resolve(undefined);
    }, PREVIEW_TIMEOUT_MS);
  });
  const pending = (async (): Promise<LinkPreview | undefined> => {
    try {
      const response = await fetch(target, {
        method: 'GET',
        headers,
        redirect: 'manual',
        cache: 'no-store',
        signal: controller.signal,
      });
      if (response.status !== 200) {
        await response.body?.cancel();
        return undefined;
      }
      return parsePreview(await response.json());
    } catch {
      return undefined;
    }
  })();

  let preview: LinkPreview | undefined;
  try {
    preview = await Promise.race([pending, timedOut]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
  if (preview) {
    remember(key, preview, Date.now());
    writeEdgeCache(edge, key, preview);
  }
  return preview;
}

function metaTagsHtml(preview: LinkPreview, url: URL, hasCode: boolean): string {
  const title = escapeHtml(preview.kind === 'room' ? `Join ${preview.title}` : preview.title);
  const tags = ['<meta property="og:type" content="website" />', `<meta property="og:title" content="${title}" />`];
  if (!hasCode) {
    tags.push(`<meta property="og:url" content="${escapeHtml(`${url.origin}${url.pathname}`)}" />`);
  }
  if (preview.image) {
    const image = escapeHtml(preview.image);
    const imageType = escapeHtml(preview.imageType ?? 'image/jpeg');
    tags.push(
      `<meta property="og:image" content="${image}" />`,
      '<meta property="og:image:width" content="1200" />',
      '<meta property="og:image:height" content="630" />',
      `<meta property="og:image:type" content="${imageType}" />`,
      '<meta name="twitter:card" content="summary_large_image" />',
      `<meta name="twitter:title" content="${title}" />`,
      `<meta name="twitter:image" content="${image}" />`,
    );
  } else {
    tags.push('<meta name="twitter:card" content="summary" />', `<meta name="twitter:title" content="${title}" />`);
  }
  return tags.join('');
}

export function rewritePreviewResponse(
  base: Response,
  preview: LinkPreview,
  url: URL,
  hasCode: boolean,
  headOnly: boolean,
): Response {
  const displayTitle = escapeHtml(preview.kind === 'room' ? `Join ${preview.title}` : preview.title);
  const tags = metaTagsHtml(preview, url, hasCode);
  const headers = new Headers(base.headers);
  headers.delete('etag');
  headers.delete('content-length');
  if (hasCode) headers.set('cache-control', 'no-store');
  if (headOnly) {
    void base.body?.cancel();
    return new Response(null, { status: base.status, headers });
  }
  let inserted = false;
  const cleanBase = new Response(base.body, { status: base.status, headers });
  return new HTMLRewriter()
    .on('meta', {
      element(el) {
        const property = el.getAttribute('property');
        const name = el.getAttribute('name');
        if ((property && STRIP_PROPERTY.test(property)) || (name && STRIP_NAME.test(name))) el.remove();
      },
    })
    .on('link[rel="canonical"]', {
      element(el) {
        el.remove();
      },
    })
    .on('title', {
      element(el) {
        el.setInnerContent(displayTitle, { html: true });
        if (!inserted) {
          inserted = true;
          el.after(tags, { html: true });
        }
      },
    })
    .on('head', {
      element(el) {
        el.onEndTag((end) => {
          if (!inserted) {
            inserted = true;
            end.before(`<title>${displayTitle}</title>${tags}`, { html: true });
          }
        });
      },
    })
    .transform(cleanBase);
}
