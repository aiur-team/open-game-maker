import { useEffect } from 'react';

import type { EditorCategory } from '@ogm/contracts/browser';

import { ArenaProperties } from '../properties/ArenaProperties';
import { EntityProperties } from '../properties/EntityProperties';
import { useEditorShell, type EditorThing } from '../shell';

/** The picked thing: one the creator placed in the arena, or one of the design's own. */
export default function Properties({ category, thing }: { category: EditorCategory; thing: EditorThing }) {
  const { editor, openProperties } = useEditorShell();
  const { arena, session } = editor;
  const placement = arena?.layout.find(({ id }) => id === thing.id);
  const entity = session.doc.entities[thing.id];
  const gone = !placement && !entity;
  useEffect(() => {
    if (gone) openProperties(undefined);
  }, [gone, openProperties]);
  /* Each thing has its own rows, so a value that is still moving is saved for the thing it was moved on. */
  if (arena && placement)
    return <ArenaProperties key={placement.id} category={category} arena={arena} placement={placement} />;
  return entity ? <EntityProperties key={entity.id} entity={entity} /> : null;
}
