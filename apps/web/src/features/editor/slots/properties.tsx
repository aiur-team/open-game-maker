import { useEffect } from 'react';

import { ThingProperties } from '../properties/ThingProperties';
import { useEditorShell, type EditorThing } from '../shell';
import { usePlacedThings } from '../tools/placed-things';

/** The picked thing: one the creator placed in the arena, one of the design's own, or a piece of the open map scene. */
export default function Properties({ thing }: { thing: EditorThing }) {
  const { openProperties } = useEditorShell();
  const things = usePlacedThings();
  /* A tile that was moved goes by another unit, so a scene shows the piece that is selected now. */
  const found = things.thing(things.map ? things.selection[0] : thing.id);
  const gone = !found;
  useEffect(() => {
    if (gone) openProperties(undefined);
  }, [gone, openProperties]);
  /* Each thing has its own rows, so a value that is still moving is saved for the thing it was moved on. A piece that
     goes to another cell is the same one, and the button that moved it keeps the focus. */
  return found ? <ThingProperties key={things.map ? found.kind : found.id} things={things} thing={found} /> : null;
}
