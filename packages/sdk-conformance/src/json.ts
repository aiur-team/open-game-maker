import type { Patch } from '@ogm/contracts/bridge';
import type { SaveData } from '@ogm/contracts/game';

export function pointerSegments(pointer: string): string[] {
  return pointer
    .split('/')
    .slice(1)
    .map((segment) => segment.replaceAll('~1', '/').replaceAll('~0', '~'));
}

export function getPointer(doc: unknown, pointer: string): unknown {
  let node = doc;
  for (const segment of pointerSegments(pointer)) {
    if (node === null || typeof node !== 'object') return undefined;
    node = (node as Record<string, unknown>)[segment];
  }
  return node;
}

/** A clone of `doc` with `value` at `pointer`, creating objects on the way; and the matching patch. */
export function setPointer<T>(doc: T, pointer: string, value: unknown): { doc: T; patch: Patch } {
  const next = structuredClone(doc) as Record<string, unknown>;
  const segments = pointerSegments(pointer);
  let node = next;
  for (const segment of segments.slice(0, -1)) {
    if (node[segment] === null || typeof node[segment] !== 'object') node[segment] = {};
    node = node[segment] as Record<string, unknown>;
  }
  node[segments.at(-1)!] = structuredClone(value);
  return { doc: next as T, patch: { op: 'replace', path: segments, value } };
}

/** The first path at which two JSON values differ, or `null` when they serialize byte-equal. */
export function firstDifference(left: unknown, right: unknown, path = ''): string | null {
  if (JSON.stringify(left) === JSON.stringify(right)) return null;
  if (left && right && typeof left === 'object' && typeof right === 'object') {
    const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
    for (const key of keys) {
      const found = firstDifference(
        (left as Record<string, unknown>)[key],
        (right as Record<string, unknown>)[key],
        `${path}/${key}`,
      );
      if (found !== null) return found;
    }
  }
  return path || '/';
}

/** A save as text. The bytes of an imported game's save become base64; any other save is plain JSON. */
export function formatSave(save: SaveData<unknown>): string {
  return JSON.stringify(
    save,
    (_key, value: unknown) => (value instanceof Uint8Array ? { $bytes: Buffer.from(value).toString('base64') } : value),
    2,
  );
}

export function parseSave(text: string): SaveData<unknown> {
  return JSON.parse(text, (_key, value: unknown) => {
    const bytes = value && typeof value === 'object' && '$bytes' in value ? value.$bytes : undefined;
    return typeof bytes === 'string' ? new Uint8Array(Buffer.from(bytes, 'base64')) : value;
  }) as SaveData<unknown>;
}

/** Every path at which two JSON values differ. A list that grew or shrank counts as one path. */
export function differences(left: unknown, right: unknown, path = ''): string[] {
  if (JSON.stringify(left) === JSON.stringify(right)) return [];
  const isBoth = left && right && typeof left === 'object' && typeof right === 'object';
  if (!isBoth || (Array.isArray(left) && Array.isArray(right) && left.length !== right.length)) return [path || '/'];
  return [...new Set([...Object.keys(left), ...Object.keys(right)])].flatMap((key) =>
    differences((left as Record<string, unknown>)[key], (right as Record<string, unknown>)[key], `${path}/${key}`),
  );
}
