import type { AssetsChip } from '../place/approved-assets';
import type { CanvasThings, PlacedThing } from '../tools/placed-things';
import { nameOf } from '../tools/thing-names';

export type Found = { id: string; name: string; tags: readonly string[] };
/** What is placed of one kind. */
export type Kind = { kind: string; label: string; chip?: AssetsChip; asset?: string; things: readonly Found[] };

/** Everything placed, by kind. `order` is the cards', and what has no card comes last. */
export function placedKinds(
  placed: Pick<CanvasThings, 'all' | 'thing'>,
  tags: readonly { id: string; label: string }[],
  order: readonly string[],
): readonly Kind[] {
  const kinds = new Map<string, PlacedThing[]>();
  for (const id of placed.all()) {
    const thing = placed.thing(id);
    if (thing) kinds.set(thing.kind, [...(kinds.get(thing.kind) ?? []), thing]);
  }
  const spot = ({ kind }: Kind) => (order.includes(kind) ? order.indexOf(kind) : order.length);
  return Array.from(kinds, ([kind, alike]): Kind => {
    const { label, chip, asset } = alike[0]!;
    const ids = alike.map(({ id }) => id);
    const things = alike.map((thing) => ({
      id: thing.id,
      name: nameOf({ all: () => ids }, thing),
      tags: (thing.thing.tags ?? []).map((tag) => tags.find(({ id }) => id === tag)?.label ?? tag),
    }));
    return { kind, label, chip, asset, things };
  }).sort((a, b) => spot(a) - spot(b));
}

/** The kinds with these words in them, or else those of their things whose name or tag has them: `isPart`. */
export function matching(kinds: readonly Kind[], words: string): readonly (Kind & { isPart: boolean })[] {
  const search = words.trim().toLowerCase();
  const has = (text: string) => text.toLowerCase().includes(search);
  return kinds.flatMap((kind) => {
    if (has(kind.label)) return { ...kind, isPart: false };
    const things = kind.things.filter(({ name, tags }) => [name, ...tags].some(has));
    return things.length ? { ...kind, things, isPart: true } : [];
  });
}
