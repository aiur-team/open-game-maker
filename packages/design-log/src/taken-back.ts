import { isDeepStrictEqual } from 'node:util';

import type { DesignDoc, EntityOverride, OverrideEntry, WorkingSet } from '@ogm/contracts';

import { sceneryOf } from './reapply-things.js';

export type Edits = Pick<WorkingSet, 'entries' | 'entityOps'>;

function valueIn(doc: DesignDoc, { controlId, targetId }: OverrideEntry): unknown {
  return targetId === 'global' ? doc.globals[controlId] : doc.entities[targetId]?.props[controlId];
}

const place = ({ props }: { props: Record<string, unknown> }) => [props.pose, props.scale];

/**
 * A release writes the creator's edits into the game's files, so the next build has them as its own. What he took back
 * since the last release would return with that build (#3864), so it becomes an edit here: as it was in the build before.
 */
export function keepTakenBack(
  edits: Edits,
  released: Edits,
  from: DesignDoc,
  to: DesignDoc,
  defaults: (controlId: string) => unknown,
): Edits {
  const entries = { ...edits.entries };
  const entityOps = { ...edits.entityOps };
  for (const shipped of Object.values(released.entries)) {
    // A thing the creator placed is placed again with the values it has now.
    if (shipped.targetId !== 'global' && !from.entities[shipped.targetId]) continue;
    const own = valueIn(from, shipped);
    const returns = isDeepStrictEqual(valueIn(to, shipped), shipped.value) && !isDeepStrictEqual(own, shipped.value);
    if (entries[shipped.key] || !returns) continue;
    const value = own ?? defaults(shipped.controlId);
    if (value !== undefined) entries[shipped.key] = { ...shipped, value, baseValueAtEdit: shipped.value };
  }
  const sceneryBefore = sceneryOf(from);
  for (const shipped of Object.values(released.entityOps)) {
    const { entityId, txId } = shipped;
    const own = from.entities[entityId];
    const next = to.entities[entityId];
    const edit = entityOps[entityId];
    if (!own) {
      if (shipped.kind === 'create' && !edit && !sceneryBefore.has(entityId))
        entityOps[entityId] = { kind: 'delete', entityId, txId };
      continue;
    }
    const asBefore: EntityOverride = {
      kind: 'create',
      entityId,
      parent: own.level,
      prefab: own.prefab,
      props: own.props,
      txId,
    };
    if (shipped.kind === 'delete') {
      if (!next && edit?.kind !== 'delete') entityOps[entityId] = { ...(edit ?? asBefore), broughtBack: true };
    } else if (!edit && next) {
      const returns = isDeepStrictEqual(place(next), place(shipped)) && !isDeepStrictEqual(place(own), place(shipped));
      if (returns) entityOps[entityId] = asBefore;
    }
  }
  return { entries, entityOps };
}
