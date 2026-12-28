import { isDeepStrictEqual } from 'node:util';

import type { DesignDoc, Entity, OverrideEntry, OverrideKey } from '@ogm/contracts';

import { fold, type Edits } from './fold.js';
import { sceneryOf } from './reapply-things.js';

/** What the creator's edits on the present build were before. */
export type Earlier = {
  /** At each of its releases, the newest first, and last when the build came. */
  edits: readonly Edits[];
  /** Which of these releases the new build was made from, if that is known. */
  source?: number | undefined;
};

function valueIn(doc: DesignDoc, { controlId, targetId }: OverrideEntry): unknown {
  return targetId === 'global' ? doc.globals[controlId] : doc.entities[targetId]?.props[controlId];
}

function asPlaced({ id: entityId, level: parent, prefab, props }: Entity, txId: string) {
  return { kind: 'create' as const, entityId, parent, prefab, props, txId };
}

/** Whether the edit of a whole thing sets this value of it, or takes it away. */
function setsValue({ entityOps }: Edits, { entities }: DesignDoc, id: string, controlId: string): boolean {
  const [op, own] = [entityOps[id], entities[id]];
  return op?.kind === 'create' && !(own && isDeepStrictEqual(op.props[controlId], own.props[controlId]));
}

/** Each value that these edits change on a build, by itself or in the edit of a whole thing. */
function valuesOf(edits: Edits, build: DesignDoc, defaults: (controlId: string) => unknown): OverrideEntry[] {
  const values = Object.values(edits.entries);
  for (const op of Object.values(edits.entityOps)) {
    const own = build.entities[op.entityId];
    if (op.kind !== 'create' || !own) continue;
    const { entityId: targetId, props, txId } = op;
    for (const controlId of Object.keys({ ...own.props, ...props })) {
      if (defaults(controlId) === undefined || !setsValue(edits, build, targetId, controlId)) continue;
      const key = `${controlId}@${targetId}` as OverrideKey;
      const value = props[controlId];
      values.push({ key, controlId, targetId, value, baseValueAtEdit: null, txId, rev: 0, status: 'carried' });
    }
  }
  return values;
}

/** The things that these edits change, each with one of the changes. */
function thingsOf(edits: readonly Edits[]): Map<string, string> {
  const things = new Map<string, string>();
  for (const { entries, entityOps } of edits) {
    for (const { targetId, txId } of Object.values(entries)) things.set(targetId, txId);
    for (const { entityId, txId } of Object.values(entityOps)) things.set(entityId, txId);
  }
  things.delete('global');
  return things;
}

/**
 * A release writes the creator's edits into the game's files, so a later build has them as its own. What he took back
 * or changed since then would return with that build (#3864), so it becomes an edit here: as the editor shows it now.
 * It does so too for a build that was made without the release, because the next one may have it.
 *
 * What he left alone since the release that the build was made from belongs to the build, which may have changed it for
 * him. Where that release is not known, his edits stay as they are.
 */
export function keepTakenBack(
  edits: Edits,
  { edits: earlier, source }: Earlier,
  from: DesignDoc,
  to: DesignDoc,
  defaults: (controlId: string) => unknown,
): Edits {
  const since = source === undefined ? earlier : earlier.slice(0, source + 1);
  if (since.length === 0) return edits;
  const entries = { ...edits.entries };
  const entityOps = { ...edits.entityOps };
  const things = thingsOf(since);
  const known = {
    ...from,
    entities: Object.fromEntries(Object.entries(from.entities).filter(([id]) => things.has(id))),
  };
  const designs = since.map((had) => fold(known, had).doc);
  const now = fold(known, edits).doc;

  for (const [index, had] of since.entries())
    for (const entry of valuesOf(had, from, defaults)) {
      const { key, controlId, targetId } = entry;
      // A thing that is gone has no values, and one that the new build does not have is placed again with those it has.
      if (entries[key] || (targetId !== 'global' && !(now.entities[targetId] && to.entities[targetId]))) continue;
      const [shown, then, next] = [now, designs[index]!, to].map((doc) => valueIn(doc, entry));
      // The edit of the whole thing keeps it, but a value that the build has too would pass for the build's later on.
      if (setsValue(edits, from, targetId, controlId) && !isDeepStrictEqual(next, shown)) continue;
      const returns = isDeepStrictEqual(next, then) || (source !== 0 && isDeepStrictEqual(next, shown));
      const value = shown ?? defaults(controlId);
      // An undo that ends where such an edit left it takes the edit away, but it still holds.
      const holds = source === undefined && isDeepStrictEqual(entry.value, shown);
      if ((holds || (returns && !isDeepStrictEqual(then, shown))) && value !== undefined)
        entries[key] = { ...entry, value, baseValueAtEdit: next ?? null };
    }

  // What he removed stays removed until a release says so, even if only a later build has it again.
  for (const [id, op] of Object.entries(entityOps)) if (op.kind === 'delete') entityOps[id] = { ...op, asShown: true };
  const scenery = sceneryOf(to);
  for (const [id, txId] of things) {
    const shown = now.entities[id];
    const [own, op, next] = [from.entities[id], entityOps[id], scenery.get(id) ?? to.entities[id]];
    const before = designs.map(({ entities }) => entities[id]);
    const leftAlone = before.every((then) => isDeepStrictEqual(then, shown));
    const item = next?.props.sceneryItemId;
    const theBuilds = leftAlone && source !== undefined;
    // The scenery file has it in a form of its own, perhaps under another id, so it is kept as a whole.
    const whole = item !== undefined && (theBuilds || !leftAlone || !own);
    if (whole) for (const { key, targetId } of Object.values(entries)) if (targetId === id) delete entries[key];

    if (theBuilds) {
      if (shown || next) delete entityOps[id];
      else if (op) entityOps[id] = { ...op, asShown: false };
    } else if (!shown) entityOps[id] = { kind: 'delete', entityId: id, txId, asShown: true };
    else if (next && whole) {
      delete entityOps[id];
      const props = { ...shown.props, sceneryItemId: item };
      entityOps[next.id] = { ...asPlaced({ ...shown, id: next.id, props }, txId), asShown: true };
    } else if (own && before.some((then) => !then)) {
      // He had removed it and brought it back, so it stays, even if the build does not have it.
      entityOps[id] = { ...(op ?? asPlaced(shown, txId)), asShown: !next };
    } else if (own && !op && since.some((had) => had.entityOps[id])) {
      entityOps[id] = asPlaced(own, txId);
    }
  }
  return { entries, entityOps };
}
