import { isDeepStrictEqual } from 'node:util';

import type { DesignDoc, Entity, OverrideEntry } from '@ogm/contracts';

import { fold, type Edits } from './fold.js';
import { sceneryOf } from './reapply-things.js';

function valueIn(doc: DesignDoc, { controlId, targetId }: OverrideEntry): unknown {
  return targetId === 'global' ? doc.globals[controlId] : doc.entities[targetId]?.props[controlId];
}

const place = ({ props }: Entity) => [props.pose, props.scale];

function asPlaced({ id: entityId, level: parent, prefab, props }: Entity, txId: string) {
  return { kind: 'create' as const, entityId, parent, prefab, props, txId };
}

/**
 * A release writes the creator's edits into the game's files, so the next build has them as its own. What he took back
 * or changed since then would return with that build (#3864), so it becomes an edit here: as the editor shows it now.
 * What he left alone since then belongs to the build, which may have changed it for him.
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

  const then = fold(from, released).doc.entities;
  const now = fold(from, edits).doc.entities;
  const scenery = sceneryOf(to);
  const things = new Map(Object.values(released.entries).map(({ targetId, txId }) => [targetId, txId]));
  for (const { entityId, txId } of Object.values(released.entityOps)) things.set(entityId, txId);
  things.delete('global');
  for (const [id, txId] of things) {
    const [before, shown] = [then[id], now[id]];
    const next = scenery.get(id) ?? to.entities[id];
    const unchanged = isDeepStrictEqual(before, shown);
    const item = next?.props.sceneryItemId;
    if (!shown) entityOps[id] = { kind: 'delete', entityId: id, txId };
    else if (!before) entityOps[id] = { ...(entityOps[id] ?? asPlaced(shown, txId)), asShown: true };
    else if (next && (unchanged || item !== undefined)) {
      delete entityOps[id];
      if (item === undefined) continue;
      // The scenery file has it in a form of its own, perhaps under another id, so it is kept as a whole.
      for (const { key, targetId } of Object.values(entries)) if (targetId === id) delete entries[key];
      const props = { ...shown.props, sceneryItemId: item };
      if (!unchanged) entityOps[next.id] = { ...asPlaced({ ...shown, id: next.id, props }, txId), asShown: true };
    } else if (!entityOps[id] && !isDeepStrictEqual(place(before), place(shown)))
      entityOps[id] = asPlaced(from.entities[id]!, txId);
  }
  return { entries, entityOps };
}
