/** A deterministic lossless subset of structured-clone data. Unsupported engines use an explicit exporter. */
export type StoredValue =
  | null
  | boolean
  | number
  | string
  | ['undefined']
  | ['number', '-0' | 'NaN' | 'Infinity' | '-Infinity']
  | ['date', string]
  | ['buffer' | 'bytes', string]
  | ['array', StoredValue[]]
  | ['object', [string, StoredValue][]];

const text = new TextEncoder();
export const utf8Bytes = (value: string) => text.encode(value).byteLength;
const specialNumbers = new Map<string, number>([
  ['-0', -0],
  ['NaN', NaN],
  ['Infinity', Infinity],
  ['-Infinity', -Infinity],
]);

function invalid(): never {
  throw new TypeError('Unsupported imported IndexedDB record value');
}

export function encodeStoredValue(value: unknown, limit: number): StoredValue {
  const seen = new Set<object>();
  let used = 0;
  function charge(bytes: number) {
    used += bytes;
    if (used > limit) throw new DOMException('Imported IndexedDB quota exceeded', 'QuotaExceededError');
  }
  function encode(input: unknown, depth: number): StoredValue {
    if (depth > 64) return invalid();
    charge(1);
    if (input === undefined) return ['undefined'];
    if (input === null || typeof input === 'boolean') return input;
    if (typeof input === 'string') {
      if (input.length > limit - used) charge(input.length);
      charge(utf8Bytes(input));
      return input;
    }
    if (typeof input === 'number') {
      if (Object.is(input, -0)) return ['number', '-0'];
      if (Number.isNaN(input)) return ['number', 'NaN'];
      if (input === Infinity) return ['number', 'Infinity'];
      if (input === -Infinity) return ['number', '-Infinity'];
      return input;
    }
    if (typeof input !== 'object' || seen.has(input)) return invalid();
    seen.add(input);
    if (input instanceof Date) {
      if (!Number.isFinite(input.valueOf())) return invalid();
      return ['date', input.toISOString()];
    }
    if (input instanceof Uint8Array || input instanceof ArrayBuffer) {
      const buffer = input instanceof Uint8Array ? input.buffer : input;
      // The wire format represents one fixed, unshared buffer per value.
      if (!(buffer instanceof ArrayBuffer) || ('resizable' in buffer && buffer.resizable === true)) return invalid();
      if (input instanceof Uint8Array) {
        if (input.byteOffset !== 0 || input.byteLength !== buffer.byteLength || seen.has(buffer)) return invalid();
        seen.add(buffer);
      }
      charge(Math.ceil(input.byteLength / 3) * 4);
      const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
      let raw = '';
      for (let index = 0; index < bytes.length; index += 16 * 1024) {
        raw += String.fromCharCode(...bytes.subarray(index, index + 16 * 1024));
      }
      return [input instanceof Uint8Array ? 'bytes' : 'buffer', btoa(raw)];
    }
    if (Array.isArray(input)) {
      // Preserve the values while rejecting sparse, accessor-backed, and extended arrays.
      if (input.length !== Object.keys(input).length || input.length > limit - used) return invalid();
      const items = Array.from({ length: input.length }, (_item, index) => {
        const descriptor = Object.getOwnPropertyDescriptor(input, String(index));
        if (!descriptor || !('value' in descriptor)) return invalid();
        return encode(descriptor.value, depth + 1);
      });
      return ['array', items];
    }
    const prototype = Object.getPrototypeOf(input);
    if (prototype !== Object.prototype && prototype !== null) return invalid();
    const entries: [string, StoredValue][] = [];
    for (const key of Object.keys(input)) {
      const descriptor = Object.getOwnPropertyDescriptor(input, key);
      if (!descriptor || !('value' in descriptor)) return invalid();
      charge(utf8Bytes(key));
      entries.push([key, encode(descriptor.value, depth + 1)]);
    }
    return ['object', entries];
  }
  return encode(value, 0);
}

export function decodeStoredValue(input: unknown, depth = 0): unknown {
  if (depth > 64) return invalid();
  if (input === null || typeof input === 'string' || typeof input === 'boolean') return input;
  if (typeof input === 'number' && Number.isFinite(input)) return input;
  if (!Array.isArray(input)) return invalid();
  const [kind, data] = input;
  if (kind === 'undefined' && input.length === 1) return undefined;
  if (input.length !== 2) return invalid();
  if (kind === 'number' && typeof data === 'string' && specialNumbers.has(data)) return specialNumbers.get(data);
  if (kind === 'date' && typeof data === 'string') {
    const date = new Date(data);
    if (Number.isFinite(date.valueOf()) && date.toISOString() === data) return date;
  }
  if ((kind === 'buffer' || kind === 'bytes') && typeof data === 'string') {
    const bytes = Uint8Array.from(atob(data), (character) => character.charCodeAt(0));
    return kind === 'buffer' ? bytes.buffer : bytes;
  }
  if (kind === 'array' && Array.isArray(data)) return data.map((item) => decodeStoredValue(item, depth + 1));
  if (kind === 'object' && Array.isArray(data)) {
    const entries = new Map<string, unknown>();
    for (const entry of data) {
      if (!Array.isArray(entry) || entry.length !== 2 || typeof entry[0] !== 'string' || entries.has(entry[0])) {
        return invalid();
      }
      entries.set(entry[0], decodeStoredValue(entry[1], depth + 1));
    }
    return Object.fromEntries(entries);
  }
  return invalid();
}
