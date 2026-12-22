import type { AssetRequestOptions, AssetResult } from './asset-client.js';

type Reader = { request(path: string, options: AssetRequestOptions): Promise<AssetResult> };
type Asset = {
  placeholder: string;
  url?: string;
  failed?: boolean;
  bytes: Promise<ArrayBuffer>;
  holders: Set<Element>;
};
const MAX_ASSET_BYTES = 16 * 1024 * 1024;
const MAX_TOTAL_BYTES = 64 * 1024 * 1024;
const MAX_ASSETS = 512;
const CSS_URL = /url\(\s*(?:"([^"\\\n]*)"|'([^'\\\n]*)'|([^\s"'()\\]+))\s*\)/giu;
/** CSS function names ignore case. */
const namesUrl = (value: string) => /url\(/iu.test(value);

type Store = ReturnType<typeof createStore>;

/** Blob URLs for the build files that game-written CSS names, each fetched once. */
function createStore(rootUrl: string, client: Reader) {
  const root = new URL(rootUrl);
  const request = client.request.bind(client);
  const createUrl = URL.createObjectURL.bind(URL);
  const revokeUrl = URL.revokeObjectURL.bind(URL);
  const controller = new AbortController();
  const assets = new Map<string, Asset>();
  const placeholders = new Map<string, Asset>();
  const created: string[] = [];
  let totalBytes = 0;
  let disposed = false;

  const pathFor = (reference: string): string | undefined => {
    if (!reference || /^(?:#|data:|blob:)/iu.test(reference)) return undefined;
    let url: URL;
    try {
      url = new URL(reference, document.baseURI);
    } catch {
      return undefined;
    }
    if (url.origin !== root.origin || url.username || url.password || /%2f|%5c/iu.test(url.pathname)) return undefined;
    if (url.pathname.startsWith(root.pathname)) return url.pathname.slice(root.pathname.length) || undefined;
    return /^\/a\/[0-9a-f]{64}\.[a-z0-9]{1,12}$/u.test(url.pathname) ? url.pathname.slice(1) : undefined;
  };
  const objectUrl = (parts: BlobPart[], type?: string) => {
    const url = createUrl(new Blob(parts, type ? { type } : {}));
    created.push(url);
    return url;
  };
  const load = (path: string): Asset => {
    const known = assets.get(path);
    if (known) return known;
    if (assets.size >= MAX_ASSETS) throw new Error('CSS asset limit exceeded');
    let type = '';
    const bytes = request(path, { method: 'GET', maximumBytes: MAX_ASSET_BYTES, signal: controller.signal }).then(
      (result) => {
        totalBytes += result.body.byteLength;
        if (disposed || result.status !== 200 || totalBytes > MAX_TOTAL_BYTES) throw new Error('CSS asset unavailable');
        type = result.headers['x-ogm-asset-content-type'] ?? 'application/octet-stream';
        return result.body;
      },
    );
    const asset: Asset = { placeholder: objectUrl([]), bytes, holders: new Set() };
    assets.set(path, asset);
    placeholders.set(asset.placeholder, asset);
    void bytes.then(
      (body) => {
        if (disposed) return;
        asset.url = objectUrl([body], type);
        for (const element of asset.holders) apply(element);
        asset.holders.clear();
      },
      // A missing file leaves the empty placeholder, so CSS falls back as it would for a 404.
      () => {
        asset.failed = true;
        asset.holders.clear();
      },
    );
    return asset;
  };
  /** Never throws: past the limits a reference stays as written and the frame CSP blocks it. */
  const rewrite = (css: string, holder?: Element): string =>
    css.replace(CSS_URL, (match, double?: string, single?: string, bare?: string) => {
      const [reference = '', fragment] = (double ?? single ?? bare ?? '').split(/(?=#)/u);
      let asset = placeholders.get(reference);
      const path = asset ? undefined : pathFor(reference);
      try {
        if (path) asset = load(path);
      } catch {
        return match;
      }
      if (!asset) return match;
      if (!asset.url && !asset.failed && holder) asset.holders.add(holder);
      return `url("${asset.url ?? asset.placeholder}${fragment ?? ''}")`;
    });
  const apply = (element: Element): void => {
    const style = element.getAttribute('style');
    if (style && namesUrl(style)) {
      const next = rewrite(style, element);
      if (next !== style) element.setAttribute('style', next);
    }
    if (element.localName !== 'style') return;
    // Edit the text nodes in place: a game may hold one and keep updating it.
    for (const node of element.childNodes) {
      if (!(node instanceof Text) || !namesUrl(node.data)) continue;
      const next = rewrite(node.data, element);
      if (next !== node.data) node.data = next;
    }
  };
  const dispose = () => {
    disposed = true;
    controller.abort();
    for (const url of created) revokeUrl(url);
  };
  return { pathFor, objectUrl, load, rewrite, apply, dispose };
}

/** Records arrive before the next rendering step, so the browser has not yet requested a written URL. */
function observeStyles({ apply }: Store): () => void {
  const observer = new MutationObserver((records) => {
    for (const record of records) {
      if (record.target instanceof Element) apply(record.target);
      if (record.target.parentElement?.localName === 'style') apply(record.target.parentElement);
      for (const node of record.addedNodes) {
        if (!(node instanceof Element)) continue;
        apply(node);
        node.querySelectorAll('style, [style*="url(" i]').forEach(apply);
      }
    }
  });
  observer.observe(document, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: ['style'],
  });
  return () => observer.disconnect();
}

/** A game may force layout right after setting a property, before the observer runs. */
function patchSetProperty({ rewrite }: Store): () => void {
  const proto = CSSStyleDeclaration.prototype;
  const setProperty = proto.setProperty;
  const patched = function (this: CSSStyleDeclaration, name: string, value: string | null, priority?: string) {
    const next = typeof value === 'string' && namesUrl(value) ? rewrite(value) : value;
    return setProperty.call(this, name, next, priority);
  };
  proto.setProperty = patched;
  return () => {
    if (proto.setProperty === patched) proto.setProperty = setProperty;
  };
}

/**
 * `style.backgroundImage = …` has no prototype setter to patch in every engine, so rewrite it through the
 * declaration that `element.style` hands out.
 */
function patchStyle({ rewrite }: Store): () => void {
  const descriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'style');
  if (!descriptor?.get) return () => undefined;
  const read = descriptor.get;
  const proxies = new WeakMap<CSSStyleDeclaration, CSSStyleDeclaration>();
  const handler: ProxyHandler<CSSStyleDeclaration> = {
    get(target, key) {
      const value: unknown = Reflect.get(target, key, target);
      return typeof value === 'function' && key !== 'constructor' ? (value.bind(target) as unknown) : value;
    },
    set(target, key, value: unknown) {
      const next = typeof value === 'string' && namesUrl(value) ? rewrite(value) : value;
      return Reflect.set(target, key, next, target);
    },
  };
  const get = function (this: HTMLElement) {
    const style = read.call(this) as CSSStyleDeclaration;
    let proxy = proxies.get(style);
    if (!proxy) proxies.set(style, (proxy = new Proxy(style, handler)));
    return proxy;
  };
  Object.defineProperty(HTMLElement.prototype, 'style', { ...descriptor, get });
  return () => {
    if (Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'style')?.get === get)
      Object.defineProperty(HTMLElement.prototype, 'style', descriptor);
  };
}

/** FontFace takes its URL at construction, before the bytes arrive, so `load` returns a face built from them. */
function patchFontFace({ pathFor, objectUrl, load }: Store): () => void {
  const NativeFontFace = globalThis.FontFace;
  if (typeof NativeFontFace !== 'function') return () => undefined;
  const fonts = document.fonts;
  const loaded = new WeakMap<FontFace, FontFace>();
  const unloaded = new WeakSet<FontFace>();
  const nativeAdd = fonts?.add;
  const PatchedFontFace = class extends NativeFontFace {
    constructor(family: string, source: string | BufferSource, descriptors?: FontFaceDescriptors) {
      const match = typeof source === 'string' ? new RegExp(CSS_URL.source, 'iu').exec(source) : null;
      const path = match ? pathFor(match[1] ?? match[2] ?? match[3] ?? '') : undefined;
      super(family, path ? `url("${objectUrl([])}")` : source, descriptors);
      if (!path) return;
      let pending: Promise<FontFace> | undefined;
      let settle: (face: FontFace) => void;
      let fail: (error: unknown) => void;
      const ready = new Promise<FontFace>((resolve, reject) => {
        settle = resolve;
        fail = reject;
      });
      // A page that only calls `load` must not also get an unhandled rejection from `loaded`.
      ready.catch(() => undefined);
      Object.defineProperty(this, 'loaded', { get: () => ready });
      this.load = () =>
        (pending ??= Promise.resolve()
          .then(() => load(path).bytes)
          .then(async (bytes) => {
            const face = await new NativeFontFace(family, bytes.slice(0), descriptors).load();
            loaded.set(this, face);
            if (fonts?.delete(this)) nativeAdd!.call(fonts, face);
            settle(face);
            return face;
          })
          .catch((error: unknown) => {
            fail(error);
            throw error;
          }));
      unloaded.add(this);
    }
  };
  globalThis.FontFace = PatchedFontFace;
  if (nativeAdd)
    fonts.add = function (face: FontFace) {
      const real = loaded.get(face);
      const added = nativeAdd.call(this, real ?? face);
      // A page may add a face and leave the browser to load it, which would only load the placeholder.
      if (!real && unloaded.has(face)) void face.load().catch(() => undefined);
      return added;
    };
  return () => {
    if (globalThis.FontFace === PatchedFontFace) globalThis.FontFace = NativeFontFace;
    if (nativeAdd) fonts.add = nativeAdd;
  };
}

/**
 * Game code also names build files in CSS it writes itself (`style` attributes, `<style>` text and `FontFace`).
 * Swap each for an empty blob at once, so nothing loads directly, then for the brokered bytes.
 */
export function installAssetCssValues(rootUrl: string, client: Reader): { dispose(): void } {
  const store = createStore(rootUrl, client);
  const restores = [observeStyles(store), patchSetProperty(store), patchStyle(store), patchFontFace(store)];
  let disposed = false;
  return {
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const restore of restores) restore();
      store.dispose();
    },
  };
}
