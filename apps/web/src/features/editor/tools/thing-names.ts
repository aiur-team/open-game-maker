import type { CanvasThings, PlacedThing } from './placed-things';

type Things = Pick<CanvasThings, 'all' | 'marked' | 'selection' | 'thing'>;

/** What a thing is called while it has no name of its own: what it is one of, with its number where there are more. */
export function numbered({ all }: Pick<Things, 'all'>, { id, kind, label }: PlacedThing): string {
  const alike = all(kind);
  const at = alike.indexOf(id);
  return alike.length > 1 && at >= 0 ? `${label} ${at + 1}` : label;
}

/** The name it was given, or the one it has by itself. */
export const nameOf = (things: Pick<Things, 'all'>, thing: PlacedThing) => thing.thing.name ?? numbered(things, thing);

/** Everything in the same group, with the thing itself. */
export function groupOf(things: Things, id: string): readonly string[] {
  const group = things.thing(id)?.thing.group;
  const members = group === undefined ? [] : things.marked((thing) => thing.group === group);
  return members.includes(id) ? members : [id];
}

/** What a tap on a thing selects: its whole group, and with the next tap the one thing. */
export function tapped(things: Things, id: string): readonly string[] {
  const members = groupOf(things, id);
  const { selection } = things;
  const isPicked = selection.length === members.length && members.every((member) => selection.includes(member));
  const isInside = selection.length === 1 && members.includes(selection[0]!);
  return isPicked || isInside ? [id] : members;
}

/** Whether the things are one group. */
export function isGroup(things: readonly PlacedThing[]): boolean {
  const [first, ...others] = things.map(({ thing }) => thing.group);
  return first !== undefined && others.length > 0 && others.every((group) => group === first);
}
