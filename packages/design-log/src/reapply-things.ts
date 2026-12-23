import { isDeepStrictEqual } from 'node:util';

import type { DesignDoc, Entity, EntityOverride } from '@ogm/contracts';

type Things = Record<string, EntityOverride>;
type Placed = Extract<EntityOverride, { kind: 'create' }>;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/* True when every value in `part` is already in `whole`: the build fills defaults (layer, scale, rotationY) in. */
function contains(whole: unknown, part: unknown): boolean {
  if (!isRecord(part) || !isRecord(whole)) return isDeepStrictEqual(whole, part);
  return Object.entries(part).every(([key, value]) => Object.hasOwn(whole, key) && contains(whole[key], value));
}

function merged(base: unknown, change: unknown): unknown {
  if (!isRecord(base) || !isRecord(change)) return structuredClone(change);
  const result: Record<string, unknown> = structuredClone(base);
  for (const [key, value] of Object.entries(change)) result[key] = merged(base[key], value);
  return result;
}

/** The build's thing that a scenery item became: a release keeps the id of a placed thing on the item. */
export function sceneryOf(doc: DesignDoc): Map<string, Entity> {
  return new Map(
    Object.values(doc.entities)
      .filter((entity) => typeof entity.props.sceneryItemId === 'string')
      .map((entity) => [entity.props.sceneryItemId as string, entity]),
  );
}

/**
 * A thing of the game stays as the creator placed it. Its other values follow the new build where he left them alone.
 * The scenery file has those in a form of its own, so scenery stays as a whole.
 */
function followBuild(operation: Placed, from: Entity, to: Entity): Placed {
  const place = ['pose', 'scale'];
  const props = structuredClone(to.props);
  for (const key of new Set([...place, ...Object.keys(from.props), ...Object.keys(operation.props)])) {
    if (!place.includes(key) && isDeepStrictEqual(from.props[key], operation.props[key])) continue;
    if (Object.hasOwn(operation.props, key)) props[key] = structuredClone(operation.props[key]);
    else delete props[key];
  }
  return {
    ...operation,
    prefab: operation.prefab === from.prefab ? to.prefab : operation.prefab,
    parent: operation.parent === from.level ? to.level : operation.parent,
    props,
  };
}

/**
 * What the creator did to the things of one build, for the next one. A thing that he changed stays out if the next build
 * took it out. That takes a build known to be made from a release of this one: an older one never had it.
 */
export function rebaseThings(entityOps: Things, from: DesignDoc, to: DesignDoc, fromRelease: boolean): Things {
  const levels = new Set(Object.values(to.entities).map((entity) => entity.level));
  const rebasedEntityOps: Things = {};
  const foldedScenery = sceneryOf(to);
  /* Things the new build itself took out, so not where a release wrote down that the creator had removed them. */
  const removed = new Map(
    Object.entries(from.entities).filter(([id]) => {
      const operation = entityOps[id];
      const kept = to.entities[id] ?? foldedScenery.get(id);
      return !kept && operation?.kind !== 'delete' && !operation?.asShown;
    }),
  );
  const removedLevels = new Set([...removed.values()].map((entity) => entity.level));

  for (const [entityId, { asShown, ...operation }] of Object.entries(entityOps).sort(([left], [right]) =>
    left.localeCompare(right),
  )) {
    const folded = foldedScenery.get(entityId);
    const before = from.entities[entityId];
    const now = to.entities[entityId];
    if (operation.kind === 'create') {
      const levelRemoved = !levels.has(operation.parent) && removedLevels.has(operation.parent);
      if (asShown) rebasedEntityOps[entityId] = structuredClone(operation);
      else if (before && now && now.props.sceneryItemId === undefined)
        rebasedEntityOps[entityId] = followBuild(operation, before, now);
      else if ((fromRelease && removed.has(entityId)) || levelRemoved) continue;
      else if (folded === undefined) rebasedEntityOps[entityId] = structuredClone(operation);
      else {
        /*
         * A design fold wrote this placement into the game's scenery file, and the new build carries it as its own
         * entity: carrying the create too made two items with one id, and every later fold failed (og#1641). Keep only
         * what still differs from the folded copy, as an edit of that entity.
         */
        if (folded.prefab !== operation.prefab || !contains(folded.props, operation.props))
          rebasedEntityOps[folded.id] = {
            ...structuredClone(operation),
            entityId: folded.id,
            props: merged(folded.props, operation.props) as typeof operation.props,
          };
      }
    } else {
      const id = (now ?? folded)?.id ?? (asShown && entityId);
      if (id) rebasedEntityOps[id] = { ...structuredClone(operation), entityId: id };
    }
  }
  return rebasedEntityOps;
}
