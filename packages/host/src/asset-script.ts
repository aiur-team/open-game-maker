import type { AssetRequestOptions, AssetResult } from './asset-client.js';
import { verifyIntegrity } from './module-source.js';

type Reader = { request(path: string, options: AssetRequestOptions): Promise<AssetResult> };
const MAX_SCRIPT_BYTES = 16 * 1024 * 1024;
const MAX_SCRIPTS = 256;
const MAX_TOTAL_BYTES = 64 * 1024 * 1024;

/** Fetch dynamically assigned classic scripts over the authenticated frame channel. */
export function installAssetScripts(
  rootUrl: string,
  client: Reader,
  limits: { maxRetainedBytes?: number; requireIntegrity?: boolean } = {},
): { remember(script: HTMLScriptElement, url: string): void; dispose(): void } {
  const root = new URL(rootUrl);
  if (!['http:', 'https:'].includes(root.protocol) || !root.pathname.endsWith('/') || root.search || root.hash)
    throw new TypeError('invalid script root');
  const maxRetainedBytes = limits.maxRetainedBytes ?? MAX_TOTAL_BYTES;
  if (!Number.isSafeInteger(maxRetainedBytes) || maxRetainedBytes < 1 || maxRetainedBytes > MAX_TOTAL_BYTES)
    throw new TypeError('invalid script byte limit');
  const proto = HTMLScriptElement.prototype;
  const src = Object.getOwnPropertyDescriptor(proto, 'src');
  if (!src?.get || !src.set) throw new Error('script src unavailable');
  const ownSet = Object.getOwnPropertyDescriptor(proto, 'setAttribute');
  const ownRemove = Object.getOwnPropertyDescriptor(proto, 'removeAttribute');
  const setAttribute = Element.prototype.setAttribute;
  const removeAttribute = Element.prototype.removeAttribute;
  const dispatch = EventTarget.prototype.dispatchEvent;
  const createUrl = URL.createObjectURL.bind(URL);
  const revokeUrl = URL.revokeObjectURL.bind(URL);
  const request = client.request.bind(client);
  const ScriptBlob = Blob;
  const ScriptEvent = Event;
  const addEvent = EventTarget.prototype.addEventListener;
  const removeEvent = EventTarget.prototype.removeEventListener;
  type Entry = {
    script: HTMLScriptElement;
    controller: AbortController;
    blob?: string;
    original: string;
    bytes: number;
    registered: boolean;
    ordered: boolean;
    installed: boolean;
    finish: () => void;
  };
  const states = new WeakMap<HTMLScriptElement, Entry>();
  const logicalUrls = new WeakMap<HTMLScriptElement, string>();
  const entries = new Set<Entry>();
  const ordered: Entry[] = [];
  let totalBytes = 0;
  let disposed = false;
  const pump = () => {
    if (disposed) return;
    while (ordered.length && ordered[0]!.blob) {
      const entry = ordered.shift()!;
      if (states.get(entry.script) !== entry || !entry.script.isConnected) continue;
      if (entry.script.type.toLowerCase() === 'module') {
        fail(entry);
        continue;
      }
      entry.installed = true;
      src.set!.call(entry.script, entry.blob!);
    }
  };
  const release = (script: HTMLScriptElement) => {
    const entry = states.get(script);
    if (!entry) return;
    states.delete(script);
    entries.delete(entry);
    const queued = ordered.indexOf(entry);
    if (queued >= 0) ordered.splice(queued, 1);
    removeEvent.call(script, 'load', entry.finish);
    removeEvent.call(script, 'error', entry.finish);
    entry.controller.abort();
    if (entry.blob) revokeUrl(entry.blob);
    totalBytes -= entry.bytes;
    pump();
  };
  const install = (entry: Entry) => {
    if (disposed || !entry.registered || !entry.blob || entry.installed || states.get(entry.script) !== entry) return;
    if (entry.ordered) return pump();
    if (!entry.script.isConnected) return;
    if (entry.script.type.toLowerCase() === 'module') return fail(entry);
    entry.installed = true;
    src.set!.call(entry.script, entry.blob);
  };
  const register = (script: HTMLScriptElement) => {
    const entry = states.get(script);
    if (!entry || entry.registered || !script.isConnected) return;
    entry.registered = true;
    entry.ordered = !script.async;
    if (entry.ordered) ordered.push(entry);
    install(entry);
  };
  const fail = (entry: Entry) => {
    if (disposed || states.get(entry.script) !== entry) return;
    release(entry.script);
    dispatch.call(entry.script, new ScriptEvent('error'));
  };
  const handleMutations = (records: MutationRecord[]) => {
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (node instanceof HTMLScriptElement) register(node);
        else if (node instanceof Element) node.querySelectorAll('script').forEach(register);
      }
      for (const node of record.removedNodes) {
        const removed = (script: HTMLScriptElement) => {
          if (!script.isConnected) release(script);
        };
        if (node instanceof HTMLScriptElement) removed(node);
        else if (node instanceof Element) node.querySelectorAll('script').forEach(removed);
      }
    }
  };
  const observer = new MutationObserver(handleMutations);
  observer.observe(document, { childList: true, subtree: true });
  const assign = (script: HTMLScriptElement, input: unknown) => {
    const value = `${input as string}`;
    // A script inserted earlier in this task must enter the ordered queue before this assignment.
    handleMutations(observer.takeRecords());
    release(script);
    logicalUrls.delete(script);
    removeAttribute.call(script, 'src');
    if (!value || /^(?:data|blob):/iu.test(value)) {
      src.set!.call(script, value);
      return;
    }
    if (entries.size >= MAX_SCRIPTS) throw new Error('script limit exceeded');
    const entry: Entry = {
      script,
      controller: new AbortController(),
      original: new URL(value, root).href,
      bytes: 0,
      registered: false,
      ordered: false,
      installed: false,
      finish: () => {
        if (states.get(script) === entry) release(script);
      },
    };
    logicalUrls.set(script, entry.original);
    states.set(script, entry);
    entries.add(entry);
    addEvent.call(script, 'load', entry.finish);
    addEvent.call(script, 'error', entry.finish);
    register(script);
    void (async () => {
      const url = new URL(value, root);
      if (
        url.origin !== root.origin ||
        url.username ||
        url.password ||
        !url.pathname.startsWith(root.pathname) ||
        /%2f|%5c/iu.test(url.pathname) ||
        url.search ||
        script.type.toLowerCase() === 'module'
      )
        throw new Error('unsupported script URL');
      const path = url.pathname.slice(root.pathname.length);
      if (!path || path.split('/').some((part) => !part || part === '.' || part === '..'))
        throw new Error('invalid script path');
      const result = await request(path, {
        method: 'GET',
        maximumBytes: MAX_SCRIPT_BYTES,
        signal: entry.controller.signal,
      });
      if (
        result.status !== 200 ||
        result.body.byteLength > MAX_SCRIPT_BYTES ||
        totalBytes + result.body.byteLength > maxRetainedBytes
      )
        throw new Error('script unavailable');
      if (disposed || states.get(script) !== entry) return;
      entry.bytes = result.body.byteLength;
      totalBytes += entry.bytes;
      await verifyIntegrity(result.body, script.integrity, limits.requireIntegrity);
      if (disposed || states.get(script) !== entry) return;
      entry.original = url.href;
      entry.blob = createUrl(new ScriptBlob([result.body], { type: 'text/javascript' }));
      // The fetched bytes have already been checked; blob URLs have a different URL for SRI.
      removeAttribute.call(script, 'integrity');
      install(entry);
    })().catch(() => fail(entry));
  };
  const property: PropertyDescriptor = {
    ...src,
    get(this: HTMLScriptElement) {
      return states.get(this)?.original ?? logicalUrls.get(this) ?? src.get!.call(this);
    },
    set(this: HTMLScriptElement, value: unknown) {
      assign(this, value);
    },
  };
  const patchedSet = function (this: HTMLScriptElement, name: string, value: string) {
    if (`${name}`.toLowerCase() === 'src') return assign(this, value);
    return setAttribute.call(this, name, value);
  };
  const patchedRemove = function (this: HTMLScriptElement, name: string) {
    if (`${name}`.toLowerCase() === 'src') {
      release(this);
      logicalUrls.delete(this);
    }
    return removeAttribute.call(this, name);
  };
  Object.defineProperty(proto, 'src', property);
  Object.defineProperty(proto, 'setAttribute', { configurable: true, writable: true, value: patchedSet });
  Object.defineProperty(proto, 'removeAttribute', { configurable: true, writable: true, value: patchedRemove });
  return {
    remember(script, url) {
      logicalUrls.set(script, url);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      observer.disconnect();
      for (const entry of [...entries]) release(entry.script);
      if (Object.getOwnPropertyDescriptor(proto, 'src')?.set === property.set) Object.defineProperty(proto, 'src', src);
      if (proto.setAttribute === patchedSet) {
        if (ownSet) Object.defineProperty(proto, 'setAttribute', ownSet);
        else delete (proto as Partial<HTMLScriptElement>).setAttribute;
      }
      if (proto.removeAttribute === patchedRemove) {
        if (ownRemove) Object.defineProperty(proto, 'removeAttribute', ownRemove);
        else delete (proto as Partial<HTMLScriptElement>).removeAttribute;
      }
    },
  };
}
