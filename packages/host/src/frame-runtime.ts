import { createAssetClient } from './asset-client.js';
import { prepareAssetDocument, type PreparedAssetScript } from './asset-document.js';
import { createAssetFetch } from './asset-fetch.js';
import { createNativeModuleLoader } from './native-module-loader.js';
import { createModuleHooks, verifyIntegrity } from './module-source.js';
import { rewriteCssAssets } from './asset-css.js';
import { installAssetImages } from './asset-image.js';
import { installAssetScripts } from './asset-script.js';
import { installAssetXhr } from './asset-xhr.js';
import { installAssetMedia } from './asset-media.js';
import { installAssetWorkers } from './asset-worker.js';
import { installAssetHtml } from './asset-html.js';
import { installAssetReadyState } from './asset-ready-state.js';
import { installAssetStylesheets } from './asset-stylesheet.js';

const MAX_DOCUMENT_BYTES = 4 * 1024 * 1024;
const MAX_CLASSIC_BYTES = 16 * 1024 * 1024;
const MAX_CLASSIC_TOTAL_BYTES = 64 * 1024 * 1024;
const MAX_CLASSIC_SCRIPTS = 256;
const CLASSIC_LOAD_TIMEOUT_MS = 30_000;
const MAX_RESOURCE_BYTES = 64 * 1024 * 1024;
const MAX_RESOURCES = 2048;

async function waitForHostAfterClassics(appOrigin: string): Promise<void> {
  const origin = new URL(appOrigin);
  if (!['http:', 'https:'].includes(origin.protocol) || origin.origin !== appOrigin)
    throw new TypeError('invalid app origin');
  const challenge = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
  await new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      window.removeEventListener('message', receive);
    };
    const receive = (event: MessageEvent) => {
      if (
        !event.isTrusted ||
        event.source !== window.parent ||
        event.origin !== appOrigin ||
        event.data?.type !== 'ogm.asset.classics-ack' ||
        event.data?.challenge !== challenge
      )
        return;
      cleanup();
      resolve();
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error('host did not acknowledge frame readiness'));
    }, 10_000);
    window.addEventListener('message', receive);
    try {
      window.parent.postMessage({ type: 'ogm.asset.classics-ready', challenge }, appOrigin);
    } catch (error) {
      cleanup();
      reject(error);
    }
  });
}

/**
 * Bootstrap a frame that has an authenticated port and a response-header CSP
 * permitting nonce scripts/import maps and blob modules. The accepted document
 * subset is defined by prepareAssetDocument.
 * Classic scripts see the completed document rather than parser-time DOM.
 */
