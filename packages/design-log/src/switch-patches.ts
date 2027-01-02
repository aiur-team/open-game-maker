import type { DesignDoc, EntityOverride, OverrideEntry, Patch, WorkingSet } from '@ogm/contracts';

export function baseValue(doc: DesignDoc, controlId: string, targetId: OverrideEntry['targetId']): unknown {
  return targetId === 'global' ? doc.globals[controlId] : doc.entities[targetId]?.props[controlId];
}

function propertyPath(targetId: OverrideEntry['targetId'], controlId: string): Patch['path'] {
  return targetId === 'global' ? ['globals', controlId] : ['entities', targetId, 'props', controlId];
}

function appendSetPatch(patches: Patch[], inverse: Patch[], doc: DesignDoc, entry: OverrideEntry): void {
  const current = baseValue(doc, entry.controlId, entry.targetId);
  const path = propertyPath(entry.targetId, entry.controlId);
  patches.push({ op: current === undefined ? 'add' : 'replace', path, value: entry.value });
  inverse.unshift(
    current === undefined ? { op: 'remove', path } : { op: 'replace', path, value: structuredClone(current) },
  );
  if (entry.targetId === 'global') doc.globals[entry.controlId] = structuredClone(entry.value);
  else doc.entities[entry.targetId]!.props[entry.controlId] = structuredClone(entry.value);
}

/** What makes a build's own design the creator's: their things, what they took away, then their values. */
export function switchingTo(
  base: DesignDoc,
  entityOps: WorkingSet['entityOps'],
  entries: WorkingSet['entries'],
): { switchPatches: Patch[]; switchInverse: Patch[] } {
  const patches: Patch[] = [];
  const inverse: Patch[] = [];
  const nextDoc = structuredClone(base);
  for (const operation of Object.values(entityOps).filter(
    (candidate): candidate is Extract<EntityOverride, { kind: 'create' }> => candidate.kind === 'create',
  )) {
    const previous = nextDoc.entities[operation.entityId];
    const entity = {
      ...(previous ?? { origin: 'creator' as const }),
      id: operation.entityId,
      prefab: operation.prefab,
      level: operation.parent,
      props: structuredClone(operation.props),
    };
    const path: Patch['path'] = ['entities', operation.entityId];
    patches.push({ op: previous === undefined ? 'add' : 'replace', path, value: entity });
    inverse.unshift(
      previous === undefined ? { op: 'remove', path } : { op: 'replace', path, value: structuredClone(previous) },
    );
    nextDoc.entities[operation.entityId] = entity;
  }
  for (const operation of Object.values(entityOps).filter(
    (candidate): candidate is Extract<EntityOverride, { kind: 'delete' }> => candidate.kind === 'delete',
  )) {
    const previous = nextDoc.entities[operation.entityId];
    if (previous === undefined) continue;
    const path: Patch['path'] = ['entities', operation.entityId];
    patches.push({ op: 'remove', path });
    inverse.unshift({ op: 'add', path, value: structuredClone(previous) });
    delete nextDoc.entities[operation.entityId];
  }
  for (const entry of Object.values(entries).sort((left, right) => left.key.localeCompare(right.key))) {
    if (entry.status !== 'needs_choice') appendSetPatch(patches, inverse, nextDoc, entry);
  }
  return { switchPatches: patches, switchInverse: inverse };
}
