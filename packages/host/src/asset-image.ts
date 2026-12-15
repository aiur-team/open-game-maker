import type { AssetRequestOptions, AssetResult } from './asset-client.js';

type Reader = { request(path: string, options: AssetRequestOptions): Promise<AssetResult> };
type Entry = {
  image: WeakRef<HTMLImageElement>;
  pendingImage?: HTMLImageElement;
  controller: AbortController;
  blob?: string;
  bytes: number;
  original: string;
  reject: (error: Error) => void;
  invalidated: Promise<never>;
};
const MAX_IMAGE_BYTES = 32 * 1024 * 1024;
const MAX_IMAGES = 1024;
const MAX_RETAINED_BYTES = 128 * 1024 * 1024;

/**
 * Image assignment adapter. Install before game scripts, and pair with a
 * CSP that blocks direct network access. This only handles `src` property assignments
 * and ordinary image setAttribute/removeAttribute calls; srcset is unsupported.
 * At most 1024 images can retain or await an authenticated asset at once. Reassigning,
 * clearing, or disposing an image releases its slot; DOM removal alone does not.
 * Collected images release their slots if FinalizationRegistry is available; collection
 * is nondeterministic, so explicit clearing or disposal is necessary for prompt cleanup.
 */
export function installAssetImages(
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
    throw new TypeError('invalid image root');
  const maxRetainedBytes = limits.maxRetainedBytes ?? MAX_RETAINED_BYTES;
  if (!Number.isSafeInteger(maxRetainedBytes) || maxRetainedBytes < 1 || maxRetainedBytes > MAX_RETAINED_BYTES)
    throw new TypeError('invalid image byte limit');
  const proto = HTMLImageElement.prototype;
  const src = Object.getOwnPropertyDescriptor(proto, 'src');
  const srcset = Object.getOwnPropertyDescriptor(proto, 'srcset');
  const oldDecode = Object.getOwnPropertyDescriptor(proto, 'decode');
  const nativeDecode = proto.decode;
  const oldSetAttribute = Object.getOwnPropertyDescriptor(proto, 'setAttribute');
  const oldRemoveAttribute = Object.getOwnPropertyDescriptor(proto, 'removeAttribute');
  const nodeProto = Node.prototype;
  const cloneDescriptor = Object.getOwnPropertyDescriptor(nodeProto, 'cloneNode');
  const nativeClone = nodeProto.cloneNode;
  const documentProto = Document.prototype;
  const importDescriptor = Object.getOwnPropertyDescriptor(documentProto, 'importNode');
  const nativeImport = documentProto.importNode;
  if (!src?.get || !src.set || !srcset?.get || !srcset.set) throw new Error('image properties unavailable');
  const setAttribute = Element.prototype.setAttribute;
  const removeAttribute = Element.prototype.removeAttribute;
  const createUrl = URL.createObjectURL.bind(URL);
  const revokeUrl = URL.revokeObjectURL.bind(URL);
  const request = client.request.bind(client);
  const Abort = AbortController;
  const ImageBlob = Blob;
  const ImageEvent = Event;
  const dispatch = EventTarget.prototype.dispatchEvent;
  const states = new WeakMap<HTMLImageElement, Entry>();
  const entries = new Set<Entry>();
  const assignments = new WeakMap<HTMLImageElement, Promise<void>>();
  const generations = new WeakMap<HTMLImageElement, number>();
  let retainedBytes = 0;
  let disposed = false;
  const failure = () => new DOMException('Image assignment failed or was replaced', 'EncodingError');
  const releaseEntry = (entry: Entry) => {
    if (!entries.delete(entry)) return;
    finalizer?.unregister(entry);
    const image = entry.pendingImage ?? entry.image.deref();
    entry.pendingImage = undefined;
    if (image && states.get(image) === entry) states.delete(image);
    entry.controller.abort();
    entry.reject(failure());
    if (entry.blob) {
      retainedBytes -= entry.bytes;
      revokeUrl(entry.blob);
    }
  };
  const finalizer =
    typeof FinalizationRegistry === 'undefined'
      ? undefined
      : new FinalizationRegistry<Entry>((entry) => releaseEntry(entry));
  const release = (image: HTMLImageElement) => {
    const entry = states.get(image);
    if (entry) releaseEntry(entry);
  };
  const assetPath = (value: string): string => {
    const url = new URL(value, root);
    if (url.origin !== root.origin || url.username || url.password || /%2f|%5c/iu.test(url.pathname))
      throw new Error('image outside selected build');
    const published = `/g/${gameId}/${buildId}/`;
    let path: string;
    if (url.pathname.startsWith(root.pathname)) path = url.pathname.slice(root.pathname.length);
    else if (url.pathname.startsWith(published)) path = url.pathname.slice(published.length);
    else if (/^\/a\/[a-f0-9]{64}\.[a-z0-9]{1,12}$/u.test(url.pathname)) path = url.pathname.slice(1);
    else throw new Error('image outside selected build');
    if (
      !path ||
      path.split('/').some((part) => {
        const decoded = decodeURIComponent(part);
        return !decoded || decoded === '.' || decoded === '..' || /[/\\\0]/u.test(decoded);
      })
    )
      throw new Error('invalid image path');
    return path;
  };
  const assign = (image: HTMLImageElement, input: unknown) => {
    const value = `${input as string}`;
    const generation = (generations.get(image) ?? 0) + 1;
    generations.set(image, generation);
    release(image);
    assignments.delete(image);
    removeAttribute.call(image, 'src');
    if (!value) return;
    if (/^(?:data|blob):/iu.test(value)) {
      src.set!.call(image, value);
      return;
    }
    if (entries.size >= MAX_IMAGES) throw new Error('image limit exceeded');
    let path: string;
    try {
      path = assetPath(value);
    } catch {
      const targetRef = new WeakRef(image);
      queueMicrotask(() => {
        const target = targetRef.deref();
        if (target && !disposed && generations.get(target) === generation)
          dispatch.call(target, new ImageEvent('error'));
      });
      return;
    }
    let resolveAssignment!: () => void;
    let rejectAssignment!: (error: Error) => void;
    let invalidate!: (error: Error) => void;
    const invalidated = new Promise<never>((_resolve, reject) => {
      invalidate = reject;
    });
    void invalidated.catch(() => undefined);
    const assignment = new Promise<void>((resolve, reject) => {
      resolveAssignment = resolve;
      rejectAssignment = reject;
    });
    void assignment.catch(() => undefined);
    const entry: Entry = {
      image: new WeakRef(image),
      // Native image loading retains detached elements, but starts only once we assign the blob URL.
      pendingImage: image,
      controller: new Abort(),
      original: new URL(value, root).href,
      bytes: 0,
      reject: (error) => {
        rejectAssignment(error);
        invalidate(error);
      },
      invalidated,
    };
    states.set(image, entry);
    assignments.set(image, assignment);
    entries.add(entry);
    finalizer?.register(image, entry, entry);
    let result: Promise<AssetResult>;
    try {
      result = request(path, { method: 'GET', maximumBytes: MAX_IMAGE_BYTES, signal: entry.controller.signal });
    } catch (error) {
      result = Promise.reject(error);
    }
    void result
      .then((result) => {
        const target = entry.pendingImage;
        if (!target || disposed || states.get(target) !== entry) return releaseEntry(entry);
        if (
          result.status !== 200 ||
          result.body.byteLength > MAX_IMAGE_BYTES ||
          retainedBytes + result.body.byteLength > maxRetainedBytes
        )
          throw new Error('image unavailable');
        const type = result.headers['x-ogm-asset-content-type'] ?? 'application/octet-stream';
        entry.blob = createUrl(new ImageBlob([result.body], { type }));
        entry.bytes = result.body.byteLength;
        retainedBytes += entry.bytes;
        src.set!.call(target, entry.blob + new URL(entry.original).hash);
        entry.pendingImage = undefined;
        resolveAssignment();
      })
      .catch(() => {
        const target = entry.pendingImage;
        if (!target || disposed || states.get(target) !== entry) return releaseEntry(entry);
        releaseEntry(entry);
        dispatch.call(target, new ImageEvent('error'));
      });
  };
  const srcProperty: PropertyDescriptor = {
    ...src,
    get(this: HTMLImageElement) {
      return states.get(this)?.original ?? src.get!.call(this);
    },
    set(this: HTMLImageElement, value: unknown) {
      assign(this, value);
    },
  };
  const srcsetProperty: PropertyDescriptor = {
    ...srcset,
    set(this: HTMLImageElement, value: unknown) {
      if (`${value as string}`) throw new TypeError('image srcset unsupported');
      srcset.set!.call(this, '');
    },
  };
  const patchedSet = function (this: HTMLImageElement, name: string, value: string) {
    const key = `${name}`.toLowerCase();
    if (key === 'src') return assign(this, value);
    if (key === 'srcset' && `${value}`) throw new TypeError('image srcset unsupported');
    return setAttribute.call(this, name, value);
  };
  const patchedRemove = function (this: HTMLImageElement, name: string) {
    if (`${name}`.toLowerCase() === 'src') {
      generations.set(this, (generations.get(this) ?? 0) + 1);
      release(this);
      assignments.delete(this);
    }
    return removeAttribute.call(this, name);
  };
  const patchedDecode = async function (this: HTMLImageElement): Promise<void> {
    const generation = generations.get(this);
    const assignment = assignments.get(this);
    const entry = states.get(this);
    if (assignment) await assignment;
    if (disposed || generation !== generations.get(this)) throw failure();
    if (!nativeDecode) throw failure();
    if (entry) await Promise.race([nativeDecode.call(this), entry.invalidated]);
    else await nativeDecode.call(this);
    if (disposed || generation !== generations.get(this)) throw failure();
  };
  const rebindClone = (originalNode: Node, clonedNode: Node, deep?: boolean) => {
    const rebind = (source: Node, copy: Node) => {
      if (source instanceof HTMLImageElement && copy instanceof HTMLImageElement) {
        const entry = states.get(source);
        if (entry) assign(copy, entry.original);
      }
      if (!deep) return;
      for (let index = 0; index < source.childNodes.length; index += 1) {
        const child = copy.childNodes[index];
        if (child) rebind(source.childNodes[index]!, child);
      }
      if (source instanceof HTMLTemplateElement && copy instanceof HTMLTemplateElement)
        rebind(source.content, copy.content);
    };
    rebind(originalNode, clonedNode);
  };
  const patchedClone = function (this: Node, deep?: boolean): Node {
    const clone = nativeClone.call(this, deep);
    rebindClone(this, clone, deep);
    return clone;
  };
  const patchedImport = function (this: Document, source: Node, deep?: boolean): Node {
    const clone = nativeImport.call(this, source, deep);
    rebindClone(source, clone, deep);
    return clone;
  };
  Object.defineProperty(proto, 'decode', { configurable: true, writable: true, value: patchedDecode });
  Object.defineProperty(proto, 'src', srcProperty);
  Object.defineProperty(proto, 'srcset', srcsetProperty);
  Object.defineProperty(proto, 'setAttribute', { configurable: true, writable: true, value: patchedSet });
  Object.defineProperty(proto, 'removeAttribute', { configurable: true, writable: true, value: patchedRemove });
  Object.defineProperty(nodeProto, 'cloneNode', { configurable: true, writable: true, value: patchedClone });
  Object.defineProperty(documentProto, 'importNode', { configurable: true, writable: true, value: patchedImport });
  return {
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const entry of entries) {
        try {
          releaseEntry(entry);
        } catch {
          // Revoke failures must not prevent the rest of the frame from being released.
        }
      }
      if (proto.decode === patchedDecode) {
        if (oldDecode) Object.defineProperty(proto, 'decode', oldDecode);
        else delete (proto as Partial<HTMLImageElement>).decode;
      }
      if (Object.getOwnPropertyDescriptor(proto, 'src')?.set === srcProperty.set)
        Object.defineProperty(proto, 'src', src);
      if (Object.getOwnPropertyDescriptor(proto, 'srcset')?.set === srcsetProperty.set)
        Object.defineProperty(proto, 'srcset', srcset);
      if (proto.setAttribute === patchedSet) {
        if (oldSetAttribute) Object.defineProperty(proto, 'setAttribute', oldSetAttribute);
        else delete (proto as Partial<HTMLImageElement>).setAttribute;
      }
      if (proto.removeAttribute === patchedRemove) {
        if (oldRemoveAttribute) Object.defineProperty(proto, 'removeAttribute', oldRemoveAttribute);
        else delete (proto as Partial<HTMLImageElement>).removeAttribute;
      }
      if (nodeProto.cloneNode === patchedClone) {
        if (cloneDescriptor) Object.defineProperty(nodeProto, 'cloneNode', cloneDescriptor);
        else delete (nodeProto as Partial<Node>).cloneNode;
      }
      if (documentProto.importNode === patchedImport) {
        if (importDescriptor) Object.defineProperty(documentProto, 'importNode', importDescriptor);
        else delete (documentProto as Partial<Document>).importNode;
      }
    },
  };
}