export async function startFrameRuntime(options: {
  port: MessagePort;
  gameId: string;
  buildId: string;
  rootUrl: string;
  nonce: string;
  appOrigin?: string;
}): Promise<{ dispose(): void }> {
  const client = createAssetClient(options.port);
  const revokeBlob = URL.revokeObjectURL.bind(URL);
  const blobs: string[] = [];
  const cssDisposers: (() => void)[] = [];
  const stylesheetCleanups: (() => void)[] = [];
  const pendingClassicScripts = new Set<() => void>();
  let loader: ReturnType<typeof createNativeModuleLoader> | undefined;
  let runtimeFetch: typeof fetch | undefined;
  let previousFetch: typeof fetch | undefined;
  let images: ReturnType<typeof installAssetImages> | undefined;
  let scripts: ReturnType<typeof installAssetScripts> | undefined;
  let xhr: ReturnType<typeof installAssetXhr> | undefined;
  let media: ReturnType<typeof installAssetMedia> | undefined;
  let workers: ReturnType<typeof installAssetWorkers> | undefined;
  let dynamicHtml: ReturnType<typeof installAssetHtml> | undefined;
  let readyState: ReturnType<typeof installAssetReadyState> | undefined;
  let dynamicStylesheets: ReturnType<typeof installAssetStylesheets> | undefined;
  let closed = false;
  const dispose = () => {
    if (closed) return;
    closed = true;
    const attempt = (cleanup: () => void) => {
      try {
        cleanup();
      } catch {
        // A game or an individual resource must not prevent other cleanup.
      }
    };
    attempt(() => loader?.dispose());
    attempt(() => media?.dispose());
    attempt(() => dynamicHtml?.dispose());
    attempt(() => dynamicStylesheets?.dispose());
    attempt(() => images?.dispose());
    attempt(() => scripts?.dispose());
    attempt(() => xhr?.dispose());
    attempt(() => workers?.dispose());
    attempt(() => readyState?.dispose());
    attempt(() => client.close());
    for (const cancel of pendingClassicScripts) attempt(cancel);
    for (const cleanupStylesheet of stylesheetCleanups) attempt(cleanupStylesheet);
    for (const disposeCss of cssDisposers) attempt(disposeCss);
    for (const blob of blobs) attempt(() => revokeBlob(blob));
    attempt(() => {
      if (runtimeFetch && previousFetch && globalThis.fetch === runtimeFetch) globalThis.fetch = previousFetch;
    });
  };
  try {
    if (!options.nonce) throw new TypeError('missing trusted script nonce');
    const root = new URL(options.rootUrl);
    const bootstrapQuery = new URLSearchParams(globalThis.location.search);
    const documentQuery = new URLSearchParams();
    if (bootstrapQuery.get('frameObserver') === '2') documentQuery.set('frameObserver', '2');
    if (bootstrapQuery.get('entryAudio') === 'hold') documentQuery.set('entryAudio', 'hold');
    const query = documentQuery.toString();
    const bytes = await client.read(`index.html${query ? `?${query}` : ''}`, MAX_DOCUMENT_BYTES);
    const html = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    const prepared = prepareAssetDocument(html, root.href);
    if (prepared.resources.length > MAX_RESOURCES) throw new Error('too many document resources');
    if (prepared.resources.some((resource) => resource.kind === 'modulepreload' && resource.integrity !== undefined))
      throw new Error('preload integrity is not supported');
    const classicScripts = prepared.scripts.filter((script) => script.kind === 'classic');
    if (classicScripts.length > MAX_CLASSIC_SCRIPTS) throw new Error('too many classic scripts');
    let classicBytes = 0;
    const staged = new DOMParser().parseFromString(prepared.markup, 'text/html');
    const markers = new Map<string, Comment>();
    const walker = staged.createTreeWalker(staged.documentElement, NodeFilter.SHOW_COMMENT);
    while (walker.nextNode()) {
      const marker = walker.currentNode as Comment;
      if (markers.has(marker.data)) throw new Error('duplicate script marker');
      markers.set(marker.data, marker);
    }
    if (prepared.scripts.some((script) => !markers.has(script.marker))) throw new Error('missing script marker');
    const resourceElements = new Map<string, Element>();
    for (const element of staged.querySelectorAll('[data-ogm-resource]')) {
      const marker = element.getAttribute('data-ogm-resource')!;
      if (resourceElements.has(marker)) throw new Error('duplicate resource marker');
      resourceElements.set(marker, element);
    }
    let resourceBytes = 0;
    let resourceRequests = 0;
    const pathFor = (address: string): string => {
      const url = new URL(address);
      if (url.origin !== root.origin || url.username || url.password || /%2f|%5c/iu.test(url.pathname))
        throw new Error('resource outside selected build');
      if (url.pathname.startsWith(root.pathname)) return url.pathname.slice(root.pathname.length);
      if (/^\/a\/[0-9a-f]{64}\.[a-z0-9]{1,12}$/u.test(url.pathname)) return url.pathname.slice(1);
      throw new Error('resource outside selected build');
    };
    const missingCssAsset = { bytes: new ArrayBuffer(0), contentType: 'application/octet-stream' };
    const readResource = async (address: string, kind: 'stylesheet' | 'asset', maximumBytes: number) => {
      if (++resourceRequests > MAX_RESOURCES) throw new Error('too many document resource requests');
      const remaining = MAX_RESOURCE_BYTES - resourceBytes;
      if (remaining <= 0) throw new Error('document resource byte limit exceeded');
      const result = await client.request(pathFor(address), {
        method: 'GET',
        maximumBytes: Math.min(remaining, maximumBytes),
      });
      // A missing font or image should fall back in CSS without preventing startup.
      if (kind === 'asset' && result.status === 404) return missingCssAsset;
      if (result.status !== 200) throw new Error('document resource unavailable');
      resourceBytes += result.body.byteLength;
      if (resourceBytes > MAX_RESOURCE_BYTES) throw new Error('document resource byte limit exceeded');
      return {
        bytes: result.body,
        contentType: result.headers['x-ogm-asset-content-type'] ?? 'application/octet-stream',
      };
    };
    const stylesheets: HTMLLinkElement[] = [];
    const mediaResources: { element: Element; attribute: string; src: string; kind: string }[] = [];
    for (const resource of prepared.resources) {
      if (resource.kind === 'modulepreload') {
        const marker = markers.get(resource.marker);
        if (!marker) throw new Error('missing preload marker');
        marker.remove();
      } else if (resource.kind === 'stylesheet') {
        const marker = markers.get(resource.marker);
        if (!marker) throw new Error('missing stylesheet marker');
        if (resource.type && resource.type.toLowerCase() !== 'text/css') throw new Error('unsupported stylesheet type');
        const css = await rewriteCssAssets(resource.src, {
          scope: root.href,
          allowDynamicWithCsp: true,
          maxBytes: MAX_RESOURCE_BYTES - resourceBytes,
          resolve: async (url, kind, maximumBytes) => {
            const asset = await readResource(url, kind, maximumBytes);
            if (kind === 'stylesheet' && !/^text\/css(?:\s*;|$)/iu.test(asset.contentType))
              throw new Error('invalid stylesheet content type');
            if (url === resource.src && resource.integrity !== undefined)
              await verifyIntegrity(asset.bytes, resource.integrity);
            return asset;
          },
        });
        cssDisposers.push(css.dispose);
        const link = staged.createElement('link');
        link.rel = 'stylesheet';
        link.href = css.url;
        if (resource.media !== undefined) link.media = resource.media;
        if (resource.type !== undefined) link.type = resource.type;
        if (resource.crossOrigin !== undefined) link.crossOrigin = resource.crossOrigin;
        marker.replaceWith(link);
        stylesheets.push(link);
      } else if (resource.kind === 'inline-style') {
        const element = resourceElements.get(resource.marker);
        if (!element || resource.css === undefined || !resource.inlineTarget)
          throw new Error('invalid inline style marker');
        const css = await rewriteCssAssets(new URL('__inline__.css', root).href, {
          scope: root.href,
          allowDynamicWithCsp: true,
          maxBytes: MAX_RESOURCE_BYTES - resourceBytes,
          inline: { source: resource.css, declarations: resource.inlineTarget === 'attribute' },
          resolve: readResource,
        });
        cssDisposers.push(css.dispose);
        if (resource.inlineTarget === 'attribute') element.setAttribute('style', css.text);
        else {
          if (element.tagName !== 'STYLE') throw new Error('invalid inline style element');
          element.textContent = css.text;
        }
      } else {
        const element = resourceElements.get(resource.marker);
        const validTag =
          resource.kind === 'image'
            ? element?.tagName === 'IMG'
            : resource.kind === 'poster'
              ? element?.tagName === 'VIDEO'
              : ['VIDEO', 'AUDIO', 'SOURCE'].includes(element?.tagName ?? '');
        if (!element || !validTag || !resource.attribute) throw new Error('invalid media marker');
        mediaResources.push({ element, attribute: resource.attribute, src: resource.src, kind: resource.kind });
      }
    }
    for (const element of resourceElements.values()) element.removeAttribute('data-ogm-resource');
    const integrity: Record<string, string> = Object.create(null) as Record<string, string>;
    for (const script of prepared.scripts) {
      if (script.kind === 'module' && script.src && script.integrity) {
        const prior = integrity[script.src];
        if (prior && prior !== script.integrity) throw new Error('conflicting module integrity');
        integrity[script.src] = script.integrity;
      }
    }
    const hooks = createModuleHooks(root.href, client);
    loader = createNativeModuleLoader({
      hooks,
      nonce: options.nonce,
      integrity,
      resolve(id, parent) {
        if (!/^(?:\.\.?\/|\/|https?:)/u.test(id)) throw new Error('bare module specifier unsupported');
        return new URL(id, parent).href;
      },
    });
    previousFetch = globalThis.fetch;
    const progressCallbacks = new WeakMap<AbortSignal, () => void>();
    runtimeFetch = createAssetFetch(
      root.href,
      options.gameId,
      options.buildId,
      client,
      previousFetch,
      progressCallbacks,
    );
    globalThis.fetch = runtimeFetch;
    xhr = installAssetXhr(root.href, runtimeFetch, {}, progressCallbacks);
    images = installAssetImages(root.href, options.gameId, options.buildId, client);
    let dynamicBytes = 0;
    const dynamicStyles = new Map<string, { references: number; result: Promise<{ text: string; dispose(): void }> }>();
    const createDynamicStyle = async (
      address: string,
      inline?: { source: string; declarations: boolean },
      integrity?: string,
      signal?: AbortSignal,
    ) => {
      let retained = 0;
      try {
        const css = await rewriteCssAssets(address, {
          scope: root.href,
          allowDynamicWithCsp: true,
          maxBytes: MAX_RESOURCE_BYTES,
          inline,
          resolve: async (url, kind, maximumBytes) => {
            const remaining = MAX_RESOURCE_BYTES - dynamicBytes;
            if (remaining <= 0) throw new Error('dynamic CSS byte limit exceeded');
            const result = await client.request(pathFor(url), {
              method: 'GET',
              maximumBytes: Math.min(remaining, maximumBytes),
              ...(signal ? { signal } : {}),
            });
            if (kind === 'asset' && result.status === 404) return missingCssAsset;
            if (result.status !== 200 || dynamicBytes + result.body.byteLength > MAX_RESOURCE_BYTES)
              throw new Error('dynamic CSS resource unavailable');
            dynamicBytes += result.body.byteLength;
            retained += result.body.byteLength;
            const contentType = result.headers['x-ogm-asset-content-type'] ?? 'application/octet-stream';
            if (kind === 'stylesheet' && !/^text\/css(?:\s*;|$)/iu.test(contentType))
              throw new Error('invalid stylesheet content type');
            if (url === address && integrity) await verifyIntegrity(result.body, integrity);
            return { bytes: result.body, contentType };
          },
        });
        let disposed = false;
        return {
          ...css,
          dispose() {
            if (disposed) return;
            disposed = true;
            dynamicBytes -= retained;
            css.dispose();
          },
        };
      } catch (error) {
        dynamicBytes -= retained;
        throw error;
      }
    };
    dynamicStylesheets = installAssetStylesheets((url, integrity, signal) =>
      createDynamicStyle(url, undefined, integrity, signal),
    );
    const inlineStyleUrl = new URL('__inline__.css', root).href;
    dynamicHtml = installAssetHtml(async (source, declarations) => {
      const key = `${declarations ? 'declarations' : 'stylesheet'}:${source}`;
      let entry = dynamicStyles.get(key);
      if (!entry) {
        if (dynamicStyles.size >= 2048) throw new Error('too many dynamic styles');
        entry = { references: 0, result: createDynamicStyle(inlineStyleUrl, { source, declarations }) };
        dynamicStyles.set(key, entry);
      }
      entry.references += 1;
      let shared: { text: string; dispose(): void };
      try {
        shared = await entry.result;
      } catch (error) {
        entry.references -= 1;
        if (!entry.references) dynamicStyles.delete(key);
        throw error;
      }
      let released = false;
      return {
        text: shared.text,
        dispose() {
          if (released) return;
          released = true;
          entry.references -= 1;
          if (!entry.references) {
            dynamicStyles.delete(key);
            shared.dispose();
          }
        },
      };
    });
    media = installAssetMedia(root.href, options.gameId, options.buildId, client);
    const eagerImages: Promise<void>[] = [];
    for (const resource of mediaResources) {
      resource.element.setAttribute(resource.attribute, resource.src);
      if (
        resource.kind === 'image' &&
        resource.element instanceof HTMLImageElement &&
        resource.element.getAttribute('loading')?.toLowerCase() !== 'lazy'
      )
        eagerImages.push(resource.element.decode().catch(() => undefined));
    }
    scripts = installAssetScripts(root.href, client);
    if (typeof globalThis.Worker === 'function') workers = installAssetWorkers(root.href, client);
    const stylesheetLoads = stylesheets.map(
      (link) =>
        new Promise<void>((resolve, reject) => {
          const cleanup = () => {
            clearTimeout(timer);
            link.onload = null;
            link.onerror = null;
          };
          const timer = setTimeout(() => {
            cleanup();
            reject(new Error('stylesheet timed out'));
          }, CLASSIC_LOAD_TIMEOUT_MS);
          stylesheetCleanups.push(cleanup);
          link.onload = () => {
            cleanup();
            resolve();
          };
          link.onerror = () => {
            cleanup();
            reject(new Error('stylesheet failed'));
          };
        }),
    );
    readyState = installAssetReadyState(document);
    document.replaceChild(document.adoptNode(staged.documentElement), document.documentElement);
    await Promise.all(stylesheetLoads);

    const executeClassic = async (entry: PreparedAssetScript): Promise<void> => {
      const marker = markers.get(entry.marker)!;
      if (closed || !marker.isConnected) throw new Error('script marker removed');
      const script = document.createElement('script');
      script.nonce = options.nonce;
      if (entry.src === undefined) {
        script.textContent = entry.source ?? '';
        classicBytes += new TextEncoder().encode(script.textContent).byteLength;
        if (classicBytes > MAX_CLASSIC_TOTAL_BYTES) throw new Error('classic script byte limit exceeded');
        marker.replaceWith(script);
        return;
      }
      const url = new URL(entry.src);
      const path = pathFor(url.href);
      const remaining = MAX_CLASSIC_TOTAL_BYTES - classicBytes;
      if (remaining <= 0) throw new Error('classic script byte limit exceeded');
      const limit = Math.min(MAX_CLASSIC_BYTES, remaining);
      const source = await client.read(path, limit);
      if (closed) throw new Error('frame closed');
      if (source.byteLength > limit) throw new Error('classic script byte limit exceeded');
      classicBytes += source.byteLength;
      await verifyIntegrity(source, entry.integrity ?? '');
      if (closed || !marker.isConnected) throw new Error('script marker removed');
      const blob = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
      blobs.push(blob);
      script.src = blob;
      scripts!.remember(script, entry.src);
      script.async = entry.timing === 'async';
      script.defer = entry.timing === 'defer';
      await new Promise<void>((resolve, reject) => {
        const cleanup = () => {
          clearTimeout(timer);
          pendingClassicScripts.delete(cancel);
          script.onload = null;
          script.onerror = null;
        };
        const fail = (error: unknown) => {
          cleanup();
          reject(error);
        };
        const cancel = () => fail(new Error('frame closed'));
        const timer = setTimeout(() => fail(new Error('classic script timed out')), CLASSIC_LOAD_TIMEOUT_MS);
        script.onload = () => {
          cleanup();
          resolve();
        };
        script.onerror = () => fail(new Error('classic script failed'));
        pendingClassicScripts.add(cancel);
        try {
          marker.replaceWith(script);
        } catch (error) {
          fail(error);
        }
      });
    };
    const executeModule = async (entry: PreparedAssetScript): Promise<void> => {
      const marker = markers.get(entry.marker)!;
      if (!marker.isConnected) throw new Error('script marker removed');
      const scriptOptions = entry.timing === 'async' ? { async: true } : undefined;
      if (entry.src === undefined)
        await loader!.executeInline(entry.source ?? '', globalThis.location.href, scriptOptions);
      else await loader!.execute(entry.src, scriptOptions);
      marker.remove();
    };
    const executeAsyncClassics = async () => {
      // Keep reads sequential so the per-request limit always reflects the remaining classic byte budget.
      for (const entry of classicScripts) {
        if (entry.timing === 'async') await executeClassic(entry).catch(() => markers.get(entry.marker)?.remove());
      }
    };
    for (const entry of classicScripts) if (!entry.timing) await executeClassic(entry);
    if (options.appOrigin) await waitForHostAfterClassics(options.appOrigin);
    readyState.interactive();
    let remainingDeferredClassics = classicScripts.filter((script) => script.timing === 'defer').length;
    let asyncClassics = remainingDeferredClassics === 0 ? executeAsyncClassics() : undefined;
    for (const entry of prepared.scripts) {
      if (entry.timing === 'async') continue;
      if (entry.kind === 'module') await executeModule(entry);
      else if (entry.timing === 'defer') {
        await executeClassic(entry);
        if (--remainingDeferredClassics === 0) asyncClassics = executeAsyncClassics();
      }
    }
    // The module loader serializes graph preparation. Start optional graphs after ordered startup so a slow
    // async entry cannot stall an ordered module or DOMContentLoaded.
    const asyncModules = prepared.scripts
      .filter((entry) => entry.kind === 'module' && entry.timing === 'async')
      .map((entry) => executeModule(entry).catch(() => markers.get(entry.marker)?.remove()));
    document.dispatchEvent(new Event('DOMContentLoaded', { bubbles: true }));
    await Promise.all([asyncClassics, ...asyncModules, ...eagerImages]);
    readyState.complete();
    window.dispatchEvent(new Event('load'));
    return { dispose };
  } catch (error) {
    dispose();
    throw error;
  }
}
