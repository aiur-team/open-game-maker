import type { DesignDoc, EditorCommand, Patch } from '@ogm/contracts/browser';
import { canonical } from '@ogm/design-log/browser';

import { replayIntent, type EditorIntent } from './transactions';

export function selectsCatalogueAsset(
  commands: readonly EditorCommand[],
  patches: readonly Patch[],
  before: DesignDoc | undefined,
  after: DesignDoc,
): boolean {
  const selectedByCommand = commands.some((command) => {
    if (command.op !== 'set' || typeof command.value !== 'object' || command.value === null) return false;
    const id = (command.value as { id?: unknown }).id;
    return isCatalogueAssetId(id);
  });
  return (
    selectedByCommand ||
    patches.some((patch) => {
      if (patch.op === 'remove') return false;
      const paths = [...catalogueAssetPaths(patch, after), ...containingCatalogueAssets(patch.path, after)];
      return paths.some((path) => {
        const assetPath = path.slice(0, -1);
        return before === undefined || !sameValue(valueAtPath(before, assetPath), valueAtPath(after, assetPath));
      });
    })
  );
}

function isCatalogueAssetId(value: unknown): value is string {
  return typeof value === 'string' && /^t[12]:/u.test(value);
}

// Find id paths in forward values, including parent replacements and scalar id patches.
function catalogueAssetPaths(patch: Patch, after: DesignDoc): Patch['path'][] {
  if (patch.op === 'remove') return [];
  type Visit = { value: unknown; path: Patch['path']; leave?: false } | { value: object; leave: true };
  const pending: Visit[] = [{ value: patch.value, path: patch.path }];
  const ancestors = new WeakSet<object>();
  const paths: Patch['path'][] = [];
  while (pending.length > 0) {
    const visit = pending.pop()!;
    if (visit.leave) {
      ancestors.delete(visit.value);
      continue;
    }
    const { value, path } = visit;
    if (path.at(-1) === 'id' && isCatalogueAssetId(value) && valueAtPath(after, path) === value) paths.push(path);
    if (typeof value !== 'object' || value === null || ancestors.has(value)) continue;
    ancestors.add(value);
    pending.push({ value, leave: true });
    for (const [key, nested] of Object.entries(value)) pending.push({ value: nested, path: [...path, key] });
  }
  return paths;
}

export function replayChecked(intent: EditorIntent, doc: DesignDoc): EditorIntent {
  const replayed = replayIntent(intent, doc);
  if (!selectsCatalogueAsset(intent.commands, intent.patches, intent.beforeDoc, intent.doc)) return replayed;
  for (const patch of intent.patches) {
    const paths = [...catalogueAssetPaths(patch, intent.doc), ...containingCatalogueAssets(patch.path, intent.doc)];
    for (const path of paths) {
      const assetPath = path.slice(0, -1);
      const expected = valueAtPath(intent.doc, assetPath);
      if (intent.beforeDoc !== undefined && sameValue(valueAtPath(intent.beforeDoc, assetPath), expected)) continue;
      const actual = valueAtPath(replayed.doc, assetPath);
      if (!sameValue(expected, actual)) {
        throw new Error('Asset selection could not be replayed');
      }
    }
  }
  return replayed;
}

function containingCatalogueAssets(path: Patch['path'], doc: DesignDoc): Patch['path'][] {
  const paths: Patch['path'][] = [];
  for (let length = path.length - 1; length > 0; length -= 1) {
    const parentPath = path.slice(0, length);
    const parent = valueAtPath(doc, parentPath);
    if (typeof parent === 'object' && parent !== null && isCatalogueAssetId((parent as { id?: unknown }).id)) {
      paths.push([...parentPath, 'id']);
    }
  }
  return paths;
}

function sameValue(left: unknown, right: unknown): boolean {
  if (left === undefined || right === undefined) return left === right;
  return canonical(left) === canonical(right);
}

function valueAtPath(doc: DesignDoc, path: Patch['path']): unknown {
  let value: unknown = doc;
  for (const segment of path) {
    if (typeof value !== 'object' || value === null) return undefined;
    value = (value as Record<string | number, unknown>)[segment];
  }
  return value;
}
