import {
  nextThingValue,
  thingAction,
  type ChangedThings,
  type OfferedThingStep,
  type Thing,
} from '@ogm/contracts/browser';

import type { CanvasThings } from '../tools/placed-things';

/** The editor's tools for placed things, whichever canvas is open: the chat never asks which one it is (#4482). */
export type ThingsTools = Pick<CanvasThings, 'all' | 'thing' | 'marked' | 'remove' | 'set' | 'copy' | 'moveBeside'> &
  Partial<Pick<CanvasThings, 'selection'>>;

/**
 * The things a step is for. None when it waits for a tap, or when one of its marked things is gone: a part of "these"
 * would look like all of them.
 */
export function whoOf(things: ThingsTools, { who, ids = [] }: OfferedThingStep): string[] | undefined {
  if (!who || 'ask' in who) return undefined;
  if ('marks' in who) return ids.length && ids.every((id) => things.thing(id)) ? [...ids] : undefined;
  const found =
    'kind' in who ? things.all(who.kind) : things.marked(({ tags }: Thing) => tags?.includes(who.tag) ?? false);
  return found.length ? [...found] : undefined;
}

const valueOf = (things: ThingsTools, id: string, field: string): unknown => {
  const thing = things.thing(id);
  if (field === 'size') return thing?.thing.size ?? 1;
  return thing && Object.hasOwn(thing.data, field) ? thing.data[field] : undefined;
};

/**
 * Makes the step with one of the editor's own actions, so that it is one step for Undo, and says what it did. Nothing
 * when it cannot be sure which things are meant, or when it is a step this editor does not make yet.
 */
export async function applyThings(things: ThingsTools, step: OfferedThingStep): Promise<ChangedThings | undefined> {
  const ids = whoOf(things, step);
  if (!ids) return undefined;
  const did = thingAction(step);
  if (did === 'look') {
    const { tint } = step.look!;
    things.set(ids, { thing: { tint: tint ?? undefined } });
    return { did, ids, field: 'tint', to: tint };
  }
  if (did === 'remove') {
    // The editor keeps a locked thing and says so itself.
    const kept = ids.filter((id) => things.thing(id)?.thing.locked);
    const goes = ids.filter((id) => !kept.includes(id));
    if (goes.length) things.remove(goes);
    return { did, ids: goes, ...(kept.length && { kept }) };
  }
  if (did === 'value') {
    const { field, ...amount } = step.value!;
    const next = (now: unknown) => {
      const value = nextThingValue(now, amount);
      return field === 'size' && !(typeof value === 'number' && value > 0) ? undefined : value;
    };
    const changes = ids.filter((id) => next(valueOf(things, id, field)) !== undefined);
    const kept = ids.filter((id) => !changes.includes(id));
    if (changes.length)
      things.set(
        changes,
        field === 'size'
          ? { thing: (now) => ({ size: next(now.size ?? 1) as number }) }
          : { data: (now) => ({ ...now, [field]: next(now[field]) }) },
      );
    const values = new Set(changes.map((id) => next(valueOf(things, id, field))));
    const [to] = values;
    return {
      did,
      ids: changes,
      field,
      ...(values.size === 1 && { to: to as ChangedThings['to'] }),
      ...(kept.length && { kept }),
    };
  }
  if (did === 'copy') {
    // A spot beside a mark that is gone since would be a guess.
    if (step.near && !(step.nearId && things.thing(step.nearId))) return undefined;
    await things.copy(ids, { times: step.copy!.times, near: step.nearId });
    return { did, ids };
  }
  if (did === 'move') {
    const { nearId } = step;
    if (!nearId || !things.thing(nearId) || ids.includes(nearId)) return undefined;
    const kept = ids.filter((id) => things.thing(id)?.thing.locked);
    const goes = ids.filter((id) => !kept.includes(id));
    const isMoved = goes.length > 0 && (await things.moveBeside(goes, nearId));
    return { did, ids: isMoved ? goes : [], ...(kept.length && { kept }) };
  }
  // ponytail: a new thing of a kind needs the editor's adding for each canvas; it comes with #5151's offered pieces.
  return undefined;
}
