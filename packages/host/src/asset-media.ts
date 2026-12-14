import type { AssetRequestOptions, AssetResult } from './asset-client.js';

type Reader = { request(path: string, options: AssetRequestOptions): Promise<AssetResult> };
type MediaTarget = HTMLMediaElement | HTMLSourceElement;
type Resource = 'src' | 'poster';
type Entry = {
  target: WeakRef<MediaTarget>;
  key: Resource;
  controller: AbortController;
  original: string;
  promise: Promise<void>;
  pending: boolean;
  reject: (error: Error) => void;
  blob?: string;
  bytes: number;
};

const MAX_MEDIA_BYTES = 128 * 1024 * 1024;
const MAX_RETAINED_BYTES = 256 * 1024 * 1024;
const MAX_RESOURCES = 256;

/**
 * Experimental dynamic media adapter. The frame must also block network loads in CSP.
 * It handles ordinary src/poster assignments and defers play()/load() while the
 * assigned resources are fetched. Source srcset and streaming URLs are unsupported;
 * fetched media is fully buffered. Removing an element alone does not revoke its blob;
 * clearing/reassigning it, garbage collection, or disposal releases its reservation.
 */
export function installAssetMedia(
  rootUrl: string,
  gameId: string,
  buildId: string,
  client: Reader,
  limits: { maxRetainedBytes?: number } = {},
): { dispose(): void } {
  const root = new URL(rootUrl);
  if (
    !['http:', 'https:'].includes(root.protocol) ||
    !root.pathname.endsWith('/') ||
    root.search ||
    root.hash ||
    root.username ||
    root.password ||
    !/^[A-Za-z0-9_-]+$/u.test(gameId) ||
    !/^[A-Za-z0-9_-]+$/u.test(buildId)
  )
    throw new TypeError('invalid media root');
  const maximum = limits.maxRetainedBytes ?? MAX_RETAINED_BYTES;
  if (!Number.isSafeInteger(maximum) || maximum < 1 || maximum > MAX_RETAINED_BYTES)
    throw new TypeError('invalid media byte limit');

  const mediaProto = HTMLMediaElement.prototype;
  const sourceProto = HTMLSourceElement.prototype;
  const videoProto = HTMLVideoElement.prototype;
  const mediaSrc = Object.getOwnPropertyDescriptor(mediaProto, 'src');
  const sourceSrc = Object.getOwnPropertyDescriptor(sourceProto, 'src');
  const sourceSrcset = Object.getOwnPropertyDescriptor(sourceProto, 'srcset');
  const poster = Object.getOwnPropertyDescriptor(videoProto, 'poster');
  if (
    !mediaSrc?.get ||
    !mediaSrc.set ||
    !sourceSrc?.get ||
    !sourceSrc.set ||
    !sourceSrcset?.get ||
    !sourceSrcset.set ||
    !poster?.get ||
    !poster.set
  )
    throw new Error('media properties unavailable');
  const oldMediaSet = Object.getOwnPropertyDescriptor(mediaProto, 'setAttribute');
  const oldMediaRemove = Object.getOwnPropertyDescriptor(mediaProto, 'removeAttribute');
  const oldSourceSet = Object.getOwnPropertyDescriptor(sourceProto, 'setAttribute');
  const oldSourceRemove = Object.getOwnPropertyDescriptor(sourceProto, 'removeAttribute');
  const oldPlay = Object.getOwnPropertyDescriptor(mediaProto, 'play');
  const oldPause = Object.getOwnPropertyDescriptor(mediaProto, 'pause');
  const oldLoad = Object.getOwnPropertyDescriptor(mediaProto, 'load');
  const nodeProto = Node.prototype;
  const cloneDescriptor = Object.getOwnPropertyDescriptor(nodeProto, 'cloneNode');
  const nativeClone = nodeProto.cloneNode;
  const documentProto = Document.prototype;
  const importDescriptor = Object.getOwnPropertyDescriptor(documentProto, 'importNode');
  const nativeImport = documentProto.importNode;
  const nativePlay = mediaProto.play;
  const nativePause = mediaProto.pause;
  const nativeLoad = mediaProto.load;
  const setAttribute = Element.prototype.setAttribute;
  const removeAttribute = Element.prototype.removeAttribute;
  const dispatch = EventTarget.prototype.dispatchEvent;
  const createUrl = URL.createObjectURL.bind(URL);
  const revokeUrl = URL.revokeObjectURL.bind(URL);
  const request = client.request.bind(client);
  const NativeAudio = globalThis.Audio;
  const MediaBlob = Blob;
  const MediaEvent = Event;
  const states = new WeakMap<MediaTarget, Map<Resource, Entry>>();
  const generations = new WeakMap<MediaTarget, Map<Resource, number>>();
  const entries = new Set<Entry>();
  const selected = new WeakSet<HTMLMediaElement>();
  const pendingPlays = new Map<HTMLMediaElement, { promise: Promise<void>; cancel(): void }>();
  let retained = 0;
  let disposed = false;
  const aborted = () => new DOMException('Media assignment failed or was replaced', 'AbortError');
  const cancelPlay = (media: HTMLMediaElement) => {
    const pending = pendingPlays.get(media);
    if (!pending) return;
    pendingPlays.delete(media);
    pending.cancel();
  };
  const cancelSourcePlay = (target: MediaTarget, key: Resource) => {
    if (key !== 'src') return;
    const media = target instanceof HTMLMediaElement ? target : target.parentElement;
    if (media instanceof HTMLMediaElement) cancelPlay(media);
  };
  const releaseEntry = (entry: Entry) => {
    if (!entries.delete(entry)) return;
    finalizer?.unregister(entry);
    const target = entry.target.deref();
    if (target && states.get(target)?.get(entry.key) === entry) states.get(target)!.delete(entry.key);
    entry.controller.abort();
    entry.reject(aborted());
    if (entry.blob) {
      retained -= entry.bytes;
      revokeUrl(entry.blob);
    }
  };
  const finalizer =
    typeof FinalizationRegistry === 'undefined' ? undefined : new FinalizationRegistry<Entry>(releaseEntry);
  const release = (target: MediaTarget, key: Resource) => {
    const entry = states.get(target)?.get(key);
    if (entry) releaseEntry(entry);
  };
  const nextGeneration = (target: MediaTarget, key: Resource) => {
    let map = generations.get(target);
    if (!map) generations.set(target, (map = new Map()));
    const value = (map.get(key) ?? 0) + 1;
    map.set(key, value);
    return value;
  };
  const descriptor = (target: MediaTarget, key: Resource) =>
    key === 'poster' ? poster : target instanceof HTMLSourceElement ? sourceSrc : mediaSrc;
  const assetPath = (value: string): string => {
    const url = new URL(value, root);
    if (url.origin !== root.origin || url.username || url.password || /%2f|%5c/iu.test(url.pathname))
      throw new Error('media outside selected build');
    const published = `/g/${gameId}/${buildId}/`;
    let path: string;
    if (url.pathname.startsWith(root.pathname)) path = url.pathname.slice(root.pathname.length);
    else if (url.pathname.startsWith(published)) path = url.pathname.slice(published.length);
    else if (/^\/a\/[a-f0-9]{64}\.[a-z0-9]{1,12}$/u.test(url.pathname)) path = url.pathname.slice(1);
    else throw new Error('media outside selected build');
    if (
      !path ||
      path.split('/').some((part) => {
        const decoded = decodeURIComponent(part);
        return !decoded || decoded === '.' || decoded === '..' || /[/\\\0]/u.test(decoded);
      })
    )
      throw new Error('invalid media path');
    return path;
  };
  const assign = (target: MediaTarget, key: Resource, input: unknown) => {
    const value = `${input as string}`;
    cancelSourcePlay(target, key);
    const generation = nextGeneration(target, key);
    release(target, key);
    removeAttribute.call(target, key);
    if (!value) return;
    const setter = descriptor(target, key).set!;
    if (/^(?:data|blob):/iu.test(value)) {
      setter.call(target, value);
      return;
    }
    if (entries.size >= MAX_RESOURCES) throw new Error('media limit exceeded');
    let path: string;
    try {
      path = assetPath(value);
    } catch {
      const targetRef = new WeakRef(target);
      queueMicrotask(() => {
        const current = targetRef.deref();
        if (current && !disposed && generations.get(current)?.get(key) === generation)
          dispatch.call(current, new MediaEvent('error'));
      });
      return;
    }
    let resolve!: () => void;
    let reject!: (error: Error) => void;
    const promise = new Promise<void>((done, fail) => {
      resolve = done;
      reject = fail;
    });
    void promise.catch(() => undefined);
    const entry: Entry = {
      target: new WeakRef(target),
      key,
      controller: new AbortController(),
      original: new URL(value, root).href,
      promise,
      pending: true,
      reject,
      bytes: 0,
    };
    let map = states.get(target);
    if (!map) states.set(target, (map = new Map()));
    map.set(key, entry);
    entries.add(entry);
    finalizer?.register(target, entry, entry);
    let result: Promise<AssetResult>;
    try {
      result = request(path, {
        method: 'GET',
        maximumBytes: Math.min(MAX_MEDIA_BYTES, maximum),
        signal: entry.controller.signal,
      });
    } catch (error) {
      result = Promise.reject(error);
    }
    void result
      .then((value) => {
        const current = entry.target.deref();
        if (!current || disposed || states.get(current)?.get(key) !== entry) {
          releaseEntry(entry);
          return;
        }
        if (
          value.status !== 200 ||
          value.body.byteLength > MAX_MEDIA_BYTES ||
          retained + value.body.byteLength > maximum
        )
          throw new Error('media unavailable');
        const type = value.headers['x-ogm-asset-content-type'] ?? 'application/octet-stream';
        entry.blob = createUrl(new MediaBlob([value.body], { type }));
        entry.bytes = value.body.byteLength;
        retained += entry.bytes;
        descriptor(current, key).set!.call(current, entry.blob + new URL(entry.original).hash);
        entry.pending = false;
        resolve();
        if (
          key === 'src' &&
          current instanceof HTMLSourceElement &&
          current.parentElement instanceof HTMLMediaElement
        ) {
          const media = current.parentElement;
          selected.delete(media);
          void waitForMedia(media)
            .then(() => {
              if (current.parentElement === media) selectIfNeeded(media);
            })
            .catch(() => undefined);
        }
      })
      .catch(() => {
        const current = entry.target.deref();
        if (!current || disposed || states.get(current)?.get(key) !== entry) {
          releaseEntry(entry);
          return;
        }
        releaseEntry(entry);
        dispatch.call(current, new MediaEvent('error'));
      });
  };
  const property = (original: PropertyDescriptor, key: Resource): PropertyDescriptor => ({
    ...original,
    get(this: MediaTarget) {
      return states.get(this)?.get(key)?.original ?? original.get!.call(this);
    },
    set(this: MediaTarget, value: unknown) {
      assign(this, key, value);
    },
  });
  const mediaSrcProperty = property(mediaSrc, 'src');
  const sourceSrcProperty = property(sourceSrc, 'src');
  const posterProperty = property(poster, 'poster');
  const srcsetProperty: PropertyDescriptor = {
    ...sourceSrcset,
    set(this: HTMLSourceElement, value: unknown) {
      if (`${value as string}`) throw new TypeError('source srcset unsupported');
      sourceSrcset.set!.call(this, '');
    },
  };
  const set = function (this: MediaTarget, name: string, value: string) {
    const key = `${name}`.toLowerCase();
    if (key === 'src' || (key === 'poster' && this instanceof HTMLVideoElement)) return assign(this, key, value);
    if (key === 'srcset' && this instanceof HTMLSourceElement && `${value}`)
      throw new TypeError('source srcset unsupported');
    return setAttribute.call(this, name, value);
  };
  const remove = function (this: MediaTarget, name: string) {
    const key = `${name}`.toLowerCase();
    if (key === 'src' || (key === 'poster' && this instanceof HTMLVideoElement)) {
      cancelSourcePlay(this, key);
      nextGeneration(this, key);
      release(this, key);
    }
    return removeAttribute.call(this, name);
  };
  const pendingFor = (media: HTMLMediaElement) => {
    const pending: Promise<void>[] = [];
    const source = states.get(media)?.get('src');
    if (source?.pending) pending.push(source.promise);
    for (const child of media.querySelectorAll('source')) {
      const entry = states.get(child)?.get('src');
      if (entry?.pending) pending.push(entry.promise);
    }
    return pending;
  };
  const waitForMedia = async (media: HTMLMediaElement): Promise<void> => {
    while (!disposed) {
      const pending = pendingFor(media);
      if (!pending.length) return;
      // One failed <source> must not prevent the browser from trying another.
      await Promise.allSettled(pending);
    }
    throw aborted();
  };
  const selectIfNeeded = (media: HTMLMediaElement) => {
    if (
      !disposed &&
      !selected.has(media) &&
      !media.hasAttribute('src') &&
      media.paused &&
      (media.networkState === HTMLMediaElement.NETWORK_EMPTY ||
        media.networkState === HTMLMediaElement.NETWORK_NO_SOURCE)
    ) {
      selected.add(media);
      nativeLoad.call(media);
    }
  };
  const play = function (this: HTMLMediaElement): Promise<void> {
    const pending = pendingFor(this);
    if (!pending.length) return nativePlay.call(this);
    const previous = pendingPlays.get(this);
    if (previous) return previous.promise;
    let cancel!: () => void;
    const interrupted = new Promise<never>((_resolve, reject) => {
      cancel = () => reject(aborted());
    });
    const promise = Promise.race([waitForMedia(this), interrupted]).then(() => {
      if (disposed || pendingPlays.get(this) !== entry) throw aborted();
      selectIfNeeded(this);
      return nativePlay.call(this);
    });
    const entry = { promise, cancel };
    pendingPlays.set(this, entry);
    const clear = () => {
      if (pendingPlays.get(this) === entry) pendingPlays.delete(this);
    };
    void promise.then(clear, clear);
    return promise;
  };
  const pause = function (this: HTMLMediaElement): void {
    cancelPlay(this);
    return nativePause.call(this);
  };
  const load = function (this: HTMLMediaElement): void {
    cancelPlay(this);
    const pending = pendingFor(this);
    if (!pending.length) return nativeLoad.call(this);
    void waitForMedia(this)
      .then(() => {
        selected.add(this);
        nativeLoad.call(this);
      })
      .catch(() => undefined);
  };
  const Audio = new Proxy(NativeAudio, {
    construct(target, args, newTarget) {
      const media = Reflect.construct(target, [], newTarget) as HTMLAudioElement;
      if (args.length) assign(media, 'src', args[0]);
      return media;
    },
    apply(target, _thisArg, args) {
      const media = Reflect.construct(target, []) as HTMLAudioElement;
      if (args.length) assign(media, 'src', args[0]);
      return media;
    },
  });
  const rebindClone = (source: Node, copy: Node, deep?: boolean) => {
    if (
      (source instanceof HTMLMediaElement || source instanceof HTMLSourceElement) &&
      (copy instanceof HTMLMediaElement || copy instanceof HTMLSourceElement)
    ) {
      for (const key of ['src', 'poster'] as const) {
        const entry = states.get(source)?.get(key);
        if (entry && (key === 'src' || copy instanceof HTMLVideoElement)) assign(copy, key, entry.original);
      }
    }
    if (!deep) return;
    for (let index = 0; index < source.childNodes.length; index += 1) {
      const child = copy.childNodes[index];
      if (child) rebindClone(source.childNodes[index]!, child, true);
    }
    if (source instanceof HTMLTemplateElement && copy instanceof HTMLTemplateElement)
      rebindClone(source.content, copy.content, true);
  };
  const patchedClone = function (this: Node, deep?: boolean): Node {
    const copy = nativeClone.call(this, deep);
    rebindClone(this, copy, deep);
    return copy;
  };
  const patchedImport = function (this: Document, source: Node, deep?: boolean): Node {
    const copy = nativeImport.call(this, source, deep);
    rebindClone(source, copy, deep);
    return copy;
  };
  Object.defineProperty(mediaProto, 'src', mediaSrcProperty);
  Object.defineProperty(sourceProto, 'src', sourceSrcProperty);
  Object.defineProperty(sourceProto, 'srcset', srcsetProperty);
  Object.defineProperty(videoProto, 'poster', posterProperty);
  Object.defineProperty(mediaProto, 'setAttribute', { configurable: true, writable: true, value: set });
  Object.defineProperty(sourceProto, 'setAttribute', { configurable: true, writable: true, value: set });
  Object.defineProperty(mediaProto, 'removeAttribute', { configurable: true, writable: true, value: remove });
  Object.defineProperty(sourceProto, 'removeAttribute', { configurable: true, writable: true, value: remove });
  Object.defineProperty(mediaProto, 'play', { configurable: true, writable: true, value: play });
  Object.defineProperty(mediaProto, 'pause', { configurable: true, writable: true, value: pause });
  Object.defineProperty(mediaProto, 'load', { configurable: true, writable: true, value: load });
  Object.defineProperty(nodeProto, 'cloneNode', { configurable: true, writable: true, value: patchedClone });
  Object.defineProperty(documentProto, 'importNode', { configurable: true, writable: true, value: patchedImport });
  globalThis.Audio = Audio;
  return {
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const media of pendingPlays.keys()) cancelPlay(media);
      for (const entry of entries) {
        try {
          releaseEntry(entry);
        } catch {
          // Continue releasing the remaining resources if one cleanup fails.
        }
      }
      if (globalThis.Audio === Audio) globalThis.Audio = NativeAudio;
      if (Object.getOwnPropertyDescriptor(mediaProto, 'src')?.set === mediaSrcProperty.set)
        Object.defineProperty(mediaProto, 'src', mediaSrc);
      if (Object.getOwnPropertyDescriptor(sourceProto, 'src')?.set === sourceSrcProperty.set)
        Object.defineProperty(sourceProto, 'src', sourceSrc);
      if (Object.getOwnPropertyDescriptor(sourceProto, 'srcset')?.set === srcsetProperty.set)
        Object.defineProperty(sourceProto, 'srcset', sourceSrcset);
      if (Object.getOwnPropertyDescriptor(videoProto, 'poster')?.set === posterProperty.set)
        Object.defineProperty(videoProto, 'poster', poster);
      const restore = (proto: object, key: string, patched: unknown, old: PropertyDescriptor | undefined) => {
        if (Object.getOwnPropertyDescriptor(proto, key)?.value !== patched) return;
        if (old) Object.defineProperty(proto, key, old);
        else Reflect.deleteProperty(proto, key);
      };
      restore(mediaProto, 'setAttribute', set, oldMediaSet);
      restore(mediaProto, 'removeAttribute', remove, oldMediaRemove);
      restore(sourceProto, 'setAttribute', set, oldSourceSet);
      restore(sourceProto, 'removeAttribute', remove, oldSourceRemove);
      restore(mediaProto, 'play', play, oldPlay);
      restore(mediaProto, 'pause', pause, oldPause);
      restore(mediaProto, 'load', load, oldLoad);
      restore(nodeProto, 'cloneNode', patchedClone, cloneDescriptor);
      restore(documentProto, 'importNode', patchedImport, importDescriptor);
    },
  };
}
