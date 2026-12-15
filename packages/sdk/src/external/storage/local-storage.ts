export type StorageEntry = readonly [key: string, value: string];

const encoder = new TextEncoder();
const entryBytes = (entry: StorageEntry) => encoder.encode(JSON.stringify(entry)).byteLength;

function quotaError() {
  return new DOMException('Imported game storage quota exceeded', 'QuotaExceededError');
}

function createStorageFacade(methods: Storage, current: () => Map<string, { value: string; bytes: number }>): Storage {
  return new Proxy(methods, {
    get(target, name, receiver) {
      return typeof name === 'string' && !Reflect.has(target, name)
        ? current().get(name)?.value
        : Reflect.get(target, name, receiver);
    },
    set(_target, name, value) {
      if (typeof name !== 'string') return false;
      methods.setItem(name, value);
      return true;
    },
    deleteProperty(_target, name) {
      if (typeof name === 'string') methods.removeItem(name);
      return true;
    },
    has(target, name) {
      return Reflect.has(target, name) || (typeof name === 'string' && current().has(name));
    },
    ownKeys(target) {
      return [...Reflect.ownKeys(target), ...[...current().keys()].filter((name) => !Reflect.has(target, name))];
    },
    getOwnPropertyDescriptor(target, name) {
      const inherited = Reflect.getOwnPropertyDescriptor(target, name);
      if (inherited || typeof name !== 'string' || Reflect.has(target, name)) return inherited;
      const entry = current().get(name);
      return entry && { configurable: true, enumerable: true, writable: true, value: entry.value };
    },
    defineProperty(_target, name, descriptor) {
      if (typeof name !== 'string' || !('value' in descriptor) || descriptor.configurable !== true) return false;
      methods.setItem(name, descriptor.value);
      return true;
    },
    preventExtensions: () => false,
  });
}

export function createLocalStorage(allowedKeys: readonly string[], byteLimit: number, entryLimit: number) {
  const allowed = new Set(allowedKeys);
  let values = new Map<string, { value: string; bytes: number }>();
  let bytes = 0;
  let locked = false;
  let disposed = false;

  function requireWritable() {
    if (locked || disposed) throw new DOMException('Imported localStorage is unavailable', 'InvalidStateError');
  }

  function verify(size: number, count: number) {
    // Include the array framing and one separator between each encoded record.
    if (count > entryLimit || (count > 0 && size + count + 1 > byteLimit)) throw quotaError();
  }

  function setItem(key: string, value: string) {
    requireWritable();
    const name = String(key);
    const text = String(value);
    // UTF-8 and JSON require at least one byte per input code unit here.
    if (name.length + text.length > byteLimit) throw quotaError();
    const previous = values.get(name);
    const size = entryBytes([name, text]);
    const nextBytes = bytes + size - (previous?.bytes ?? 0);
    verify(nextBytes, values.size + Number(!previous));
    values.set(name, { value: text, bytes: size });
    bytes = nextBytes;
  }

  function removeItem(key: string) {
    requireWritable();
    const name = String(key);
    const previous = values.get(name);
    if (!previous) return;
    bytes -= previous.bytes;
    values.delete(name);
  }

  function clear() {
    requireWritable();
    values.clear();
    bytes = 0;
  }

  const methods = {
    get length() {
      return values.size;
    },
    key(index: number) {
      return [...values.keys()][Number(index) >>> 0] ?? null;
    },
    getItem(key: string) {
      return values.get(String(key))?.value ?? null;
    },
    setItem,
    removeItem,
    clear,
  };
  for (const name of Object.keys(methods)) Object.defineProperty(methods, name, { enumerable: false });

  const storage = createStorageFacade(methods, () => values);

  return {
    storage,
    entries(): StorageEntry[] {
      return [...allowed].sort().flatMap((key) => {
        const entry = values.get(key);
        return entry ? [[key, entry.value] as const] : [];
      });
    },
    /** Validate first. The returned commit preserves volatile entries in a running frame. */
    prepare(entries: readonly StorageEntry[]) {
      const next = new Map([...values].filter(([key]) => !allowed.has(key)));
      for (const [key, value] of entries) {
        if (!allowed.has(key) || next.has(key)) throw new Error('Undeclared or duplicate localStorage key');
        next.set(key, { value, bytes: entryBytes([key, value]) });
      }
      const size = [...next.values()].reduce((total, entry) => total + entry.bytes, 0);
      verify(size, next.size);
      return () => {
        values = next;
        bytes = size;
      };
    },
    lock() {
      requireWritable();
      locked = true;
      return () => {
        locked = false;
      };
    },
    dispose() {
      disposed = true;
      values.clear();
      bytes = 0;
    },
  };
}
