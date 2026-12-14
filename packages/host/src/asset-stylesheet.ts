import type { RewrittenCss } from './asset-css.js';

const MAX_STYLESHEETS = 256;

/** Load script-created stylesheets through the same authenticated rewrite as the initial document. */
export function installAssetStylesheets(
  rewrite: (url: string, integrity: string, signal: AbortSignal) => Promise<RewrittenCss>,
): { dispose(): void } {
  const proto = HTMLLinkElement.prototype;
  const href = Object.getOwnPropertyDescriptor(proto, 'href');
  const rel = Object.getOwnPropertyDescriptor(proto, 'rel');
  if (!href?.get || !href.set || !rel?.get || !rel.set) throw new Error('stylesheet properties unavailable');
  const oldSet = Object.getOwnPropertyDescriptor(proto, 'setAttribute');
  const oldRemove = Object.getOwnPropertyDescriptor(proto, 'removeAttribute');
  const setAttribute = proto.setAttribute;
  const removeAttribute = proto.removeAttribute;
  const pending = new Set<AbortController>();
  // An installed blob may have been cloned. Keep it usable until the frame goes away.
  const installed = new Set<RewrittenCss>();
  const sources = new WeakMap<HTMLLinkElement, { value: string; request: AbortController }>();
  const isStylesheet = (value: string) => /(?:^|\s)stylesheet(?:\s|$)/iu.test(value);
  let disposed = false;

  const clear = (link: HTMLLinkElement) => {
    const source = sources.get(link);
    if (!source) return;
    sources.delete(link);
    source.request.abort();
  };
  const assign = (link: HTMLLinkElement, value: string) => {
    clear(link);
    // A preload hint would fetch the file directly. Its consumer loads it through the transport.
    if (/(?:^|\s)(?:modulepreload|preload|prefetch)(?:\s|$)/iu.test(link.rel) && !/^(?:blob|data):/iu.test(value)) {
      removeAttribute.call(link, 'href');
      // Keep the address: a page may turn the hint into a stylesheet once it "loads".
      const hint = { value, request: new AbortController() };
      sources.set(link, hint);
      queueMicrotask(() => {
        if (!disposed && sources.get(link) === hint) link.dispatchEvent(new Event('load'));
      });
      return;
    }
    if (!isStylesheet(link.rel) || !value || /^(?:blob|data):/iu.test(value)) {
      href.set!.call(link, value);
      return;
    }
    removeAttribute.call(link, 'href');
    const request = new AbortController();
    const source = { value, request };
    sources.set(link, source);
    const current = () => !disposed && sources.get(link) === source;
    const reject = () => {
      if (current()) link.dispatchEvent(new Event('error'));
    };
    if (pending.size + installed.size >= MAX_STYLESHEETS) {
      queueMicrotask(reject);
      return;
    }
    pending.add(request);
    void Promise.resolve()
      .then(() => {
        if (request.signal.aborted) throw request.signal.reason;
        return rewrite(new URL(value, link.baseURI).href, link.getAttribute('integrity') ?? '', request.signal);
      })
      .then((css) => {
        if (!current()) return css.dispose();
        // The authenticated rewrite already checked the original stylesheet's integrity.
        try {
          removeAttribute.call(link, 'integrity');
          href.set!.call(link, css.url);
          installed.add(css);
        } catch (error) {
          css.dispose();
          throw error;
        }
      })
      .catch(reject)
      .finally(() => pending.delete(request));
  };
  const setRel = (link: HTMLLinkElement, value: string) => {
    const wasStylesheet = isStylesheet(link.rel);
    const willBeStylesheet = isStylesheet(value);
    if (wasStylesheet === willBeStylesheet) return rel.set!.call(link, value);
    const original = sources.get(link)?.value ?? link.getAttribute('href');
    if (original !== null) removeAttribute.call(link, 'href');
    rel.set!.call(link, value);
    if (original !== null) assign(link, original);
  };
  const getHref = function (this: HTMLLinkElement): string {
    const source = sources.get(this);
    if (source) {
      try {
        return new URL(source.value, this.baseURI).href;
      } catch {
        return source.value;
      }
    }
    return href.get!.call(this) as string;
  };
  const setHref = function (this: HTMLLinkElement, value: unknown) {
    assign(this, `${value as string}`);
  };
  const setRelProperty = function (this: HTMLLinkElement, value: unknown) {
    setRel(this, `${value as string}`);
  };
  const set = function (this: HTMLLinkElement, name: string, value: string) {
    const key = `${name}`.toLowerCase();
    if (key === 'href') return setHref.call(this, value);
    if (key === 'rel') return setRelProperty.call(this, value);
    return setAttribute.call(this, name, value);
  };
  const remove = function (this: HTMLLinkElement, name: string) {
    const key = `${name}`.toLowerCase();
    if (key === 'href') clear(this);
    if (key === 'rel') setRel(this, '');
    return removeAttribute.call(this, name);
  };
  Object.defineProperty(proto, 'href', { ...href, get: getHref, set: setHref });
  Object.defineProperty(proto, 'rel', { ...rel, set: setRelProperty });
  Object.defineProperty(proto, 'setAttribute', { configurable: true, writable: true, value: set });
  Object.defineProperty(proto, 'removeAttribute', { configurable: true, writable: true, value: remove });
  return {
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const request of pending) request.abort();
      pending.clear();
      for (const css of installed) css.dispose();
      installed.clear();
      if (Object.getOwnPropertyDescriptor(proto, 'href')?.set === setHref) Object.defineProperty(proto, 'href', href);
      if (Object.getOwnPropertyDescriptor(proto, 'rel')?.set === setRelProperty)
        Object.defineProperty(proto, 'rel', rel);
      if (proto.setAttribute === set) {
        if (oldSet) Object.defineProperty(proto, 'setAttribute', oldSet);
        else Reflect.deleteProperty(proto, 'setAttribute');
      }
      if (proto.removeAttribute === remove) {
        if (oldRemove) Object.defineProperty(proto, 'removeAttribute', oldRemove);
        else Reflect.deleteProperty(proto, 'removeAttribute');
      }
    },
  };
}
