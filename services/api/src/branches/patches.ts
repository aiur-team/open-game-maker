import type { DesignDoc, Patch } from '@ogm/contracts';
import { apply, canonical } from '@ogm/design-log';

function previousValue(doc: DesignDoc, path: Patch['path']): unknown {
  let value: unknown = doc;
  for (const part of path) {
    if (typeof value !== 'object' || value === null || !Object.hasOwn(value, part)) return undefined;
    value = (value as Record<string | number, unknown>)[part];
  }
  return value;
}

export function patchesWithInverse(doc: DesignDoc, patches: Patch[]): { patches: Patch[]; inverse: Patch[] } {
  let current = structuredClone(doc);
  const inverse: Patch[] = [];
  for (const patch of patches) {
    const before = previousValue(current, patch.path);
    const path = structuredClone(patch.path);
    if (patch.op === 'remove') {
      if (before !== undefined) inverse.unshift({ op: 'add', path, value: structuredClone(before) });
    } else if (before === undefined) {
      inverse.unshift({ op: 'remove', path });
    } else {
      inverse.unshift({ op: 'replace', path, value: structuredClone(before) });
    }
    current = apply(current, [patch]);
  }
  return { patches, inverse };
}

const same = (left: unknown, right: unknown) =>
  left === undefined || right === undefined ? left === right : canonical(left) === canonical(right);

/** The place for its reader: `door locked` for a prop of a thing made from `door`. */
function nameOf({ entities }: DesignDoc, [root, id, ...rest]: Patch['path']): string {
  const thing = root === 'entities' ? (entities[String(id)]?.prefab ?? id) : id;
  return [thing, ...rest.filter((part) => part !== 'props')].join(' ');
}

/** What stood at `path` right after a merge that changed exactly there. */
function mergedValue(patches: readonly Patch[], path: Patch['path']): unknown {
  let value: unknown;
  for (const patch of patches) {
    const shared = Math.min(patch.path.length, path.length);
    if (patch.path.slice(0, shared).some((part, index) => String(part) !== String(path[index]))) continue;
    const whole = { at: patch.op === 'remove' ? undefined : patch.value } as unknown as DesignDoc;
    if (patch.path.length <= path.length) value = previousValue(whole, ['at', ...path.slice(shared)]);
    else if (typeof value === 'object' && value !== null) {
      const inside = ['globals', 'at', ...patch.path.slice(shared)];
      const design = { schemaVersion: 1, globals: { at: value }, entities: {} } as unknown as DesignDoc;
      value = apply(design, [{ ...patch, path: inside }]).globals.at;
    }
  }
  return value;
}

/**
 * The patches that undo a merge wherever the `current` design still has what was merged, and the names of the other
 * places: what changed since stays as it is, with everything inside it.
 */
export function stillMerged(
  current: DesignDoc,
  landed: { patches: readonly Patch[]; inverse: readonly Patch[] },
): { patches: Patch[]; kept: string[] } {
  const patches: Patch[] = [];
  const kept: string[] = [];
  let undone = current;
  const untouched = ({ path }: Patch) => same(previousValue(current, path), mergedValue(landed.patches, path));
  const changed = landed.inverse.filter((patch) => !untouched(patch)).map(({ path }) => path);
  const insideChanged = ({ path }: Patch) =>
    changed.some((at) => at.length < path.length && at.every((part, index) => String(part) === String(path[index])));
  for (const patch of landed.inverse) {
    if (insideChanged(patch)) continue;
    const parent = previousValue(undone, patch.path.slice(0, -1));
    const fits = typeof parent === 'object' && parent !== null;
    if (fits && untouched(patch)) {
      patches.push(patch);
      undone = apply(undone, [patch]);
    } else kept.push(nameOf(current, patch.path));
  }
  return { patches, kept };
}
