import { useState } from 'react';

import { GlassBoardButton } from '../../../components/glass';
import { goAcross } from '../settings/keys';
import { alike, type CanvasThings, type PlacedThing } from '../tools/placed-things';

/** Whom a change of values is for: this thing, or every one of its kind. A thing that is selected next starts with itself. */
export function useOneOrAll(things: CanvasThings, { id }: PlacedThing) {
  const [forAllOf, setForAllOf] = useState<string>();
  if (forAllOf !== undefined && forAllOf !== id) setForAllOf(undefined);
  const kind = alike(things);
  const isAll = forAllOf === id && kind.length > 1;
  return {
    isAll,
    among: isAll ? kind.flatMap((other) => things.thing(other) ?? []) : undefined,
    count: kind.length,
    choose: (all: boolean) => setForAllOf(all ? id : undefined),
  };
}

/** The switch over a thing's values (prototypes/ui/editor-properties, pictures "one" and "all"). */
export function OneOrAll({ isAll, count, choose }: ReturnType<typeof useOneOrAll>) {
  if (count < 2) return null;
  return (
    <div className="seg" role="group" aria-label="Change" onKeyDown={goAcross}>
      <GlassBoardButton aria-pressed={!isAll} onClick={() => choose(false)}>
        This one
      </GlassBoardButton>
      <GlassBoardButton aria-pressed={isAll} onClick={() => choose(true)}>
        All {count}
      </GlassBoardButton>
    </div>
  );
}
